"""Tables. run.sh applies the migrations in slot/migrations/ on every start;
after changing a model, run `uv run python manage.py makemigrations`."""

from django.db import models
from django.db.models import Exists, F, IntegerField, OuterRef, Q, Subquery


class SubqueryCount(Subquery):
    """`(SELECT count(*) FROM (<queryset>))` as a column of the outer query."""

    template = "(SELECT count(*) FROM (%(subquery)s) _count)"
    output_field = IntegerField()


class SlotQuerySet(models.QuerySet):
    def with_remaining(self, now):
        """Adds `remaining`: capacity minus confirmed bookings minus live holds."""
        return self.annotate(
            remaining=F("capacity")
            - SubqueryCount(Booking.objects.filter(slot=OuterRef("pk")).values("pk"))
            - SubqueryCount(Hold.objects.taking_a_seat(now).filter(slot=OuterRef("pk")).values("pk"))
        )

    def with_next_expiry(self, now):
        """Adds `next_expiry`: when the next live hold lapses (a cached answer is valid until then)."""
        live = Hold.objects.filter(slot=OuterRef("pk"), confirmed_at__isnull=True, expires_at__gt=now)
        return self.annotate(next_expiry=Subquery(live.order_by("expires_at").values("expires_at")[:1]))


class Slot(models.Model):
    experience_name = models.TextField()
    starts_at = models.DateTimeField()
    capacity = models.IntegerField()

    objects = SlotQuerySet.as_manager()

    class Meta:
        indexes = [models.Index(fields=["experience_name", "starts_at"], name="slots_by_experience")]
        constraints = [
            models.CheckConstraint(condition=Q(capacity__gt=0), name="capacity_positive"),
            models.CheckConstraint(condition=~Q(experience_name=""), name="experience_name_present"),
        ]


class HoldQuerySet(models.QuerySet):
    def taking_a_seat(self, now):
        """Unconfirmed holds that are unexpired, or being paid for (a PAYING hold keeps its seat)."""
        paying = Payment.objects.filter(hold=OuterRef("pk"), status=Payment.Status.PENDING)
        return self.filter(confirmed_at__isnull=True).filter(Q(expires_at__gt=now) | Exists(paying))


class Hold(models.Model):
    slot = models.ForeignKey(Slot, on_delete=models.PROTECT, related_name="holds")
    user_id = models.TextField()
    expires_at = models.DateTimeField()
    confirmed_at = models.DateTimeField(null=True)

    objects = HoldQuerySet.as_manager()

    class Meta:
        indexes = [
            models.Index(fields=["slot", "expires_at"], condition=Q(confirmed_at__isnull=True), name="open_holds_by_slot"),
        ]


class Booking(models.Model):
    slot = models.ForeignKey(Slot, on_delete=models.PROTECT, related_name="bookings")
    user_id = models.TextField()
    # Set when the booking came from a hold; unique, so a hold becomes at most one booking.
    hold = models.OneToOneField(Hold, on_delete=models.PROTECT, null=True, related_name="booking")
    created_at = models.DateTimeField(auto_now_add=True)


class IdempotencyKey(models.Model):
    """Stage 5: one row per Idempotency-Key, written in the same transaction as the booking."""

    key = models.TextField(primary_key=True)
    slot_id = models.BigIntegerField()
    user_id = models.TextField()
    booking = models.ForeignKey(Booking, on_delete=models.PROTECT, null=True)
    created_at = models.DateTimeField(auto_now_add=True)


class Payment(models.Model):
    """Stage 6: a payment moves PENDING -> SUCCEEDED | FAILED, exactly once."""

    class Status(models.TextChoices):
        PENDING = "PENDING"
        SUCCEEDED = "SUCCEEDED"
        FAILED = "FAILED"

    hold = models.ForeignKey(Hold, on_delete=models.PROTECT, related_name="payments")
    amount_cents = models.IntegerField()
    status = models.TextField(choices=Status.choices)
    charge_id = models.TextField(null=True)
    booking = models.ForeignKey(Booking, on_delete=models.PROTECT, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(amount_cents__gt=0), name="amount_positive"),
            models.CheckConstraint(condition=Q(status__in=["PENDING", "SUCCEEDED", "FAILED"]), name="payment_status_valid"),
            # At most one payment per hold can be in progress or succeeded.
            models.UniqueConstraint(fields=["hold"], condition=Q(status__in=["PENDING", "SUCCEEDED"]), name="one_live_payment_per_hold"),
        ]
        indexes = [models.Index(fields=["created_at"], condition=Q(status="PENDING"), name="pending_payments")]


