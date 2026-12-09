"""Slots, bookings and holds.

Reference design: pessimistic locking. Every operation that changes how many
seats are taken first locks the slot row (SELECT ... FOR UPDATE), then counts,
so checks and writes for one slot happen one transaction at a time. Under
READ COMMITTED each statement sees what committed before it started, so the
count runs as its own statement after the lock is granted. Lock order is
always slot, then hold, then payment.
"""

from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef, Subquery
from django.utils import timezone

from slot.api import Conflict, Gone, NotFound, Unprocessable, iso
from slot.cache import evict_after_commit, get_slot
from slot.models import Booking, Hold, IdempotencyKey, Payment, Slot


def slot_view(slot: Slot) -> dict:
    return {
        "id": slot.pk,
        "experienceName": slot.experience_name,
        "startsAt": iso(slot.starts_at),
        "capacity": slot.capacity,
        "remaining": slot.remaining,
    }


def booking_view(b: Booking) -> dict:
    return {"id": b.pk, "slotId": b.slot_id, "userId": b.user_id}


# ---- slots ----


def create_slot(name, starts_at, capacity) -> dict:
    slot = Slot.objects.create(experience_name=name, starts_at=starts_at, capacity=capacity)
    slot.remaining = capacity
    return slot_view(slot)


def find_slot(slot_id: int) -> dict:
    """Cached read (stage 7): Redis first, one loader per key on a miss."""

    def load():
        now = timezone.now()
        slot = Slot.objects.with_remaining(now).with_next_expiry(now).filter(pk=slot_id).first()
        return (slot_view(slot), slot.next_expiry) if slot else None

    view = get_slot(slot_id, load)
    if view is None:
        raise NotFound(f"No slot {slot_id}.")
    return view


def slots_for_experience(name: str) -> list[dict]:
    slots = Slot.objects.with_remaining(timezone.now()).filter(experience_name=name).order_by("starts_at", "pk")
    return [slot_view(s) for s in slots]


def bookings_for_slot(slot_id: int) -> list[dict]:
    if not Slot.objects.filter(pk=slot_id).exists():
        raise NotFound(f"No slot {slot_id}.")
    return [booking_view(b) for b in Booking.objects.filter(slot_id=slot_id).order_by("pk")]


# ---- locking helpers (call inside transaction.atomic) ----


def lock_slot(slot_id: int) -> Slot:
    slot = Slot.objects.select_for_update().filter(pk=slot_id).first()
    if slot is None:
        raise NotFound(f"No slot {slot_id}.")
    return slot


def require_free_seat(slot_id: int, now):
    """Locks the slot for the rest of the transaction, then checks a seat is free."""
    lock_slot(slot_id)
    remaining = Slot.objects.with_remaining(now).filter(pk=slot_id).values_list("remaining", flat=True).get()
    if remaining <= 0:
        raise Conflict(f"Slot {slot_id} is full.")


def slot_of_hold(hold_id: int) -> int:
    slot_id = Hold.objects.filter(pk=hold_id).values_list("slot_id", flat=True).first()
    if slot_id is None:
        raise NotFound(f"No hold {hold_id}.")
    return slot_id


def lock_hold(hold_id: int) -> Hold:
    return Hold.objects.select_for_update().get(pk=hold_id)


def has_pending_payment(hold_id: int) -> bool:
    return Payment.objects.filter(hold_id=hold_id, status=Payment.Status.PENDING).exists()


# ---- bookings and holds ----


@transaction.atomic
def book(slot_id: int, user_id: str) -> dict:
    require_free_seat(slot_id, timezone.now())
    booking = Booking.objects.create(slot_id=slot_id, user_id=user_id)
    evict_after_commit(slot_id)
    return booking_view(booking)


@transaction.atomic
def book_idempotently(key: str, slot_id: int, user_id: str) -> dict:
    """Stage 5. The key is claimed by inserting it in the same transaction as the
    booking: a second request with the same key blocks on the primary key until
    the first commits (then replays its booking) or rolls back (then proceeds)."""
    try:
        with transaction.atomic():  # a savepoint, so the outer transaction survives the IntegrityError
            claim = IdempotencyKey.objects.create(key=key, slot_id=slot_id, user_id=user_id)
    except IntegrityError:
        return _replay(key, slot_id, user_id)
    booking = book(slot_id, user_id)
    claim.booking_id = booking["id"]
    claim.save(update_fields=["booking"])
    return booking


def _replay(key: str, slot_id: int, user_id: str) -> dict:
    claim = IdempotencyKey.objects.select_related("booking").get(pk=key)
    if claim.slot_id != slot_id or claim.user_id != user_id:
        raise Unprocessable("This Idempotency-Key was used for a different request.")
    if claim.booking is None:
        raise Conflict("A request with this Idempotency-Key is in progress; retry.")
    return booking_view(claim.booking)


@transaction.atomic
def place_hold(slot_id: int, user_id: str) -> dict:
    now = timezone.now()
    require_free_seat(slot_id, now)
    hold = Hold.objects.create(slot_id=slot_id, user_id=user_id, expires_at=now + timedelta(seconds=settings.HOLD_TTL_SECONDS))
    evict_after_commit(slot_id)
    return {"id": hold.pk, "slotId": slot_id, "userId": user_id, "expiresAt": iso(hold.expires_at)}


@transaction.atomic
def confirm(hold_id: int) -> dict:
    slot_id = slot_of_hold(hold_id)
    # Locking the slot makes the expiry check and a competing booking for the freed seat serialise.
    lock_slot(slot_id)
    hold = lock_hold(hold_id)
    if hold.confirmed_at is not None:
        raise Conflict(f"Hold {hold_id} is already confirmed.")
    if has_pending_payment(hold_id):
        raise Conflict(f"Hold {hold_id} is being paid for.")
    now = timezone.now()
    if hold.expires_at <= now:
        raise Gone(f"Hold {hold_id} expired at {iso(hold.expires_at)}.")
    return booking_view(confirm_locked(hold, now))


def confirm_locked(hold: Hold, now) -> Booking:
    """Turns a locked, unconfirmed hold into a booking. The caller holds the slot and hold locks."""
    hold.confirmed_at = now
    hold.save(update_fields=["confirmed_at"])
    booking = Booking.objects.create(slot_id=hold.slot_id, user_id=hold.user_id, hold=hold)
    evict_after_commit(hold.slot_id)
    return booking


def hold_status(hold_id: int) -> dict:
    now = timezone.now()
    hold = (
        Hold.objects.filter(pk=hold_id)
        .annotate(
            paying=Exists(Payment.objects.filter(hold=OuterRef("pk"), status=Payment.Status.PENDING)),
            booking_pk=Subquery(Booking.objects.filter(hold=OuterRef("pk")).values("pk")[:1]),
        )
        .first()
    )
    if hold is None:
        raise NotFound(f"No hold {hold_id}.")
    if hold.confirmed_at is not None:
        status = "CONFIRMED"
    elif hold.paying:
        status = "PAYING"
    elif hold.expires_at <= now:
        status = "EXPIRED"
    else:
        status = "HELD"
    return {
        "id": hold.pk,
        "slotId": hold.slot_id,
        "userId": hold.user_id,
        "expiresAt": iso(hold.expires_at),
        "status": status,
        "bookingId": hold.booking_pk,
    }
