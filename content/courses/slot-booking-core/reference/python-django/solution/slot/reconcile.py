"""Compares our payments with the provider's charges and repairs what crashes
leave behind (stage 10). Every repair goes through the same conditional
transitions as live traffic, so passes are idempotent and safe to run
alongside webhooks, and alongside passes in other worker processes."""

import logging
import re
import threading
import time
from collections import defaultdict
from datetime import timedelta

from django.db import connection
from django.utils import timezone

from slot import provider
from slot.models import Payment
from slot.payments import record

log = logging.getLogger(__name__)

STUCK_AFTER = timedelta(seconds=5)
EVERY_S = 15
_one_pass_at_a_time = threading.Lock()
_ours = re.compile(r"\d{1,18}")  # our references are payment ids


def run_pass() -> dict:
    with _one_pass_at_a_time:
        fixed = 0
        charges = provider.charges()
        by_ref = defaultdict(list)
        for c in charges:
            by_ref[c["reference"]].append(c)

        def live(c):
            return c["status"] == "succeeded" and not c.get("refunded")

        # 1. Our payments stuck in PENDING for more than 5 seconds.
        stuck = list(
            Payment.objects.filter(status=Payment.Status.PENDING, created_at__lt=timezone.now() - STUCK_AFTER).values_list("pk", flat=True)
        )
        for pid in stuck:
            won = next((c for c in by_ref[str(pid)] if live(c)), None)
            record(pid, won is not None, won["id"] if won else None)
            fixed += 1

        # 2. Succeeded charges that are not, or cannot become, one booking.
        succeeded = [c for c in charges if live(c)]
        ids = [int(c["reference"]) for c in succeeded if _ours.fullmatch(c["reference"])]
        rows = Payment.objects.filter(pk__in=ids).values_list("pk", "status", "charge_id")
        known = {pk: (status, charge_id) for pk, status, charge_id in rows}
        for c in succeeded:
            pid = int(c["reference"]) if _ours.fullmatch(c["reference"]) else None
            status, charge_id = known.get(pid, (None, None))
            if status is None:
                provider.refund(c["id"])  # nobody owns this charge
                fixed += 1
            elif status == Payment.Status.PENDING and pid not in stuck:
                record(pid, True, c["id"])
                fixed += 1
            elif status == Payment.Status.FAILED or (status == Payment.Status.SUCCEEDED and charge_id and charge_id != c["id"]):
                provider.refund(c["id"])
                fixed += 1
        if fixed:
            log.info("reconcile pass repaired %d item(s)", fixed)
        return {"checkedCharges": len(charges), "stuckPayments": len(stuck), "fixed": fixed}


def _loop():
    while True:
        time.sleep(EVERY_S)
        try:
            run_pass()
        except Exception as e:
            log.warning("reconcile pass failed: %r", e)
        finally:
            connection.close()


def start_in_background():
    """A pass every 15 s in this process (started by wsgi.py, so not by manage.py commands)."""
    threading.Thread(target=_loop, name="reconciler", daemon=True).start()
