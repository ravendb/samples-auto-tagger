# Reads request bodies strictly: a malformed body or one with unexpected keys is refused, so a handler only sees well-formed input.
import json

from fastapi import HTTPException, Request
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import ClientDisconnect


def invalid():
    return HTTPException(400, "invalid request body")


def reject(constant):
    raise ValueError(constant)


# Dependency: the body as one JSON object that holds only the given keys, whatever its content type. An empty body is {}.
def read_object(*keys):
    async def read(request: Request) -> dict:
        try:
            body = json.loads((await request.body()).decode("utf-8") or "{}", parse_constant=reject)
        except (ValueError, RecursionError):
            raise invalid()
        if not isinstance(body, dict) or body.keys() - set(keys):
            raise invalid()
        return body

    return read


# A multipart body. Anything that is not a readable multipart body with at least one part is invalid.
async def read_form(request: Request):
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data"):
        raise invalid()
    try:
        form = await request.form()
    except (StarletteHTTPException, ClientDisconnect):
        raise invalid()
    if not form:
        raise invalid()
    return form

