"""Token bucket per user for placing holds (stage 8): capacity 5, refill one
token every 2 seconds. Read, refill and take happen in one Lua script, so
simultaneous requests cannot all see the same free token."""

import math

from slot.api import TooManyRequests
from slot.cache import client

CAPACITY = 5
REFILL_MS = 2_000

_bucket = client.register_script("""
local cap, refill_ms = tonumber(ARGV[1]), tonumber(ARGV[2])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local s = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(s[1]) or cap
local ts = tonumber(s[2]) or now
tokens = math.min(cap, tokens + (now - ts) / refill_ms)
local allowed, wait = 0, 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  wait = math.ceil((1 - tokens) * refill_ms)
end
redis.call('HSET', KEYS[1], 'tokens', tostring(tokens), 'ts', now)
redis.call('PEXPIRE', KEYS[1], cap * refill_ms * 2)
return {allowed, wait}
""")


def take_hold_token(user_id: str):
    """Takes a token for the user, or raises 429 with the seconds to wait."""
    allowed, wait_ms = _bucket(keys=[f"ratelimit:holds:{user_id}"], args=[CAPACITY, REFILL_MS])
    if allowed != 1:
        raise TooManyRequests(max(1, math.ceil(int(wait_ms) / 1000)))
