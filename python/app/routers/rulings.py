# The adjuster rulings, each with the claims it was applied to and checked against.
from fastapi import APIRouter, Request

from app.indexes import Claims_Desk
from app.models import Ruling
from app.routers.claims import STALE_TIMEOUT

router = APIRouter()


# Applied counts the claims each ruling put on the fast track, and checked the claims it was checked against, from facets over the desk index.
@router.get("/api/rulings")
def list_rulings(request: Request):
    with request.app.state.store.open_session() as session:
        found = list(session.query(object_type=Ruling).order_by_descending("At").wait_for_non_stale_results(STALE_TIMEOUT))
        ids = [session.advanced.get_document_id(r) for r in found]

        facets = (
            session.query_index_type(Claims_Desk).wait_for_non_stale_results(STALE_TIMEOUT)
            .aggregate_by(lambda f: f.by_field("Ruling")).and_aggregate_by(lambda f: f.by_field("Checked")).execute()
        )
        count = lambda facet: {v.range_: v.count_ for v in facets[facet].values}
        applied, checked = count("Ruling"), count("Checked")

        # The embeddings task writes one document per ruling, some time after the ruling is saved.
        embedded = {r["Id"].lower() for r in session.advanced.raw_query("from '@embeddings/Rulings' select id() as Id", dict)}

        return [
            {
                "id": i, "condition": r.Condition, "severity": r.Severity, "claimId": r.ClaimId, "at": r.At,
                "applied": applied.get(i, 0), "checked": checked.get(i, 0), "embedded": f"embeddings/{i}".lower() in embedded,
            }
            for i, r in zip(ids, found)
        ]
