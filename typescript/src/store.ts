// Opens the document store on the Claims database that Aspire created.
import { DocumentStore } from "ravendb";

// Aspire passes the database as the "claims" connection string: URL=<server>;Database=<name>.
export function openStore() {
  const value = process.env.ConnectionStrings__claims;
  if (!value) throw new Error("ConnectionStrings__claims is not set: start the app with Aspire, or set it to URL=<server>;Database=<name>");
  const parts = new Map(
    value.split(";").filter((pair) => pair.trim()).map((pair) => {
      const at = pair.indexOf("=");
      return [pair.slice(0, at).trim().toLowerCase(), pair.slice(at + 1).trim()] as const;
    })
  );
  // One DocumentStore per application: it is thread-safe and owns the connection pool.
  const store = new DocumentStore([parts.get("url")!], parts.get("database")!);
  store.initialize();
  return store;
}
