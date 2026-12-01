# Opens the document store on the Claims database that Aspire created.
import os

from ravendb import DocumentStore


# Aspire passes the database as the "claims" connection string: URL=<server>;Database=<name>.
def open_store():
    value = os.environ.get("ConnectionStrings__claims")
    if not value:
        raise RuntimeError("ConnectionStrings__claims is not set: start the app with Aspire, or set it to URL=<server>;Database=<name>")
    parts = {key.strip().lower(): part.strip() for key, _, part in (pair.partition("=") for pair in value.split(";") if pair.strip())}
    # One DocumentStore per application: it is thread-safe and owns the connection pool.
    store = DocumentStore(urls=[parts["url"]], database=parts["database"])
    store.initialize()
    return store
