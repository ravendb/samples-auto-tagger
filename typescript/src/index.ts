// Starts the API: one document store on the Claims database, then the routes.
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createClaimsRouter } from "./routes/claims";
import { createRulingsRouter } from "./routes/rulings";
import { createSettingsRouter } from "./routes/settings";
import { openStore } from "./store";
import { GetIndexOperation, GetStatisticsOperation } from "ravendb";

async function main() {
  // Aspire creates the database, and setup has filled it before the backend starts.
  const store = openStore();

  const app = new Hono();

  app.get("/api/info", async (c) => {
    const stats = await store.maintenance.send(new GetStatisticsOperation());
    // Setup creates the desk index last, so its presence means setup finished.
    const ready = (await store.maintenance.send(new GetIndexOperation("Claims/Desk"))) != null;
    return c.json({ backend: "typescript", database: store.database, documents: stats.countOfDocuments, ready });
  });

  app.notFound((c) => c.json({ error: "Not Found" }, 404));

  app.route("/", createClaimsRouter(store));
  app.route("/", createRulingsRouter(store));
  app.route("/", createSettingsRouter(store));

  serve({ fetch: app.fetch, port: parseInt(process.env.PORT ?? "5000", 10) });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
