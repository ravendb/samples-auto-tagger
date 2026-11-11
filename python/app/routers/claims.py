# Report a claim with its photo, list the desk, read one claim, verify and dispatch it, and count the claims. Reads go through the Claims/Desk index.
import time
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from ravendb import DeleteByQueryOperation, IndexQuery, NextIdentityForOperation, PatchByQueryOperation
from ravendb.documents.commands.batches import PatchCommandData
from ravendb.documents.operations.patch import PatchRequest
from ravendb.exceptions.raven_exceptions import ConcurrencyException

from app import clock
from app.body import invalid, read_form, read_object
from app.indexes import Claims_Desk
from app.models import Claim, Ruling
from app.tasks import EMBEDDINGS_TASK, PARTS, RECHECK, REVIEW_PATCH, SEVERITIES

router = APIRouter()

STALE_TIMEOUT = timedelta(seconds=5)

MAX_PHOTO_BYTES = 10 * 1024 * 1024

STATUSES = ("Assessing", "FastTracked", "CloserLook", "Dispatched")

STALE = "The claim changed while you were looking at it"

# The desk index computes the status, its reason and the order: claims that need a closer look first.
ROWS = "from index 'Claims/Desk' %s order by Rank, Reported desc select id() as Id, Holder, Vehicle, Reported, Status, Reason, Severity, Ruling"

NEAREST_RULING = f"from 'Rulings' where vector.search(embedding.text(Condition, ai.task('{EMBEDDINGS_TASK}')), $condition) select id() as Id limit 1"


# The format comes from the first bytes, not from the file name or the declared type.
def sniff(data):
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"


def query(session, rql, **parameters):
    found = session.advanced.raw_query(rql, dict).wait_for_non_stale_results(STALE_TIMEOUT)
    for name, value in parameters.items():
        found.add_parameter(name, value)
    return list(found)


def rows(session, where="", **parameters):
    return [
        {"id": r["Id"], "holder": r["Holder"], "vehicle": r["Vehicle"], "reported": r["Reported"], "status": r["Status"], "reason": r["Reason"], "severity": r["Severity"], "ruling": r["Ruling"]}
        for r in query(session, ROWS % where, **parameters)
    ]


# A new ruling is searchable only after the embeddings task has embedded it. Once it is the nearest ruling to its own condition,
# the claims that need a closer look are updated, so that the ruling search checks them again.
def recheck(store, ruling, condition, claim):
    deadline = time.monotonic() + 30
    while True:
        with store.open_session() as session:
            nearest = query(session, NEAREST_RULING, condition=condition)
        if nearest and nearest[0]["Id"] == ruling or time.monotonic() > deadline:
            break
        time.sleep(0.5)
    patch = IndexQuery(RECHECK)
    patch.query_parameters = {"claim": claim}
    store.operations.send(PatchByQueryOperation(patch))


# The desk: every claim, or only the claims with one status.
@router.get("/api/claims")
def list_claims(request: Request, status: str | None = None):
    if status is not None and status not in STATUSES:
        raise HTTPException(400, f"status must be one of {', '.join(STATUSES)}")

    with request.app.state.store.open_session() as session:
        return rows(session, "where Status = $status", status=status) if status else rows(session)


# The token counts the history entries. It grows with every automated assessment, ruling check and review, so it names the state the adjuster is looking at.
@router.get("/api/claims/{id}")
def get_claim(id: str, request: Request):
    id = f"claims/{id}"
    with request.app.state.store.open_session() as session:
        doc = session.load(id, dict)
        if doc is None:
            raise HTTPException(404, "Claim not found")

        history = doc.get("History") or []

        return {
            **rows(session, "where id() = $id", id=id)[0],
            "policy": doc.get("Policy"),
            "statement": doc.get("Statement"),
            "credit": doc.get("Credit"),
            "assessments": doc.get("Assessments") or {},
            "decision": doc.get("Decision"),
            "check": doc.get("Check"),
            "review": doc.get("Review"),
            "history": history,
            "token": len(history),
        }


# Photos never change, so browsers may keep them.
@router.get("/api/claims/{id}/photo")
def get_photo(id: str, request: Request):
    with request.app.state.store.open_session() as session:
        try:
            photo = session.advanced.attachments.get(f"claims/{id}", "photo")
        except ValueError:
            # The server answers 404 for a missing claim or attachment, and the client reports it as an invalid response.
            photo = None
        if photo is None:
            raise HTTPException(404, "Claim not found")

        return Response(photo.data, media_type=photo.details.content_type, headers={"Cache-Control": "public, max-age=86400"})


# The photo is saved in the same batch as the claim: an assessor never sees a claim without its photo.
@router.post("/api/claims")
def add_claim(request: Request, form=Depends(read_form)):
    def text(name):
        value = form.get(name)
        return value.strip() if isinstance(value, str) else ""

    holder, policy, vehicle, statement = map(text, ("holder", "policy", "vehicle", "statement"))
    if not (holder and policy and vehicle and statement):
        raise HTTPException(400, "Fill in your name, policy number, vehicle and what happened.")

    photo = form.get("photo")
    if photo is None or isinstance(photo, str):
        raise HTTPException(400, "Add a photo of the damage.")
    if photo.size > MAX_PHOTO_BYTES:
        raise HTTPException(413, f"The photo is too large, the limit is {MAX_PHOTO_BYTES >> 20} MiB.")

    data = photo.file.read()
    content_type = sniff(data)
    if content_type is None:
        raise HTTPException(400, "Only JPEG and PNG photos are accepted.")

    store = request.app.state.store
    # An identity gives claims short consecutive numbers, and the id is known before the save.
    id = f"claims/{store.maintenance.send(NextIdentityForOperation('claims'))}"
    with store.open_session() as session:
        session.store(Claim(holder, policy, vehicle, statement, text("credit") or None, clock.now()), id)
        session.advanced.attachments.store(id, "photo", data, content_type)
        session.save_changes()

    return {"id": id}


# An adjuster verifies the claim, revised or not, and dispatches it.
# A condition turns the review into a ruling, and every claim that needs a closer look is checked against it.
@router.post("/api/claims/{id}/review")
def review(id: str, request: Request, body: dict = Depends(read_object("severity", "parts", "note", "condition", "token"))):
    severity, parts, note, condition, token = map(body.get, ("severity", "parts", "note", "condition", "token"))
    optional = lambda v: v is None or isinstance(v, str)
    if severity not in SEVERITIES or not isinstance(parts, list) or not all(p in PARTS for p in parts) or not optional(note) or not optional(condition) or type(token) is not int:
        raise invalid()

    id = f"claims/{id}"
    store = request.app.state.store
    with store.open_session() as session:
        doc = session.load(id, dict)

    if doc is None:
        raise HTTPException(404, "Claim not found")
    if doc.get("Decision") is None:
        raise HTTPException(409, "The claim is still being assessed")
    # The adjuster reviewed an older state of the claim.
    if token != len(doc["History"]):
        raise HTTPException(409, STALE)

    at = clock.now()
    rule = (condition or "").strip()
    ruling = None

    # The patch carries the change vector read above, so a write that lands in between fails the whole save, ruling included.
    with store.open_session() as session:
        if rule:
            entity = Ruling(rule, severity, id, at)
            session.store(entity)
            ruling = session.advanced.get_document_id(entity)

        values = {"severity": severity, "parts": list(dict.fromkeys(parts)), "note": (note or "").strip(), "ruling": ruling, "at": at}
        session.advanced.defer(PatchCommandData(id, doc["@metadata"]["@change-vector"], PatchRequest(REVIEW_PATCH, values)))

        try:
            session.save_changes()
        except ConcurrencyException:
            raise HTTPException(409, STALE)

    if ruling:
        recheck(store, ruling, rule, id)
    return {"id": id, "ruling": ruling}


# Facets count the claims per status and per severity in one query over the desk index.
@router.get("/api/stats")
def stats(request: Request):
    with request.app.state.store.open_session() as session:
        facets = (
            session.query_index_type(Claims_Desk).wait_for_non_stale_results(STALE_TIMEOUT)
            .aggregate_by(lambda f: f.by_field("Status")).and_aggregate_by(lambda f: f.by_field("Severity")).execute()
        )
        counts = lambda field: {v.range_: v.count_ for v in facets[field].values}

        return {"status": counts("Status"), "severity": counts("Severity")}


# Starts the demo over: deletes every claim and ruling. The tasks and the routing rules stay.
@router.post("/api/reset")
def reset(request: Request):
    for collection in ("Claims", "Rulings"):
        request.app.state.store.operations.send_async(DeleteByQueryOperation(f"from {collection}")).wait_for_completion()

    return {"reset": True}
