# Starts the API: one document store on the Claims database, then the routers.
import os
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from ravendb import GetIndexOperation, GetStatisticsOperation

from app.routers import claims, rulings, settings
from app.store import open_store


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Aspire creates the database, and setup has filled it before the backend starts.
    store = open_store()
    app.state.store = store
    yield
    store.close()


app = FastAPI(lifespan=lifespan)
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
