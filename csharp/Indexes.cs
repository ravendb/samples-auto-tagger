// The map is translated and runs on the server, so the compiler's null analysis does not apply to it.
#nullable disable
using Raven.Client.Documents.Indexes;

// The claims desk. This index routes every claim: from the documents that the GenAI tasks write onto it, it works out the status, the reason
// for a closer look and the severity to show. No backend has routing code, they only query this index.
// Every claim, fast tracked or not, waits for an adjuster to verify it.
// The map is a typed LINQ expression that the client translates and the server runs.
public class Claims_Desk : AbstractIndexCreationTask<Claim>
{
    public Claims_Desk()
    {
        Map = claims =>
            from claim in claims
            // The routing rules are a document. The map reads it, so changing it in Studio or through the settings endpoint re-routes every claim.
            let routing = LoadDocument<Settings>("settings/routing")
            // The GenAI tasks write the judge's Decision and the ruling check's Check onto the claim. Until both are there it is still being assessed.
            let assessed = claim.Decision != null && claim.Check != null
            // The ruling that the check applied to this claim, if any.
            let ruling = claim.Check != null && claim.Check.Applies ? claim.Check.Ruling : null
            // The proposed severity: the applied ruling's, else the judge's.
            let proposed = ruling != null ? claim.Check.Severity : claim.Decision != null ? claim.Decision.Severity : null
            // The proposed severity as a number, to compare with the fast-track limit.
            let rank = proposed == "minor" ? 1 : proposed == "moderate" ? 2 : 3
            // The highest severity that is still fast tracked.
            let limit = routing.FastTrackUpTo == "minor" ? 1 : 2
            // Why the claim needs a closer look, or null when it can be fast tracked. It comes from the proposal and not from the review,
            // so a dispatched claim keeps its route.
            let reason = assessed == false ? null
                // Fewer assessors than MinAgreement gave the judge's severity, and no ruling settles it.
                : ruling == null && claim.Decision.SeverityVotes < routing.MinAgreement ? "Assessors disagree"
                // Above the limit. Severe damage is a possible total loss.
                : rank > limit ? (proposed == "severe" ? "Possible total loss" : "Above the fast-track limit")
                : null
            // Dispatched once an adjuster has reviewed the claim, else Assessing, CloserLook when there is a reason, or FastTracked.
            let status = claim.Review != null ? "Dispatched" : assessed == false ? "Assessing" : reason != null ? "CloserLook" : "FastTracked"
            select new
            {
                claim.Holder,
                claim.Vehicle,
                claim.Reported,
                Status = status,
                Reason = reason,
                // The adjuster's severity once reviewed, else the proposal.
                Severity = claim.Review != null ? claim.Review.Severity : proposed,
                // The ruling that was applied.
                Ruling = ruling,
                // The ruling that the ruling check looked at, applied or not.
                Checked = claim.Check != null ? claim.Check.Ruling : null,
                // The order on the desk: the claims that need a closer look come first.
                Rank = status == "CloserLook" ? 0 : 1,
            };

        // Exact, so facets count the values as written (FastTracked, not fasttracked), and stored, so a query returns what the map computes.
        foreach (var field in new[] { "Status", "Reason", "Severity", "Ruling", "Checked" })
        {
            Index(field, FieldIndexing.Exact);
            Store(field, FieldStorage.Yes);
        }
    }
}
