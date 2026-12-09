package dev.slot;

import java.time.Duration;

import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/** Broken on purpose: read, decide, write in three separate Redis calls. */
@Component
public class HoldRateLimiter {

	private final StringRedisTemplate redis;

	HoldRateLimiter(StringRedisTemplate redis) {
		this.redis = redis;
	}

	void take(String userId) {
		String key = "ratelimit:holds:" + userId;
		String v = redis.opsForValue().get(key);
		int used = v == null ? 0 : Integer.parseInt(v);
		if (used >= 5) {
			throw new RateLimited(10);
		}
		redis.opsForValue().set(key, String.valueOf(used + 1), Duration.ofSeconds(10));
	}

	static class RateLimited extends RuntimeException {

		final long retryAfterSeconds;

		RateLimited(long retryAfterSeconds) {
			super("Too many holds; retry in " + retryAfterSeconds + " s.");
			this.retryAfterSeconds = retryAfterSeconds;
		}

	}

}
