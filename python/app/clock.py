from datetime import datetime, timezone


# ISO 8601 UTC with three fraction digits, the same form the scripts write with toISOString.
def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
