using Raven.Client.Documents;
using Raven.Client.Documents.Operations.AI;
using Raven.Client.Documents.Operations.AI.Agents;
using Raven.Client.Documents.Operations.ConnectionStrings;
using Raven.Client.Documents.Operations.Indexes;
using Raven.Client.Documents.Operations.OngoingTasks;
using Raven.Client.Documents.Session;
using Raven.Client.Exceptions;

// Setup puts the demo's parts into RavenDB: the routing settings, a connection string per task, the embeddings task,
// the GenAI tasks and the desk index. It creates what is missing and reports the rest as found, so it is safe to run again.
static class SetupEndpoints
{
    record Item(string Kind, string Name, string Status);

    public static void Map(WebApplication app)
    {
        app.MapPost("/api/setup", async (IDocumentStore store) =>
        {
            var genAiTasks = GenAiTasks();
            var embeddings = new AiConnectionString
            {
                Name = "embeddings",
                Identifier = "embeddings",
                ModelType = AiModelType.TextEmbeddings,
                EmbeddedSettings = new EmbeddedSettings(),
            };

            // The connection strings are built before anything is created, so a missing variable changes nothing.
            List<AiConnectionString> connections;
            try
            {
                connections = [.. genAiTasks.Select(t => ChatConnection(t.ConnectionStringName)), embeddings];
            }
            catch (ArgumentException e)
            {
                return Results.BadRequest(new { error = e.Message });
            }

            await PutDefaultSettings(store);

            var items = new List<Item>();
            var existing = (await store.Maintenance.SendAsync(new GetConnectionStringsOperation())).AiConnectionStrings;
            foreach (var connection in connections)
                items.Add(await Ensure("connection string", connection.Name, existing?.ContainsKey(connection.Name) == true,
                    () => store.Maintenance.SendAsync(new PutConnectionStringOperation<AiConnectionString>(connection))));

            async Task<bool> TaskExists(string name, OngoingTaskType type) =>
                await store.Maintenance.SendAsync(new GetOngoingTaskInfoOperation(name, type)) is not null;

            var rulings = RulingEmbeddings(embeddings.Name);
            items.Add(await Ensure("embeddings task", rulings.Name, await TaskExists(rulings.Name, OngoingTaskType.EmbeddingsGeneration),
                () => store.Maintenance.SendAsync(new AddEmbeddingsGenerationOperation(rulings))));

            // GenAI tasks start at the beginning of time, so claims added before setup are processed too.
            foreach (var task in genAiTasks)
                items.Add(await Ensure("GenAI task", task.Name, await TaskExists(task.Name, OngoingTaskType.GenAi),
                    () => store.Maintenance.SendAsync(new AddGenAiOperation(task, StartingPointChangeVector.BeginningOfTime))));

            // Deploying an unchanged index does nothing. A changed one replaces the old index once it has indexed every claim.
            var desk = new Claims_Desk();
            var deployed = await store.Maintenance.SendAsync(new GetIndexOperation(desk.IndexName)) is not null;
            await desk.ExecuteAsync(store);
            items.Add(new Item("index", desk.IndexName, deployed ? "found" : "created"));

            return Results.Ok(new { items });
        });
    }

    static async Task<Item> Ensure(string kind, string name, bool exists, Func<Task> create)
    {
        if (exists == false)
            await create();
        return new Item(kind, name, exists ? "found" : "created");
    }

    // Three assessors, the judge, the ruling search and the ruling check. The scripts and prompts are in Tasks.
    static List<GenAiConfiguration> GenAiTasks()
    {
        var search = GenAiTask("ruling-search", Tasks.SearchPrompt, Tasks.SearchShape, Tasks.SearchContext, Tasks.SearchUpdate);
        search.Queries = [InitialQuery("find_ruling", "Finds the adjuster ruling closest to the damage that the assessors reported.", Tasks.SearchQuery)];
        var check = GenAiTask("ruling-check", Tasks.CheckPrompt, Tasks.CheckShape, Tasks.CheckContext, Tasks.CheckUpdate);
        check.Queries = [InitialQuery("read_ruling", "Reads the condition of the ruling to check.", Tasks.CheckQuery)];
        return
        [
            .. Tasks.Assessors.Select(a => GenAiTask($"assessor-{a.Key}", a.Value, Tasks.AssessorShape, Tasks.AssessorContext, Tasks.AssessorUpdate(a.Key))),
            GenAiTask("judge", Tasks.JudgePrompt, Tasks.JudgeShape, Tasks.JudgeContext, Tasks.JudgeUpdate),
            search,
            check,
        ];
    }

    // Every GenAI task has its own connection string, so each one can be pointed at a different model.
    static GenAiConfiguration GenAiTask(string name, string prompt, string shape, string context, string update) => new()
    {
        Name = name,
        Identifier = name,
        Collection = "Claims",
        ConnectionStringName = $"{name}-model",
        MaxConcurrency = Tasks.MaxConcurrency,
        Prompt = prompt,
        SampleObject = shape,
        UpdateScript = update,
        GenAiTransformation = new GenAiTransformation { Script = context },
    };

    // The query runs before the model answers and its results open the context; the model cannot run it itself.
    static AiAgentToolQuery InitialQuery(string name, string description, string query) => new()
    {
        Name = name,
        Description = description,
        Query = query,
        ParametersSampleObject = "{}",
        Options = new AiAgentToolQueryOptions { AllowModelQueries = false, AddToInitialContext = true },
    };

    // The connection string that points a task at the model, through the provider in MODEL_PROVIDER.
    static AiConnectionString ChatConnection(string name)
    {
        var connection = new AiConnectionString { Name = name, Identifier = name, ModelType = AiModelType.Chat };
        switch (Environment.GetEnvironmentVariable("MODEL_PROVIDER"))
        {
            // A local server may take no key, but RavenDB refuses an empty one, so an empty key becomes a placeholder.
            case "openai":
                connection.OpenAiSettings = new OpenAiSettings(Environment.GetEnvironmentVariable("MODEL_API_KEY") is { Length: > 0 } key ? key : "none", Need("MODEL_ENDPOINT"), Need("MODEL_NAME"));
                break;
            // Azure calls a deployment by its name, which the model name stands for.
            case "azure":
                connection.AzureOpenAiSettings = new AzureOpenAiSettings(Need("MODEL_API_KEY"), Need("MODEL_ENDPOINT"), Need("MODEL_NAME"), Need("MODEL_NAME"));
                break;
            case "ollama":
                connection.OllamaSettings = new OllamaSettings(Need("MODEL_ENDPOINT"), Need("MODEL_NAME"));
                break;
            case "google":
                connection.GoogleSettings = new GoogleSettings(Need("MODEL_NAME"), Need("MODEL_API_KEY"));
                break;
            default:
                throw new ArgumentException("MODEL_PROVIDER must be openai, azure, ollama or google");
        }
        return connection;
    }

    static string Need(string variable) =>
        Environment.GetEnvironmentVariable(variable) is { Length: > 0 } value ? value : throw new ArgumentException($"{variable} is not set");

    // The embeddings task vectorizes the condition of every ruling with the model built into RavenDB, for the ruling search to query.
    static EmbeddingsGenerationConfiguration RulingEmbeddings(string connection) => new()
    {
        Name = Tasks.EmbeddingsTask,
        Identifier = Tasks.EmbeddingsTask,
        Collection = "Rulings",
        ConnectionStringName = connection,
        EmbeddingsPathConfigurations = [new EmbeddingPathConfiguration { Path = "Condition", ChunkingOptions = new ChunkingOptions { ChunkingMethod = ChunkingMethod.PlainTextSplit } }],
        ChunkingOptionsForQuerying = new ChunkingOptions { ChunkingMethod = ChunkingMethod.PlainTextSplit },
    };

    // Written once and not reported: it is data, and the desk index reads it.
    static async Task PutDefaultSettings(IDocumentStore store)
    {
        using var session = store.OpenAsyncSession();
        session.Advanced.OptimisticConcurrencyMode = OptimisticConcurrencyMode.Writes;
        await session.StoreAsync(new Settings(), "settings/routing");
        try
        {
            await session.SaveChangesAsync();
        }
        catch (ConcurrencyException)
        {
        }
    }
}
