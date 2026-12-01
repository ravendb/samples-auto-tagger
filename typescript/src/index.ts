// Starts the API: one document store, the database created if it is missing, then the routes.
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { createClaimsRouter } from "./routes/claims";
import { createRulingsRouter } from "./routes/rulings";
import { createSettingsRouter } from "./routes/settings";
import { createSetupRouter } from "./routes/setup";
import { CreateDatabaseOperation, DocumentStore, GetDatabaseRecordOperation, GetIndexOperation, GetStatisticsOperation } from "ravendb";

async function main() {
  // One DocumentStore per application: it is thread-safe and owns the connection pool.
  const store = new DocumentStore([process.env.RAVENDB_URL ?? "http://localhost:8080"], process.env.RAVENDB_DATABASE ?? "Claims");
  store.initialize();

  for (let attempt = 1; ; attempt++) {
    try {
      await store.maintenance.server.send(new CreateDatabaseOperation({ databaseName: store.database }));
      break;
    } catch (e) {
      // The backends share one server and race to create the database; the loser waits for the winner's record.
      if (await store.maintenance.server.send(new GetDatabaseRecordOperation(store.database))) break;
      if (attempt === 10) throw e;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  const app = new Hono();

  app.get("/api/info", async (c) => {
    const stats = await store.maintenance.send(new GetStatisticsOperation());
    // Setup creates the desk index last, so its presence means setup finished.
    const ready = (await store.maintenance.send(new GetIndexOperation("Claims/Desk"))) != null;
    return c.json({ backend: "typescript", database: store.database, documents: stats.countOfDocuments, ready });
  });

  app.notFound((c) => c.json({ error: "Not Found" }, 404));

  app.route("/", createSetupRouter(store));
  app.route("/", createClaimsRouter(store));
  app.route("/", createRulingsRouter(store));
  app.route("/", createSettingsRouter(store));

  serve({ fetch: app.fetch, port: parseInt(process.env.PORT ?? "5000", 10) });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
