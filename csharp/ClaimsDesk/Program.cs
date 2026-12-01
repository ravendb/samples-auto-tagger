using Microsoft.AspNetCore.Http.Features;
using Raven.Client.Documents;
using Raven.Client.Documents.Operations;
using Raven.Client.Documents.Operations.Indexes;

// Starts the API: one document store on the Claims database, then the routes.
var builder = WebApplication.CreateBuilder(args);

// The request size is not limited here: the claim endpoint refuses a photo that is too large with a message, not a reset connection.
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = null);
// The form reader's own limit is lifted for the same reason.
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = long.MaxValue);

// One DocumentStore per application: it is thread-safe and owns the connection pool.
// Aspire creates the Claims database and passes it as the "claims" connection string; setup has filled it before the backend starts.
builder.AddRavenDBClient("claims");

var app = builder.Build();

app.MapGet("/api/info", async (IDocumentStore store) =>
{
    var stats = await store.Maintenance.SendAsync(new GetStatisticsOperation());
    // Setup creates the desk index last, so its presence means setup finished.
    var ready = await store.Maintenance.SendAsync(new GetIndexOperation("Claims/Desk")) is not null;
    return new { backend = "csharp", database = store.Database, documents = stats.CountOfDocuments, ready };
});

ClaimEndpoints.Map(app);
RulingEndpoints.Map(app);
SettingsEndpoints.Map(app);

app.MapFallback(() => Results.NotFound(new { error = "Not Found" }));

app.Run($"http://+:{builder.Configuration["PORT"] ?? "5000"}");
