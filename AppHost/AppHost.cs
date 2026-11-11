using CommunityToolkit.Aspire.Hosting.RavenDB;

var builder = DistributedApplication.CreateBuilder(args);

// A parameter with a literal default ignores configuration, so the defaults are read here.
string Setting(string name, string fallback) => builder.Configuration[$"Parameters:{name}"] ?? fallback;

var license = builder.AddParameter("ravendb-license", secret: true)
    .WithDescription("Your RavenDB license as JSON, on one line. A free developer license works.");
var provider = builder.AddParameter("model-provider", () => Setting("model-provider", "openai"))
    .WithDescription("The AI provider RavenDB calls: openai, azure, ollama or google.");
var endpoint = builder.AddParameter("model-endpoint", () => Setting("model-endpoint", "https://api.openai.com/v1"))
    .WithDescription("The base URL of the model server. A server on this machine is reached as host.docker.internal.");
var model = builder.AddParameter("model-name", () => Setting("model-name", "gpt-4o-mini"))
    .WithDescription("A model that accepts images. For azure, the name of its deployment.");
var key = builder.AddParameter("model-api-key", secret: true)
    .WithDescription("The API key. RavenDB needs a non-empty one, so give any text for a local server without a key.");

var settings = RavenDBServerSettings.Unsecured();
settings.Port = 9360;
settings.TcpPort = 41360;

var ravendb = builder.AddRavenDB("ravendb", settings)
    .WithImage("ravendb/ravendb", "7.2-latest")
    .WithDataVolume()
    .WithEnvironment("RAVEN_License_Eula_Accepted", "true")
    .WithEnvironment("RAVEN_License", license)
    // RavenDB calls the model, so it is RavenDB that needs to reach the host.
    .WithContainerRuntimeArgs("--add-host=host.docker.internal:host-gateway");

// The backends never call a model: setup hands the settings to RavenDB.
EndpointReference Configure<T>(IResourceBuilder<T> backend) where T : IResourceWithEndpoints, IResourceWithEnvironment, IResourceWithWaitSupport
{
    backend
        .WithHttpEndpoint(env: "PORT")
        .WithEnvironment("RAVENDB_URL", ravendb.GetEndpoint("http"))
        .WithEnvironment("MODEL_PROVIDER", provider)
        .WithEnvironment("MODEL_ENDPOINT", endpoint)
        .WithEnvironment("MODEL_NAME", model)
        .WithEnvironment("MODEL_API_KEY", key)
        .WaitFor(ravendb)
        .WithHttpCommand("/api/setup", "Set up RavenDB", commandName: "setup", commandOptions: new() { Method = HttpMethod.Post });
    return backend.GetEndpoint("http");
}

// Every backend serves the same API; the one named by --Backend runs, typescript by default.
var api = (builder.Configuration["Backend"] ?? "typescript") switch
{
    "csharp" => Configure(builder.AddProject<Projects.ClaimsDesk>("backend")),
    "python" => Configure(builder.AddPythonModule("backend", "../python", "app.main").WithUv()),
    "typescript" => Configure(builder.AddJavaScriptApp("backend", "../typescript", "dev")),
    var other => throw new ArgumentException($"--Backend is csharp, python or typescript, not {other}.")
};

builder.AddViteApp("frontend", "../frontend")
    .WithHttpEndpoint(port: 3000, env: "PORT")
    .WithEnvironment("BACKEND_URL", api)
    .WithEnvironment("STUDIO_URL", ravendb.GetEndpoint("http"))
    .WithEnvironment("ORIGIN", "http://localhost:3000");

builder.Build().Run();
