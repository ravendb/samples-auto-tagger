using Microsoft.AspNetCore.Http.Features;
using Raven.Client.Documents;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Operations.Indexes;
using Raven.Client.ServerWide;
using Raven.Client.ServerWide.Operations;

// Starts the API: one document store, the database created if it is missing, then the routes.
var builder = WebApplication.CreateBuilder(args);

// The request size is not limited here: the claim endpoint refuses a photo that is too large with a message, not a reset connection.
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = null);
// The form reader's own limit is lifted for the same reason.
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = long.MaxValue);

// One DocumentStore per application: it is thread-safe and owns the connection pool.
var store = new DocumentStore
{
    Urls = [builder.Configuration["RAVENDB_URL"] ?? "http://localhost:8080"],
    Database = builder.Configuration["RAVENDB_DATABASE"] ?? "Claims",
};
store.Initialize();

for (var attempt = 1; ; attempt++)
{
    try
    {
        await store.Maintenance.Server.SendAsync(new CreateDatabaseOperation(new DatabaseRecord(store.Database)));
        break;
    }
    catch when (attempt < 10)
    {
        // The backends share one server and race to create the database; the loser waits for the winner's record.
        if (await store.Maintenance.Server.SendAsync(new GetDatabaseRecordOperation(store.Database)) is not null)
            break;
        await Task.Delay(500);
    }
}

builder.Services.AddSingleton<IDocumentStore>(store);

var app = builder.Build();

app.MapGet("/api/info", async (IDocumentStore store) =>
{
    var stats = await store.Maintenance.SendAsync(new GetStatisticsOperation());
    // Setup creates the desk index last, so its presence means setup finished.
    var ready = await store.Maintenance.SendAsync(new GetIndexOperation("Claims/Desk")) is not null;
    return new { backend = "csharp", database = store.Database, documents = stats.CountOfDocuments, ready };
});

SetupEndpoints.Map(app);
ClaimEndpoints.Map(app);
RulingEndpoints.Map(app);
SettingsEndpoints.Map(app);

app.MapFallback(() => Results.NotFound(new { error = "Not Found" }));

app.Run($"http://+:{builder.Configuration["PORT"] ?? "5000"}");
