# The routing rules: the document settings/routing, which the desk index reads.
from fastapi import APIRouter, Depends, HTTPException, Request

from app.body import invalid, read_object
from app.models import Setting
from app.tasks import ASSESSORS

router = APIRouter()

# Severe damage always needs a closer look.
FAST_TRACK = ["minor", "moderate"]


@router.get("/api/settings")
def get_settings(request: Request):
    with request.app.state.store.open_session() as session:
        routing = session.load("settings/routing", Setting)
        if routing is None:
            raise HTTPException(404, "Run setup first")
        return {"minAgreement": routing.MinAgreement, "fastTrackUpTo": routing.FastTrackUpTo}


@router.put("/api/settings")
def put_settings(request: Request, body: dict = Depends(read_object("minAgreement", "fastTrackUpTo"))):
    min_agreement, fast_track_up_to = body.get("minAgreement"), body.get("fastTrackUpTo")
    if type(min_agreement) is not int or not isinstance(fast_track_up_to, str):
        raise invalid()

    if not 1 <= min_agreement <= len(ASSESSORS) or fast_track_up_to not in FAST_TRACK:
        raise HTTPException(400, f"minAgreement must be between 1 and {len(ASSESSORS)} and fastTrackUpTo one of {', '.join(FAST_TRACK)}")

    with request.app.state.store.open_session() as session:
        routing = session.load("settings/routing", Setting)
        if routing is None:
            raise HTTPException(404, "Run setup first")

        routing.MinAgreement, routing.FastTrackUpTo = min_agreement, fast_track_up_to
        session.save_changes()

    return {"minAgreement": routing.MinAgreement, "fastTrackUpTo": routing.FastTrackUpTo}
