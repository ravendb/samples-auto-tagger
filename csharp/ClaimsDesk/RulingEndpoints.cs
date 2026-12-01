using Raven.Client.Documents;

// The adjuster rulings, each with the claims it was applied to and checked against.
static class RulingEndpoints
{
    public static void Map(WebApplication app)
    {
        // Applied counts the claims each ruling put on the fast track, and checked the claims it was checked against, from facets over the desk index.
        app.MapGet("/api/rulings", async (IDocumentStore store) =>
        {
            using var session = store.OpenAsyncSession();
            var found = await session.Query<Ruling>().Customize(c => c.WaitForNonStaleResults(ClaimEndpoints.StaleTimeout)).OrderByDescending(r => r.At).ToListAsync();
            var ids = found.Select(r => session.Advanced.GetDocumentId(r)).ToList();

            var facets = await session.Query<Claim, Claims_Desk>().Customize(c => c.WaitForNonStaleResults(ClaimEndpoints.StaleTimeout))
                .AggregateBy(f => f.ByField("Ruling")).AndAggregateBy(f => f.ByField("Checked")).ExecuteAsync();
            var applied = ClaimEndpoints.Counts(facets["Ruling"]);
            var checks = ClaimEndpoints.Counts(facets["Checked"]);

            // The embeddings task writes one document per ruling, some time after the ruling is saved.
            var embeddings = await session.LoadAsync<object>(ids.Select(i => $"embeddings/{i.ToLowerInvariant()}"));

            return found.Select((r, n) => new
            {
                Id = ids[n], r.Condition, r.Severity, r.ClaimId, r.At,
                Applied = applied.GetValueOrDefault(ids[n]),
                Checked = checks.GetValueOrDefault(ids[n]),
                Embedded = embeddings.GetValueOrDefault($"embeddings/{ids[n].ToLowerInvariant()}") is not null,
            });
        });
    }
}
