package dev.slot;

import java.util.List;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;

/**
 * Token bucket per user for placing holds (stage 8): capacity 5, refill one
 * token every 2 seconds. The read-refill-take step is one Lua script, so
 * simultaneous requests cannot all see a free token.
 */
@Component
public class HoldRateLimiter {

	private static final RedisScript<List> BUCKET = RedisScript.of("""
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
			""", List.class);

	private final StringRedisTemplate redis;

	HoldRateLimiter(StringRedisTemplate redis) {
		this.redis = redis;
	}

	/** Takes a token for the user, or throws 429 with the seconds to wait. */
	void take(String userId) {
		List<?> r = redis.execute(BUCKET, List.of("ratelimit:holds:" + userId), "5", "2000");
		if (((Number) r.get(0)).longValue() == 1) {
			return;
		}
		long waitMs = ((Number) r.get(1)).longValue();
		throw new RateLimited(Math.max(1, (waitMs + 999) / 1000));
	}

	static class RateLimited extends RuntimeException {

		final long retryAfterSeconds;

		RateLimited(long retryAfterSeconds) {
			super("Too many holds; retry in " + retryAfterSeconds + " s.");
			this.retryAfterSeconds = retryAfterSeconds;
		}

	}

}
