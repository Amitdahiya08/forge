package dev.slot;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import dev.slot.Api.BookingView;

/**
 * Idempotency-Key handling for POST /slots/{id}/bookings (stage 5). The key is
 * claimed by inserting it in the same transaction as the booking: a second
 * request with the same key blocks on the unique index until the first commits
 * (then replays its booking) or rolls back (then proceeds itself).
 */
@Service
public class IdempotentBookings {

	private final JdbcClient jdbc;

	private final BookingService bookings;

	IdempotentBookings(JdbcClient jdbc, BookingService bookings) {
		this.jdbc = jdbc;
		this.bookings = bookings;
	}

	@Transactional
	public BookingView book(String key, long slotId, String userId) {
		int seen = jdbc.sql("select count(*) from idempotency_keys where key = :key").param("key", key).query(Integer.class).single();
		if (seen > 0) {
			KeyRow row = jdbc.sql("select slot_id, user_id, booking_id from idempotency_keys where key = :key")
				.param("key", key)
				.query((rs, n) -> new KeyRow(rs.getLong("slot_id"), rs.getString("user_id"), (Long) rs.getObject("booking_id")))
				.single();
			if (row.slotId() != slotId || !row.userId().equals(userId)) {
				throw new ApiException(org.springframework.http.HttpStatus.valueOf(422), "This Idempotency-Key was used for a different request.");
			}
			if (row.bookingId() == null) {
				throw ApiException.conflict("A request with this Idempotency-Key is in progress; retry.");
			}
			return jdbc.sql("select id, slot_id, user_id from bookings where id = :id")
				.param("id", row.bookingId())
				.query((rs, n) -> new BookingView(rs.getLong("id"), rs.getLong("slot_id"), rs.getString("user_id")))
				.single();
		}
		BookingView booking = bookings.book(slotId, userId);
		jdbc.sql("insert into idempotency_keys (key, slot_id, user_id, booking_id) values (:key, :slotId, :userId, :bookingId) on conflict do nothing")
			.param("key", key).param("slotId", slotId).param("userId", userId).param("bookingId", booking.id()).update();
		return booking;
	}

	private record KeyRow(long slotId, String userId, Long bookingId) {
	}

}
