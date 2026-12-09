"""Cache-aside for GET /slots/{id} in Redis (stage 7).

On a miss, one request takes a short lock (SET NX PX) and rebuilds the entry;
the rest wait for it instead of all querying Postgres. Writes delete the entry
after they commit. An entry lives at most 5 s, and never past the moment the
next hold on the slot lapses, so expiry frees seats on time. If Redis fails,
reads fall back to the database.
"""

import json
import logging
import time
import uuid
from collections.abc import Callable
from datetime import datetime

import redis
from django.conf import settings
from django.db import transaction
from django.utils import timezone

log = logging.getLogger(__name__)

client = redis.Redis.from_url(settings.REDIS_URL, socket_timeout=0.5, socket_connect_timeout=0.5, decode_responses=True)

MAX_TTL_MS = 5_000
LOCK_TTL_MS = 2_000
_unlock = client.register_script("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end")

# What a loader returns: the slot as JSON-ready dict, and when the next live hold lapses (or None).
Loaded = tuple[dict, datetime | None]


def get_slot(slot_id: int, load: Callable[[], Loaded | None]) -> dict | None:
    key = f"avail:{slot_id}"
    lock = f"lock:{key}"
    try:
        if hit := client.get(key):
            return json.loads(hit)
        token = uuid.uuid4().hex
        give_up = time.monotonic() + LOCK_TTL_MS / 1000
        while time.monotonic() < give_up:
            if client.set(lock, token, nx=True, px=LOCK_TTL_MS):
                try:
                    loaded = load()
                    if loaded is not None:
                        _store(key, loaded)
                    return loaded[0] if loaded else None
                finally:
                    _unlock(keys=[lock], args=[token])
            time.sleep(0.015)
            if hit := client.get(key):
                return json.loads(hit)
    except redis.RedisError as e:
        log.warning("Redis unavailable for %s, reading from the database: %s", key, e)
    loaded = load()
    return loaded[0] if loaded else None


def _store(key: str, loaded: Loaded):
    slot, next_expiry = loaded
    ttl_ms = MAX_TTL_MS
    if next_expiry is not None:
        until_expiry_ms = int((next_expiry - timezone.now()).total_seconds() * 1000)
        ttl_ms = max(1, min(ttl_ms, until_expiry_ms))
    client.set(key, json.dumps(slot), px=ttl_ms)


def evict_after_commit(slot_id: int):
    """Deletes the slot's entry once the current transaction commits (or now, outside one)."""
    transaction.on_commit(lambda: evict(slot_id))


def evict(slot_id: int):
    try:
        client.delete(f"avail:{slot_id}")
    except redis.RedisError as e:
        log.warning("Could not evict avail:%s: %s", slot_id, e)
