package dev.slot;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Supplier;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import dev.slot.Api.SlotView;

/**
 * Cache-aside for GET /slots/{id} in Redis (stage 7). On a miss, one request
 * takes a short lock (SET NX PX) and rebuilds the entry; the rest wait for it
 * instead of all querying Postgres. Writes delete the entry after they commit.
 * If Redis fails, reads fall back to the database.
 */
@Component
public class AvailabilityCache {

	private static final Logger log = LoggerFactory.getLogger(AvailabilityCache.class);

	private static final Duration MAX_TTL = Duration.ofSeconds(5);

	private static final Duration LOCK_TTL = Duration.ofSeconds(2);

	private static final String SEP = "\u0001";

	public record Loaded(SlotView slot, Instant nextExpiry) {
	}

	private final StringRedisTemplate redis;

	AvailabilityCache(StringRedisTemplate redis) {
		this.redis = redis;
	}

	Optional<SlotView> get(long id, Supplier<Optional<Loaded>> loader) {
		String key = "avail:" + id;
		try {
			SlotView hit = decode(redis.opsForValue().get(key));
			if (hit != null) {
				return Optional.of(hit);
			}
			String token = UUID.randomUUID().toString();
			long deadline = System.nanoTime() + LOCK_TTL.toNanos();
			while (System.nanoTime() < deadline) {
				if (Boolean.TRUE.equals(redis.opsForValue().setIfAbsent("lock:" + key, token, LOCK_TTL))) {
					try {
						Optional<Loaded> loaded = loader.get();
						loaded.ifPresent(l -> store(key, l));
						return loaded.map(Loaded::slot);
					}
					finally {
						redis.execute(UNLOCK, java.util.List.of("lock:" + key), token);
					}
				}
				Thread.sleep(15);
				hit = decode(redis.opsForValue().get(key));
				if (hit != null) {
					return Optional.of(hit);
				}
			}
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
		catch (RuntimeException e) {
			log.warn("Redis unavailable for {}, reading from the database: {}", key, e.getMessage());
		}
		return loader.get().map(Loaded::slot);
	}

	/** Deletes the slot's entry once the current transaction commits (or now, outside one). */
	void evictAfterCommit(long slotId) {
		if (TransactionSynchronizationManager.isSynchronizationActive()) {
			TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
				@Override
				public void afterCommit() {
					evict(slotId);
				}
			});
		}
		else {
			evict(slotId);
		}
	}

	void evict(long slotId) {
		try {
			redis.delete("avail:" + slotId);
		}
		catch (RuntimeException e) {
			log.warn("Could not evict avail:{}: {}", slotId, e.getMessage());
		}
	}

	private void store(String key, Loaded l) {
		Duration ttl = MAX_TTL;
		if (l.nextExpiry() != null) {
			Duration untilExpiry = Duration.between(Instant.now(), l.nextExpiry());
			if (untilExpiry.compareTo(ttl) < 0) {
				ttl = untilExpiry.isNegative() || untilExpiry.isZero() ? Duration.ofMillis(1) : untilExpiry;
			}
		}
		SlotView s = l.slot();
		redis.opsForValue().set(key, String.join(SEP, String.valueOf(s.id()), s.experienceName(), s.startsAt(), String.valueOf(s.capacity()),
				String.valueOf(s.remaining())), ttl);
	}

	private static SlotView decode(String v) {
		if (v == null) {
			return null;
		}
		String[] p = v.split(SEP, -1);
		return new SlotView(Long.parseLong(p[0]), p[1], p[2], Integer.parseInt(p[3]), Integer.parseInt(p[4]));
	}

	private static final org.springframework.data.redis.core.script.RedisScript<Long> UNLOCK = org.springframework.data.redis.core.script.RedisScript
		.of("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", Long.class);

}
