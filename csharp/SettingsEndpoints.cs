using Raven.Client.Documents;

// The routing rules: the document settings/routing, which the desk index reads.
static class SettingsEndpoints
{
    // Severe damage always needs a closer look.
    static readonly string[] FastTrack = ["minor", "moderate"];

    // A non-integer minAgreement fails the read, like any other wrong type.
    record RoutingBody(int MinAgreement, string FastTrackUpTo);

    static readonly IResult NotSetUp = Results.NotFound(new { error = "Run setup first" });

    static IResult Show(Settings routing) => Results.Ok(new { routing.MinAgreement, routing.FastTrackUpTo });

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/settings", async (IDocumentStore store) =>
        {
            using var session = store.OpenAsyncSession();
            var routing = await session.LoadAsync<Settings>("settings/routing");
            return routing is null ? NotSetUp : Show(routing);
        });

        app.MapPut("/api/settings", async (IDocumentStore store, HttpRequest request) =>
        {
            if (await Body.Read<RoutingBody>(request) is not { } body)
                return Body.Invalid;

            var assessors = Tasks.Assessors.Count;
            var valid = body.MinAgreement >= 1 && body.MinAgreement <= assessors && FastTrack.Contains(body.FastTrackUpTo);
            if (valid == false)
                return Results.BadRequest(new { error = $"minAgreement must be between 1 and {assessors} and fastTrackUpTo one of {string.Join(", ", FastTrack)}" });

            using var session = store.OpenAsyncSession();
            var routing = await session.LoadAsync<Settings>("settings/routing");
            if (routing is null)
                return NotSetUp;

            routing.MinAgreement = body.MinAgreement;
            routing.FastTrackUpTo = body.FastTrackUpTo;
            await session.SaveChangesAsync();
            return Show(routing);
        });
    }
}
