// The routing rules: the document settings/routing, which the desk index reads.
import { Hono } from "hono";
import { IDocumentStore } from "ravendb";
import { invalidBody, readBody } from "../body";
import { Settings } from "../models";
import { ASSESSORS } from "../tasks";

// Severe damage always needs a closer look.
const FAST_TRACK = ["minor", "moderate"];

export function createSettingsRouter(store: IDocumentStore) {
  const router = new Hono();

  router.get("/api/settings", async (c) => {
    const session = store.openSession();
    try {
      const routing = await session.load<Settings>("settings/routing", Settings);
      if (!routing) return c.json({ error: "Run setup first" }, 404);
      return c.json({ minAgreement: routing.MinAgreement, fastTrackUpTo: routing.FastTrackUpTo });
    } finally {
      session.dispose();
    }
  });

  router.put("/api/settings", async (c) => {
    const body = await readBody(c, "minAgreement", "fastTrackUpTo");
    const { minAgreement, fastTrackUpTo } = body ?? {};
    if (!Number.isInteger(minAgreement) || typeof fastTrackUpTo !== "string") return invalidBody(c);

    const assessors = Object.keys(ASSESSORS).length;
    if (minAgreement < 1 || minAgreement > assessors || !FAST_TRACK.includes(fastTrackUpTo))
      return c.json({ error: `minAgreement must be between 1 and ${assessors} and fastTrackUpTo one of ${FAST_TRACK.join(", ")}` }, 400);

    const session = store.openSession();
    try {
      const routing = await session.load<Settings>("settings/routing", Settings);
      if (!routing) return c.json({ error: "Run setup first" }, 404);

      routing.MinAgreement = minAgreement;
      routing.FastTrackUpTo = fastTrackUpTo;
      await session.saveChanges();
      return c.json({ minAgreement, fastTrackUpTo });
    } finally {
      session.dispose();
    }
  });

  return router;
}
