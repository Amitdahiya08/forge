"""HTTP client for the payment provider, with an explicit timeout on every call."""

import enum
import http.client
import json
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import quote

from django.conf import settings

TIMEOUT_S = 5  # connect, and each read; the provider may take up to 3 s

# No proxy: the provider is local, and an HTTP_PROXY in the environment must not reroute it.
_http = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class Outcome(enum.Enum):
    SUCCEEDED = "succeeded"
    DECLINED = "declined"
    NOT_CHARGED = "not charged"  # the provider answered 5xx: documented as "no charge was made"
    IN_PROGRESS = "in progress"  # 409: a request with this Idempotency-Key is still running
    UNKNOWN = "unknown"  # no answer: the charge may or may not exist


@dataclass(frozen=True)
class Attempt:
    outcome: Outcome
    charge_id: str | None = None


class ProviderError(Exception):
    pass


def _call(method: str, path: str, body: dict | None = None, headers: dict | None = None):
    req = urllib.request.Request(
        settings.PAYMENT_PROVIDER_URL + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"content-type": "application/json", **(headers or {})},
    )
    with _http.open(req, timeout=TIMEOUT_S) as res:
        raw = res.read()
        return res.status, (json.loads(raw) if raw else None)


def charge(payment_id: int, amount_cents: int) -> Attempt:
    """One charge attempt. The Idempotency-Key is the payment's, so retries can only ever return the same charge."""
    try:
        _, body = _call(
            "POST",
            "/charges",
            {"amountCents": amount_cents, "reference": str(payment_id)},
            {"Idempotency-Key": f"payment-{payment_id}"},
        )
    except urllib.error.HTTPError as e:
        if e.code == 409:
            return Attempt(Outcome.IN_PROGRESS)
        return Attempt(Outcome.NOT_CHARGED if e.code >= 500 else Outcome.UNKNOWN)
    except (OSError, http.client.HTTPException, ValueError):
        # Timeout, connection dropped after the charge, or a garbled answer.
        return Attempt(Outcome.UNKNOWN)
    succeeded = body.get("status") == "succeeded"
    return Attempt(Outcome.SUCCEEDED if succeeded else Outcome.DECLINED, str(body.get("id")))


def charges(reference: str | None = None) -> list[dict]:
    """Charges for one reference, or every charge (for reconciliation)."""
    path = "/charges" if reference is None else f"/charges?reference={quote(reference)}"
    try:
        _, body = _call("GET", path)
    except (OSError, http.client.HTTPException, ValueError) as e:
        raise ProviderError(f"GET {path} failed: {e}") from e
    return body


def refund(charge_id: str):
    try:
        _call("POST", f"/charges/{quote(charge_id)}/refunds")
    except (OSError, http.client.HTTPException, ValueError) as e:
        raise ProviderError(f"refund of {charge_id} failed: {e}") from e
