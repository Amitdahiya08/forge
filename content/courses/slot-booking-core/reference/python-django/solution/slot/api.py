"""HTTP plumbing: errors with the status the contract gives them, JSON in and out."""

import json
import logging
from datetime import UTC, datetime

import redis
from django import db
from django.http import JsonResponse

log = logging.getLogger(__name__)


class ApiError(Exception):
    status = 400

    def __init__(self, message: str, headers: dict[str, str] | None = None):
        super().__init__(message)
        self.headers = headers or {}

    def response(self) -> JsonResponse:
        res = JsonResponse({"error": str(self)}, status=self.status)
        for name, value in self.headers.items():
            res[name] = value
        return res


class BadRequest(ApiError):
    status = 400


class NotFound(ApiError):
    status = 404


class Conflict(ApiError):
    status = 409


class Gone(ApiError):
    status = 410


class Unprocessable(ApiError):
    status = 422


class TooManyRequests(ApiError):
    status = 429

    def __init__(self, retry_after_seconds: int):
        super().__init__(f"Too many holds; retry in {retry_after_seconds} s.", {"Retry-After": str(retry_after_seconds)})


class ApiErrorMiddleware:
    """Turns exceptions into contract responses instead of Django's HTML 500."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_exception(self, request, exc):
        if isinstance(exc, ApiError):
            return exc.response()
        # The database or Redis is unreachable or too slow: say so quickly instead
        # of hanging (stage 9). PoolTimeout and a connection cut by the watchdog both
        # arrive as OperationalError; InterfaceError means the connection was already closed.
        if isinstance(exc, (db.OperationalError, db.InterfaceError, redis.ConnectionError, redis.TimeoutError)):
            reason = str(exc).strip().splitlines()[0] if str(exc).strip() else type(exc).__name__
            log.warning("%s %s: unavailable: %s", request.method, request.path, reason)
            res = JsonResponse({"error": "The database is unavailable; retry shortly."}, status=503)
            res["Retry-After"] = "2"
            return res
        return None


def json_body(request) -> dict:
    if not request.body:
        return {}
    try:
        body = json.loads(request.body)
    except ValueError:
        raise BadRequest("Request body is not valid JSON.") from None
    if not isinstance(body, dict):
        raise BadRequest("Request body must be a JSON object.")
    return body


def required_text(body: dict, field: str) -> str:
    value = body.get(field)
    if not isinstance(value, str) or not value.strip():
        raise BadRequest(f"{field} is required.")
    return value


def positive_int(body: dict, field: str) -> int:
    value = body.get(field)
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise BadRequest(f"{field} must be a whole number of at least 1.")
    return value


def instant(body: dict, field: str) -> datetime:
    """An ISO-8601 date-time with an offset; a time without one is ambiguous, so 400."""
    value = body.get(field)
    try:
        parsed = datetime.fromisoformat(value) if isinstance(value, str) else None
    except ValueError:
        parsed = None
    if parsed is None or parsed.tzinfo is None:
        raise BadRequest(f"{field} must be an ISO-8601 date-time with an offset, e.g. 2031-01-11T09:00:00Z.")
    return parsed


def iso(dt: datetime) -> str:
    """An aware datetime as an ISO-8601 instant in UTC, e.g. 2031-01-11T09:00:00Z."""
    return dt.astimezone(UTC).isoformat().replace("+00:00", "Z")


class IdConverter:
    """Path ids: 1 to 18 digits, so every one fits a bigint (anything else is a 404)."""

    regex = "[0-9]{1,18}"

    def to_python(self, value):
        return int(value)

    def to_url(self, value):
        return str(value)
