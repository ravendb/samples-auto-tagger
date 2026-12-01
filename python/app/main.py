# Starts the API: one document store, the database created if it is missing, then the routers.
import asyncio
import os
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from ravendb import DocumentStore, GetIndexOperation, GetStatisticsOperation
from ravendb.serverwide.database_record import DatabaseRecord
from ravendb.serverwide.operations.common import CreateDatabaseOperation, GetDatabaseRecordOperation

from app.routers import claims, rulings, settings, setup


@asynccontextmanager
async def lifespan(app: FastAPI):
    # One DocumentStore per application: it is thread-safe and owns the connection pool.
    store = DocumentStore(urls=[os.environ.get("RAVENDB_URL", "http://localhost:8080")], database=os.environ.get("RAVENDB_DATABASE", "Claims"))
    store.initialize()

    for attempt in range(1, 11):
        try:
            store.maintenance.server.send(CreateDatabaseOperation(DatabaseRecord(store.database)))
            break
        except Exception:
            # The backends share one server and race to create the database; the loser waits for the winner's record.
            if store.maintenance.server.send(GetDatabaseRecordOperation(store.database)) is not None:
                break
            if attempt == 10:
                raise
            await asyncio.sleep(0.5)

    app.state.store = store
    yield
    store.close()


app = FastAPI(lifespan=lifespan)
app.include_router(setup.router)
app.include_router(claims.router)
app.include_router(rulings.router)
app.include_router(settings.router)


@app.exception_handler(HTTPException)
def error(request: Request, e: HTTPException):
    return JSONResponse({"error": e.detail}, e.status_code)


@app.get("/api/info")
def info(request: Request):
    store = request.app.state.store
    stats = store.maintenance.send(GetStatisticsOperation())
    # Setup creates the desk index last, so its presence means setup finished.
    ready = store.maintenance.send(GetIndexOperation("Claims/Desk")) is not None
    return {"backend": "python", "database": store.database, "documents": stats.count_of_documents, "ready": ready}


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "5000")))
