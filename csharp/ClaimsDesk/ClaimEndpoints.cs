using System.Globalization;
using System.Text.Json.Nodes;
using Raven.Client;
using Raven.Client.Documents;
using Raven.Client.Documents.Commands.Batches;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Operations.Identities;
using Raven.Client.Documents.Queries;
using Raven.Client.Documents.Queries.Facets;
using Raven.Client.Documents.Session;
using Raven.Client.Exceptions;
using Sparrow.Json;

// Report a claim with its photo, list the desk, read one claim, verify and dispatch it, and count the claims. Reads go through the Claims/Desk index.
static class ClaimEndpoints
{
    public static readonly TimeSpan StaleTimeout = TimeSpan.FromSeconds(5);

    const long MaxPhotoBytes = 10 * 1024 * 1024;

    static readonly string[] Statuses = ["Assessing", "FastTracked", "CloserLook", "Dispatched"];

    const string Stale = "The claim changed while you were looking at it";

    // The desk index computes the status, its reason and the order: claims that need a closer look first.
    const string Rows = "from index 'Claims/Desk' {0} order by Rank, Reported desc select id() as Id, Holder, Vehicle, Reported, Status, Reason, Severity, Ruling";

    const string NearestRuling = $"from 'Rulings' where vector.search(embedding.text(Condition, ai.task('{Tasks.EmbeddingsTask}')), $condition) select id() as Id limit 1";

    record Row(string Id, string Holder, string Vehicle, string Reported, string Status, string? Reason, string? Severity, string? Ruling);

    record Nearest(string Id);

    record ReviewBody(string Severity, string[] Parts, int Token, string? Note = null, string? Condition = null);

    // The same form as JavaScript's toISOString, which the GenAI scripts write.
    static string Now() => DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    // The format comes from the first bytes, not from the file name or the declared type.
    static string? Sniff(byte[] data) => data switch
    {
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ..] => "image/png",
        _ => null,
    };

    static async Task<List<Row>> QueryRows(IAsyncDocumentSession session, string where, params (string Name, string Value)[] parameters)
    {
        var query = session.Advanced.AsyncRawQuery<Row>(string.Format(Rows, where)).WaitForNonStaleResults(StaleTimeout);
        foreach (var (name, value) in parameters)
            query.AddParameter(name, value);
        return await query.ToListAsync();
    }

    // The document as raw JSON: the nested assessments, decision, check, review and history pass through as they are stored.
    static async Task<JsonObject?> LoadRaw(IAsyncDocumentSession session, string id) =>
        await session.LoadAsync<BlittableJsonReaderObject>(id) is { } doc ? JsonNode.Parse(doc.ToString()) as JsonObject : null;

    public static Dictionary<string, int> Counts(FacetResult facet) => facet.Values.ToDictionary(v => v.Range, v => v.Count);

    // A new ruling is searchable only after the embeddings task has embedded it. Once it is the nearest ruling to its own condition,
    // the claims that need a closer look are updated, so that the ruling search checks them again.
    static async Task Recheck(IDocumentStore store, string ruling, string condition, string claim)
    {
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (true)
        {
            using (var session = store.OpenAsyncSession())
            {
                var nearest = await session.Advanced.AsyncRawQuery<Nearest>(NearestRuling).AddParameter("condition", condition).WaitForNonStaleResults(StaleTimeout).ToListAsync();
                if (nearest.FirstOrDefault()?.Id == ruling || DateTime.UtcNow > deadline)
                    break;
            }
            await Task.Delay(500);
        }
        await store.Operations.SendAsync(new PatchByQueryOperation(new IndexQuery { Query = Tasks.Recheck, QueryParameters = new Parameters { ["claim"] = claim } }));
    }

    public static void Map(WebApplication app)
    {
        // The desk: every claim, or only the claims with one status.
        app.MapGet("/api/claims", async (IDocumentStore store, string? status) =>
        {
            if (status is not null && Statuses.Contains(status) == false)
                return Results.BadRequest(new { error = $"status must be one of {string.Join(", ", Statuses)}" });

            using var session = store.OpenAsyncSession();
            return Results.Ok(status is null ? await QueryRows(session, "") : await QueryRows(session, "where Status = $status", ("status", status)));
        });

        // The token counts the history entries. It grows with every automated assessment, ruling check and review, so it names the state the adjuster is looking at.
        app.MapGet("/api/claims/{id}", async (IDocumentStore store, string id) =>
        {
            using var session = store.OpenAsyncSession();
            if (await LoadRaw(session, $"claims/{id}") is not { } doc)
                return Results.NotFound(new { error = "Claim not found" });

            var row = (await QueryRows(session, "where id() = $id", ("id", $"claims/{id}")))[0];
            var history = doc["History"]?.AsArray() ?? [];

            return Results.Ok(new
            {
                row.Id, row.Holder, row.Vehicle, row.Reported, row.Status, row.Reason, row.Severity, row.Ruling,
                Policy = doc["Policy"],
                Statement = doc["Statement"],
                Credit = doc["Credit"],
                Assessments = doc["Assessments"] ?? new JsonObject(),
                Decision = doc["Decision"],
                Check = doc["Check"],
                Review = doc["Review"],
                History = history,
                Token = history.Count,
            });
        });

        // Photos never change, so browsers may keep them.
        app.MapGet("/api/claims/{id}/photo", async (IDocumentStore store, HttpResponse response, string id) =>
        {
            using var session = store.OpenAsyncSession();
            using var photo = await session.Advanced.Attachments.GetAsync($"claims/{id}", "photo");
            if (photo is null)
                return Results.NotFound(new { error = "Claim not found" });

            using var data = new MemoryStream();
            await photo.Stream.CopyToAsync(data);

            response.Headers.CacheControl = "public, max-age=86400";
            return Results.Bytes(data.ToArray(), photo.Details.ContentType);
        });

        // The photo is saved in the same batch as the claim: an assessor never sees a claim without its photo.
        app.MapPost("/api/claims", async (IDocumentStore store, HttpRequest request) =>
        {
            if (await Body.ReadForm(request) is not { } form)
                return Body.Invalid;

            string Text(string name) => form[name].FirstOrDefault()?.Trim() ?? "";
            var (holder, policy, vehicle, statement, credit) = (Text("holder"), Text("policy"), Text("vehicle"), Text("statement"), Text("credit"));
            if (holder == "" || policy == "" || vehicle == "" || statement == "")
                return Results.BadRequest(new { error = "Fill in your name, policy number, vehicle and what happened." });

            if (form.Files.GetFile("photo") is not { } photo)
                return Results.BadRequest(new { error = "Add a photo of the damage." });
            if (photo.Length > MaxPhotoBytes)
                return Results.Json(new { error = $"The photo is too large, the limit is {MaxPhotoBytes >> 20} MiB." }, statusCode: StatusCodes.Status413PayloadTooLarge);

            using var buffer = new MemoryStream();
            await photo.CopyToAsync(buffer);
            var data = buffer.ToArray();
            if (Sniff(data) is not { } contentType)
                return Results.BadRequest(new { error = "Only JPEG and PNG photos are accepted." });

            // An identity gives claims short consecutive numbers, and the id is known before the save.
            var id = $"claims/{await store.Maintenance.SendAsync(new NextIdentityForOperation("claims"))}";
            using var session = store.OpenAsyncSession();
            await session.StoreAsync(new Claim(holder, policy, vehicle, statement, credit == "" ? null : credit, Now()), id);
            session.Advanced.Attachments.Store(id, "photo", new MemoryStream(data), contentType);
            await session.SaveChangesAsync();

            return Results.Ok(new { id });
        });

        // An adjuster verifies the claim, revised or not, and dispatches it.
        // A condition turns the review into a ruling, and every claim that needs a closer look is checked against it.
        app.MapPost("/api/claims/{id}/review", async (IDocumentStore store, HttpRequest request, string id) =>
        {
            if (await Body.Read<ReviewBody>(request) is not { } body || Tasks.Severities.Contains(body.Severity) == false || body.Parts.All(Tasks.Parts.Contains) == false)
                return Body.Invalid;

            var claimId = $"claims/{id}";
            JsonObject? doc;
            using (var read = store.OpenAsyncSession())
                doc = await LoadRaw(read, claimId);

            if (doc is null)
                return Results.NotFound(new { error = "Claim not found" });
            if (doc["Decision"] is null)
                return Results.Conflict(new { error = "The claim is still being assessed" });
            // The adjuster reviewed an older state of the claim.
            if (body.Token != doc["History"]!.AsArray().Count)
                return Results.Conflict(new { error = Stale });

            var at = Now();
            var rule = body.Condition?.Trim() ?? "";
            string? ruling = null;

            // The patch carries the change vector read above, so a write that lands in between fails the whole save, ruling included.
            using (var session = store.OpenAsyncSession())
            {
                if (rule != "")
                {
                    var entity = new Ruling(rule, body.Severity, claimId, at);
                    await session.StoreAsync(entity);
                    ruling = session.Advanced.GetDocumentId(entity);
                }

                session.Advanced.Defer(new PatchCommandData(claimId, (string?)doc["@metadata"]!["@change-vector"], new PatchRequest
                {
                    Script = Tasks.ReviewPatch,
                    Values = new()
                    {
                        ["severity"] = body.Severity,
                        ["parts"] = body.Parts.Distinct().ToArray(),
                        ["note"] = body.Note?.Trim() ?? "",
                        ["ruling"] = ruling,
                        ["at"] = at,
                    },
                }));

                try
                {
                    await session.SaveChangesAsync();
                }
                catch (ConcurrencyException)
                {
                    return Results.Conflict(new { error = Stale });
                }
            }

            if (ruling is not null)
                await Recheck(store, ruling, rule, claimId);
            return Results.Ok(new { id = claimId, ruling });
        });

        // Facets count the claims per status and per severity in one query over the desk index.
        app.MapGet("/api/stats", async (IDocumentStore store) =>
        {
            using var session = store.OpenAsyncSession();
            var facets = await session.Query<Claim, Claims_Desk>().Customize(c => c.WaitForNonStaleResults(StaleTimeout))
                .AggregateBy(f => f.ByField("Status")).AndAggregateBy(f => f.ByField("Severity")).ExecuteAsync();

            return new { status = Counts(facets["Status"]), severity = Counts(facets["Severity"]) };
        });

        // Starts the demo over: deletes every claim and ruling. The tasks and the routing rules stay.
        app.MapPost("/api/reset", async (IDocumentStore store) =>
        {
            foreach (var collection in new[] { "Claims", "Rulings" })
                await (await store.Operations.SendAsync(new DeleteByQueryOperation($"from {collection}"))).WaitForCompletionAsync();

            return new { reset = true };
        });
    }
}
