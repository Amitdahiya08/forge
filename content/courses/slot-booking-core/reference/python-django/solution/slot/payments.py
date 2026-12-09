"""The payment state machine (stage 6).

A payment moves PENDING -> SUCCEEDED or FAILED exactly once, through a
conditional UPDATE ... WHERE status = 'PENDING', so the charge flow, the
webhook and the reconciler can all report the same outcome safely. The payment
row is committed before the provider is called, so a crash can never leave a
charge without a payment to match it (stage 10 relies on this).
"""

import enum
import logging
import time
from concurrent.futures import ThreadPoolExecutor

from django.db import IntegrityError, connection, transaction
from django.utils import timezone

from slot import provider
from slot.api import Conflict, Gone, NotFound
from slot.booking import confirm_locked, has_pending_payment, lock_hold, lock_slot, slot_of_hold
from slot.cache import evict_after_commit
from slot.models import Payment
from slot.provider import Outcome

log = logging.getLogger(__name__)

# Charges run in the background; the client polls GET /payments/{id}.
_workers = ThreadPoolExecutor(max_workers=32, thread_name_prefix="payment")


class Applied(enum.Enum):
    DONE = 1
    ALREADY_DONE = 2
    REFUND_NEEDED = 3  # a success that cannot become a booking


def payment_view(p: Payment) -> dict:
    return {"id": p.pk, "holdId": p.hold_id, "status": p.status, "bookingId": p.booking_id}


def find(payment_id: int) -> dict:
    p = Payment.objects.filter(pk=payment_id).first()
    if p is None:
        raise NotFound(f"No payment {payment_id}.")
    return payment_view(p)


def start(hold_id: int, amount_cents: int) -> dict:
    payment = _open(hold_id, amount_cents)  # committed before the provider hears of it
    _workers.submit(_drive, payment.pk, amount_cents)
    return payment_view(payment)


@transaction.atomic
def _open(hold_id: int, amount_cents: int) -> Payment:
    slot_id = slot_of_hold(hold_id)
    lock_slot(slot_id)
    hold = lock_hold(hold_id)
    if hold.confirmed_at is not None or has_pending_payment(hold_id):
        raise Conflict(f"Hold {hold_id} is already confirmed or being paid for.")
    if hold.expires_at <= timezone.now():
        raise Gone(f"Hold {hold_id} has expired.")
    try:
        with transaction.atomic():
            payment = Payment.objects.create(hold=hold, amount_cents=amount_cents, status=Payment.Status.PENDING)
    except IntegrityError:  # one_live_payment_per_hold: the locks make this unreachable, the index makes it certain
        raise Conflict(f"Hold {hold_id} is already being paid for.") from None
    evict_after_commit(slot_id)
    return payment


@transaction.atomic
def complete(payment_id: int, succeeded: bool, charge_id: str | None) -> Applied:
    """Records a final outcome. Idempotent; a success after FAILED asks the caller to refund."""
    hold_id = Payment.objects.filter(pk=payment_id).values_list("hold_id", flat=True).first()
    if hold_id is None:
        return Applied.REFUND_NEEDED if succeeded else Applied.ALREADY_DONE
    slot_id = slot_of_hold(hold_id)
    lock_slot(slot_id)
    hold = lock_hold(hold_id)
    new_status = Payment.Status.SUCCEEDED if succeeded else Payment.Status.FAILED
    moved = Payment.objects.filter(pk=payment_id, status=Payment.Status.PENDING).update(status=new_status, charge_id=charge_id)
    if not moved:
        current = Payment.objects.get(pk=payment_id)
        other_charge = current.status == Payment.Status.SUCCEEDED and charge_id is not None and charge_id != current.charge_id
        if succeeded and (current.status == Payment.Status.FAILED or other_charge):
            return Applied.REFUND_NEEDED
        return Applied.ALREADY_DONE
    if succeeded:
        booking = confirm_locked(hold, timezone.now())
        Payment.objects.filter(pk=payment_id).update(booking=booking)
    evict_after_commit(slot_id)
    return Applied.DONE


def record(payment_id: int, succeeded: bool, charge_id: str | None):
    """Shared by the charge flow, the webhook and the reconciler."""
    if complete(payment_id, succeeded, charge_id) is Applied.REFUND_NEEDED and charge_id:
        log.info("refunding charge %s for payment %s: it cannot become a booking", charge_id, payment_id)
        provider.refund(charge_id)


def _drive(payment_id: int, amount_cents: int):
    """Charges until the provider gives a definite answer, then records it."""
    try:
        for attempt in range(1, 6):
            a = provider.charge(payment_id, amount_cents)
            if a.outcome in (Outcome.SUCCEEDED, Outcome.DECLINED):
                record(payment_id, a.outcome is Outcome.SUCCEEDED, a.charge_id)
                return
            time.sleep(0.2 * attempt)  # NOT_CHARGED, IN_PROGRESS or UNKNOWN: retry with the same key
        # Still no answer: ask the provider what happened to this reference.
        won = next((c for c in provider.charges(str(payment_id)) if c["status"] == "succeeded"), None)
        record(payment_id, won is not None, won["id"] if won else None)
    except Exception as e:  # left PENDING; the reconciler resolves it
        log.warning("payment %s left pending: %r", payment_id, e)
    finally:
        connection.close()  # give this thread's connection back to the pool
