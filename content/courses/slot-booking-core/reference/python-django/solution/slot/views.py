"""HTTP endpoints. Views parse and validate; the modules they call do the work."""

import logging
import re

from django.http import HttpResponse, JsonResponse

from slot import booking, payments, reconcile
from slot.api import BadRequest, instant, json_body, positive_int, required_text
from slot.provider import ProviderError
from slot.ratelimit import take_hold_token

log = logging.getLogger(__name__)


def methods(**handlers):
    """One URL, one handler per HTTP method; anything else is 405."""

    def view(request, **kwargs):
        handler = handlers.get(request.method)
        if handler is None:
            return JsonResponse({"error": "Method not allowed."}, status=405, headers={"Allow": ", ".join(handlers)})
        return handler(request, **kwargs)

    return view


def healthz(request):
    """Forge waits for GET /healthz to return 200 before it runs any test."""
    return HttpResponse("ok", content_type="text/plain")


# ---- slots ----


def create_slot(request):
    body = json_body(request)
    name = required_text(body, "experienceName")
    capacity = positive_int(body, "capacity")
    starts_at = instant(body, "startsAt")
    return JsonResponse(booking.create_slot(name, starts_at, capacity), status=201)


def list_slots(request):
    name = request.GET.get("experienceName")
    if name is None:
        raise BadRequest("experienceName is required.")
    return JsonResponse(booking.slots_for_experience(name), safe=False)


def get_slot(request, slot_id):
    return JsonResponse(booking.find_slot(slot_id))


# ---- bookings and holds ----


def book(request, slot_id):
    user_id = required_text(json_body(request), "userId")
    key = request.headers.get("Idempotency-Key")
    if key is None:
        return JsonResponse(booking.book(slot_id, user_id), status=201)
    if not 1 <= len(key) <= 255:
        raise BadRequest("Idempotency-Key must be 1 to 255 characters.")
    return JsonResponse(booking.book_idempotently(key, slot_id, user_id), status=201)


def list_bookings(request, slot_id):
    return JsonResponse(booking.bookings_for_slot(slot_id), safe=False)


def place_hold(request, slot_id):
    user_id = required_text(json_body(request), "userId")
    take_hold_token(user_id)
    return JsonResponse(booking.place_hold(slot_id, user_id), status=201)


def get_hold(request, hold_id):
    return JsonResponse(booking.hold_status(hold_id))


def confirm_hold(request, hold_id):
    return JsonResponse(booking.confirm(hold_id), status=201)


# ---- payments ----


def pay_for_hold(request, hold_id):
    amount = positive_int(json_body(request), "amountCents")
    return JsonResponse(payments.start(hold_id, amount), status=202)


def get_payment(request, payment_id):
    return JsonResponse(payments.find(payment_id))


def payment_webhook(request):
    """Always 2xx for duplicates and unknown references: the reconciler covers gaps."""
    event = json_body(request)
    ref = str(event.get("reference", ""))
    if re.fullmatch(r"\d{1,18}", ref):
        charge_id = event.get("chargeId")
        payments.record(int(ref), event.get("status") == "succeeded", str(charge_id) if charge_id is not None else None)
    return HttpResponse(status=204)


def run_reconcile(request):
    try:
        return JsonResponse(reconcile.run_pass())
    except ProviderError as e:
        log.warning("reconcile pass failed: %s", e)
        return JsonResponse({"error": "The payment provider is unavailable; retry shortly."}, status=503)


slots = methods(GET=list_slots, POST=create_slot)
slot = methods(GET=get_slot)
slot_bookings = methods(GET=list_bookings, POST=book)
slot_holds = methods(POST=place_hold)
hold = methods(GET=get_hold)
hold_confirm = methods(POST=confirm_hold)
hold_payments = methods(POST=pay_for_hold)
payment = methods(GET=get_payment)
webhooks = methods(POST=payment_webhook)
admin_reconcile = methods(POST=run_reconcile)
