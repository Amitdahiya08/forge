package dev.slot;

import java.sql.Timestamp;
import java.time.Instant;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import dev.slot.Api.BookingView;
import dev.slot.Api.HoldStatusView;
import dev.slot.Api.HoldView;

/**
 * Reference design: pessimistic locking. Every operation that changes how many
 * seats are taken first locks the slot row (SELECT ... FOR UPDATE), so checks
 * and writes for one slot happen one transaction at a time. Lock order is
 * always slot, then hold, then payment.
 */
@Service
public class BookingService {

	private final JdbcClient jdbc;

	private final AvailabilityCache cache;

	private final long holdTtlSeconds;

	BookingService(JdbcClient jdbc, AvailabilityCache cache, @Value("${slot.hold-ttl-seconds}") long holdTtlSeconds) {
		this.jdbc = jdbc;
		this.cache = cache;
		this.holdTtlSeconds = holdTtlSeconds;
	}

	@Transactional(isolation = org.springframework.transaction.annotation.Isolation.SERIALIZABLE)
	public BookingView book(long slotId, String userId) {
		requireFreeSeat(slotId, Instant.now());
		long id = jdbc.sql("insert into bookings (slot_id, user_id) values (:slotId, :userId) returning id")
			.param("slotId", slotId)
			.param("userId", userId)
			.query(Long.class)
			.single();
		cache.evictAfterCommit(slotId);
		return new BookingView(id, slotId, userId);
	}

	@Transactional(isolation = org.springframework.transaction.annotation.Isolation.SERIALIZABLE)
	public HoldView hold(long slotId, String userId) {
		Instant now = Instant.now();
		requireFreeSeat(slotId, now);
		Instant expiresAt = now.plusSeconds(holdTtlSeconds);
		long id = jdbc.sql("insert into holds (slot_id, user_id, expires_at) values (:slotId, :userId, :expiresAt) returning id")
			.param("slotId", slotId)
			.param("userId", userId)
			.param("expiresAt", Timestamp.from(expiresAt))
			.query(Long.class)
			.single();
		cache.evictAfterCommit(slotId);
		return new HoldView(id, slotId, userId, expiresAt.toString());
	}

	@Transactional
	public BookingView confirm(long holdId) {
		long slotId = slotOfHold(holdId);
		// Locking the slot makes the expiry check and a competing booking for the freed seat serialise.
		lockSlot(slotId);
		HoldRow hold = lockHold(holdId);
		if (hold.confirmed()) {
			throw ApiException.conflict("Hold " + holdId + " is already confirmed.");
		}
		if (hasPendingPayment(holdId)) {
			throw ApiException.conflict("Hold " + holdId + " is being paid for.");
		}
		Instant now = Instant.now();
		if (!hold.expiresAt().isAfter(now)) {
			throw ApiException.gone("Hold " + holdId + " expired at " + hold.expiresAt() + ".");
		}
		return confirmLocked(holdId, slotId, hold.userId(), now);
	}

	/** Turns a locked, unconfirmed hold into a booking. Caller holds the slot and hold locks. */
	BookingView confirmLocked(long holdId, long slotId, String userId, Instant now) {
		jdbc.sql("update holds set confirmed_at = :now where id = :id").param("now", Timestamp.from(now)).param("id", holdId).update();
		long id = jdbc.sql("insert into bookings (slot_id, user_id, hold_id) values (:slotId, :userId, :holdId) returning id")
			.param("slotId", slotId)
			.param("userId", userId)
			.param("holdId", holdId)
			.query(Long.class)
			.single();
		cache.evictAfterCommit(slotId);
		return new BookingView(id, slotId, userId);
	}

	public HoldStatusView holdStatus(long holdId) {
		return jdbc.sql("""
				select h.id, h.slot_id, h.user_id, h.expires_at, h.confirmed_at is not null as confirmed,
				       exists (select 1 from payments p where p.hold_id = h.id and p.status = 'PENDING') as paying,
				       h.expires_at <= :now as expired,
				       (select b.id from bookings b where b.hold_id = h.id) as booking_id
				from holds h where h.id = :id""")
			.param("id", holdId)
			.param("now", Timestamp.from(Instant.now()))
			.query((rs, n) -> {
				String status = rs.getBoolean("confirmed") ? "CONFIRMED"
						: rs.getBoolean("paying") ? "PAYING" : rs.getBoolean("expired") ? "EXPIRED" : "HELD";
				return new HoldStatusView(rs.getLong("id"), rs.getLong("slot_id"), rs.getString("user_id"),
						rs.getTimestamp("expires_at").toInstant().toString(), status, (Long) rs.getObject("booking_id"));
			})
			.optional()
			.orElseThrow(() -> ApiException.notFound("No hold " + holdId + "."));
	}

	long slotOfHold(long holdId) {
		return jdbc.sql("select slot_id from holds where id = :id").param("id", holdId).query(Long.class).optional()
			.orElseThrow(() -> ApiException.notFound("No hold " + holdId + "."));
	}

	HoldRow lockHold(long holdId) {
		return jdbc.sql("select user_id, expires_at, confirmed_at is not null as confirmed from holds where id = :id for update")
			.param("id", holdId)
			.query((rs, n) -> new HoldRow(rs.getString("user_id"), rs.getTimestamp("expires_at").toInstant(), rs.getBoolean("confirmed")))
			.single();
	}

	boolean hasPendingPayment(long holdId) {
		return jdbc.sql("select count(*) from payments where hold_id = :id and status = 'PENDING'").param("id", holdId).query(Integer.class)
			.single() > 0;
	}

	record HoldRow(String userId, Instant expiresAt, boolean confirmed) {
	}

	/** Locks the slot row for the rest of the transaction and checks a seat is free. */
	private void requireFreeSeat(long slotId, Instant now) {
		int capacity = readCapacity(slotId);
		int taken = jdbc.sql("select " + Slots.SEATS_TAKEN.replace("s.id", ":slotId"))
			.param("slotId", slotId)
			.param("now", Timestamp.from(now))
			.query(Integer.class)
			.single();
		if (taken >= capacity) {
			throw ApiException.conflict("Slot " + slotId + " is full.");
		}
	}

	private int readCapacity(long slotId) {
		return jdbc.sql("select capacity from slots where id = :id")
			.param("id", slotId)
			.query(Integer.class)
			.optional()
			.orElseThrow(() -> ApiException.notFound("No slot " + slotId + "."));
	}

	int lockSlot(long slotId) {
		return jdbc.sql("select capacity from slots where id = :id for update")
			.param("id", slotId)
			.query(Integer.class)
			.optional()
			.orElseThrow(() -> ApiException.notFound("No slot " + slotId + "."));
	}

}
