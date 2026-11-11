// Report a claim with its photo, list the desk, read one claim, verify and dispatch it, and count the claims. Reads go through the Claims/Desk index.
import { Hono } from "hono";
import { DeleteByQueryOperation, IDocumentSession, IDocumentStore, IndexQuery, NextIdentityForOperation, PatchByQueryOperation, PatchCommandData, PatchRequest } from "ravendb";
import { invalidBody, readBody, readForm } from "../body";
import { Claims_Desk } from "../indexes";
import { Claim, Ruling } from "../models";
import { REVIEW_PATCH, EMBEDDINGS_TASK, PARTS, RECHECK, SEVERITIES } from "../tasks";

export const STALE_TIMEOUT = 5000;

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const STATUSES = ["Assessing", "FastTracked", "CloserLook", "Dispatched"];

const STALE = "The claim changed while you were looking at it";

// The desk index computes the status, its reason and the order: claims that need a closer look first.
const ROWS = "from index 'Claims/Desk' %s order by Rank, Reported desc select id() as Id, Holder, Vehicle, Reported, Status, Reason, Severity, Ruling";

const NEAREST_RULING = `from 'Rulings' where vector.search(embedding.text(Condition, ai.task('${EMBEDDINGS_TASK}')), $condition) select id() as Id limit 1`;

// The format comes from the first bytes, not from the file name or the declared type.
const sniff = (data: Buffer) =>
  data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "image/jpeg"
  : data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? "image/png"
  : null;

const rows = async (session: IDocumentSession, where: string, parameters: Record<string, string>) => {
  const query = session.advanced.rawQuery<any>(ROWS.replace("%s", where)).waitForNonStaleResults(STALE_TIMEOUT);
  for (const [name, value] of Object.entries(parameters)) query.addParameter(name, value);
  return (await query.all()).map((r) => ({
    id: r.Id, holder: r.Holder, vehicle: r.Vehicle, reported: r.Reported, status: r.Status, reason: r.Reason, severity: r.Severity, ruling: r.Ruling,
  }));
};

// A new ruling is searchable only after the embeddings task has embedded it. Once it is the nearest ruling to its own condition,
// the claims that need a closer look are updated, so that the ruling search checks them again.
async function recheck(store: IDocumentStore, ruling: string, condition: string, claim: string) {
  const deadline = Date.now() + 30_000;
  for (;;) {

    const session = store.openSession();
    try {
      const nearest = await session.advanced.rawQuery<any>(NEAREST_RULING).addParameter("condition", condition).waitForNonStaleResults(STALE_TIMEOUT).all();
      if (nearest[0]?.Id === ruling || Date.now() > deadline) break;
    } finally {
      session.dispose();
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  await store.operations.send(new PatchByQueryOperation(Object.assign(new IndexQuery(RECHECK), { queryParameters: { claim } })));
}

export function createClaimsRouter(store: IDocumentStore) {
  const router = new Hono();

  // The desk: every claim, or only the claims with one status.
  router.get("/api/claims", async (c) => {
    const status = c.req.query("status");
    if (status !== undefined && !STATUSES.includes(status)) return c.json({ error: `status must be one of ${STATUSES.join(", ")}` }, 400);
    const session = store.openSession();
    try {
      return c.json(await rows(session, status ? "where Status = $status" : "", status ? { status } : {}));
    } finally {
      session.dispose();
    }
  });

  // The token counts the history entries. It grows with every automated assessment, ruling check and review, so it names the state the adjuster is looking at.
  router.get("/api/claims/:id", async (c) => {
    const id = `claims/${c.req.param("id")}`;
    const session = store.openSession();
    try {
      const doc = await session.load<any>(id);
      if (!doc) return c.json({ error: "Claim not found" }, 404);

      return c.json({
        ...(await rows(session, "where id() = $id", { id }))[0],
        policy: doc.Policy,
        statement: doc.Statement,
        credit: doc.Credit,
        assessments: doc.Assessments ?? {},
        decision: doc.Decision ?? null,
        check: doc.Check ?? null,
        review: doc.Review ?? null,
        history: doc.History ?? [],
        token: (doc.History ?? []).length,
      });
    } finally {
      session.dispose();
    }
  });

  // Photos never change, so browsers may keep them.
  router.get("/api/claims/:id/photo", async (c) => {
    const session = store.openSession();
    try {
      const photo = await session.advanced.attachments.get(`claims/${c.req.param("id")}`, "photo");
      if (!photo) return c.json({ error: "Claim not found" }, 404);

      return c.body(new Uint8Array(Buffer.concat(await photo.data.toArray())), 200, { "Content-Type": photo.details.contentType, "Cache-Control": "public, max-age=86400" });
    } finally {
      session.dispose();
    }
  });

  // The photo is saved in the same batch as the claim: an assessor never sees a claim without its photo.
  router.post("/api/claims", async (c) => {
    const form = await readForm(c);
    if (!form) return invalidBody(c);

    const text = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    const [holder, policy, vehicle, statement] = ["holder", "policy", "vehicle", "statement"].map(text);
    if (!holder || !policy || !vehicle || !statement) return c.json({ error: "Fill in your name, policy number, vehicle and what happened." }, 400);

    const photo = form.get("photo");
    if (!photo || typeof photo === "string") return c.json({ error: "Add a photo of the damage." }, 400);
    if (photo.size > MAX_PHOTO_BYTES) return c.json({ error: `The photo is too large, the limit is ${MAX_PHOTO_BYTES >> 20} MiB.` }, 413);

    const data = Buffer.from(await photo.arrayBuffer());
    const contentType = sniff(data);
    if (!contentType) return c.json({ error: "Only JPEG and PNG photos are accepted." }, 400);

    // An identity gives claims short consecutive numbers, and the id is known before the save.
    const id = `claims/${await store.maintenance.send(new NextIdentityForOperation("claims"))}`;
    const session = store.openSession();
    try {
      await session.store(new Claim(holder, policy, vehicle, statement, text("credit") || null, new Date().toISOString()), id);
      session.advanced.attachments.store(id, "photo", data, contentType);
      await session.saveChanges();
    } finally {
      session.dispose();
    }

    return c.json({ id });
  });

  // An adjuster verifies the claim, revised or not, and dispatches it.
  // A condition turns the review into a ruling, and every claim that needs a closer look is checked against it.
  router.post("/api/claims/:id/review", async (c) => {
    const body = await readBody(c, "severity", "parts", "note", "condition", "token");
    const { severity, parts, note, condition, token } = body ?? {};
    const optional = (v: unknown) => v == null || typeof v === "string";
    if (!SEVERITIES.includes(severity) || !Array.isArray(parts) || !parts.every((p) => PARTS.includes(p)) || !optional(note) || !optional(condition) || !Number.isInteger(token))
      return invalidBody(c);

    const id = `claims/${c.req.param("id")}`;
    const read = store.openSession();
    let doc;
    try {
      doc = await read.load<any>(id);
    } finally {
      read.dispose();
    }

    if (!doc) return c.json({ error: "Claim not found" }, 404);
    if (!doc.Decision) return c.json({ error: "The claim is still being assessed" }, 409);
    // The adjuster reviewed an older state of the claim.
    if (token !== doc.History.length) return c.json({ error: STALE }, 409);

    const at = new Date().toISOString();
    const rule = (condition ?? "").trim();
    let ruling: string | null = null;

    // The patch carries the change vector read above, so a write that lands in between fails the whole save, ruling included.
    const session = store.openSession();
    try {
      if (rule) {
        const entity = new Ruling(rule, severity, id, at);
        await session.store(entity);
        ruling = session.advanced.getDocumentId(entity);
      }

      const patch = PatchRequest.forScript(REVIEW_PATCH);
      patch.values = { severity, parts: [...new Set(parts)], note: (note ?? "").trim(), ruling, at };
      session.advanced.defer(new PatchCommandData(id, doc["@metadata"]["@change-vector"], patch));

      await session.saveChanges();
    } catch (e: any) {
      if (e?.name !== "ConcurrencyException") throw e;
      return c.json({ error: STALE }, 409);
    } finally {
      session.dispose();
    }

    if (ruling) await recheck(store, ruling, rule, id);
    return c.json({ id, ruling });
  });

  // Facets count the claims per status and per severity in one query over the desk index.
  router.get("/api/stats", async (c) => {
    const session = store.openSession();
    try {
      const facets = await session.query({ index: Claims_Desk }).waitForNonStaleResults(STALE_TIMEOUT)
        .aggregateBy((f) => f.byField("Status")).andAggregateBy((f) => f.byField("Severity")).execute();
      const counts = (field: string) => Object.fromEntries(facets[field].values.map((v) => [v.range, v.count]));

      return c.json({ status: counts("Status"), severity: counts("Severity") });
    } finally {
      session.dispose();
    }
  });

  // Starts the demo over: deletes every claim and ruling. The tasks and the routing rules stay.
  router.post("/api/reset", async (c) => {
    for (const collection of ["Claims", "Rulings"]) await (await store.operations.send(new DeleteByQueryOperation(`from ${collection}`))).waitForCompletion();

    return c.json({ reset: true });
  });

  return router;
}
