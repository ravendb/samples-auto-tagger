// The adjuster rulings, each with the claims it was applied to and checked against.
import { Hono } from "hono";
import { IDocumentStore } from "ravendb";
import { Claims_Desk } from "../indexes";
import { Ruling } from "../models";
import { STALE_TIMEOUT } from "./claims";

export function createRulingsRouter(store: IDocumentStore) {
  const router = new Hono();

  // Applied counts the claims each ruling put on the fast track, and checked the claims it was checked against, from facets over the desk index.
  router.get("/api/rulings", async (c) => {
    const session = store.openSession();
    try {
      const found = await session.query(Ruling).orderByDescending("At").waitForNonStaleResults(STALE_TIMEOUT).all();
      const ids = found.map((r) => session.advanced.getDocumentId(r));

      const facets = await session.query({ index: Claims_Desk }).waitForNonStaleResults(STALE_TIMEOUT).aggregateBy((f) => f.byField("Ruling")).andAggregateBy((f) => f.byField("Checked")).execute();
      const count = (facet: string) => Object.fromEntries(facets[facet].values.map((v) => [v.range, v.count]));
      const applied = count("Ruling");
      const checked = count("Checked");

      // The embeddings task writes one document per ruling, some time after the ruling is saved.
      const embeddings = await session.load<object>(ids.map((i) => `embeddings/${i.toLowerCase()}`));

      return c.json(found.map((r, n) => ({
        id: ids[n], condition: r.Condition, severity: r.Severity, claimId: r.ClaimId, at: r.At,
        applied: applied[ids[n]] ?? 0, checked: checked[ids[n]] ?? 0, embedded: embeddings[`embeddings/${ids[n].toLowerCase()}`] != null,
      })));
    } finally {
      session.dispose();
    }
  });

  return router;
}
