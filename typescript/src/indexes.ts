import { AbstractJavaScriptIndexCreationTask } from "ravendb";
import { Claim, Settings } from "./models";

// The claims desk. This index routes every claim: from the documents that the GenAI tasks write onto it, it works out the status, the reason
// for a closer look and the severity to show. No backend has routing code, they only query this index.
// Every claim, fast tracked or not, waits for an adjuster to verify it.
// The map is JavaScript that runs on the server.
export class Claims_Desk extends AbstractJavaScriptIndexCreationTask<Claim> {
  constructor() {
    super();
    const { load } = this.mapUtils();

    this.map("Claims", (claim) => {
      // The GenAI tasks write Decision and Check onto the claim, and an adjuster's review writes Review.
      const decision = claim.Decision;
      const check = claim.Check;
      const review = claim.Review;
      // The routing rules are a document. The map reads it, so changing it in Studio or through the settings endpoint re-routes every claim.
      const routing = load<Settings>("settings/routing", "Settings");
      // Until the judge's Decision and the ruling check's Check are both there, the claim is still being assessed.
      const assessed = decision != null && check != null;

      // The ruling that the check applied to this claim, if any, and the proposed severity: that ruling's, else the judge's.
      let ruling = null;
      let proposed = decision != null ? decision.Severity : null;
      if (check != null && check.Applies && check.Ruling != null) {
        ruling = check.Ruling;
        proposed = check.Severity;
      }
      // The proposed severity as a number, to compare with the fast-track limit.
      const rank = proposed === "minor" ? 1 : proposed === "moderate" ? 2 : 3;
      // The highest severity that is still fast tracked.
      const limit = routing.FastTrackUpTo === "minor" ? 1 : 2;

      // Why the claim needs a closer look, or null when it can be fast tracked. It comes from the proposal and not from the review,
      // so a dispatched claim keeps its route.
      let reason = null;
      if (assessed) {
        // Fewer assessors than MinAgreement gave the judge's severity, and no ruling settles it.
        if (ruling == null && decision.SeverityVotes < routing.MinAgreement) reason = "Assessors disagree";
        // Above the limit. Severe damage is a possible total loss.
        else if (rank > limit) reason = proposed === "severe" ? "Possible total loss" : "Above the fast-track limit";
      }
      // Dispatched once an adjuster has reviewed the claim, else Assessing, CloserLook when there is a reason, or FastTracked.
      const status = review != null ? "Dispatched" : !assessed ? "Assessing" : reason != null ? "CloserLook" : "FastTracked";

      return {
        Holder: claim.Holder,
        Vehicle: claim.Vehicle,
        Reported: claim.Reported,
        Status: status,
        Reason: reason,
        // The adjuster's severity once reviewed, else the proposal.
        Severity: review != null ? review.Severity : proposed,
        // The ruling that was applied.
        Ruling: ruling,
        // The ruling that the ruling check looked at, applied or not.
        Checked: check != null ? check.Ruling : null,
        // The order on the desk: the claims that need a closer look come first.
        Rank: status === "CloserLook" ? 0 : 1,
      };
    });

    // Exact, so facets count the values as written (FastTracked, not fasttracked), and stored, so a query returns what the map computes.
    for (const field of ["Status", "Reason", "Severity", "Ruling", "Checked"]) {
      this.index(field, "Exact");
      this.store(field, "Yes");
    }
  }
}
