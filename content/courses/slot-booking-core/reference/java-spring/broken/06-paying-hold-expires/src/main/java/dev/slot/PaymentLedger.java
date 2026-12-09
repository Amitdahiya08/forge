package dev.slot;

import java.time.Instant;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import dev.slot.Api.PaymentView;

/**
 * The payment state machine (stage 6). PENDING moves to SUCCEEDED or FAILED
 * exactly once, through a conditional update, so the HTTP response, the
 * webhook and the reconciler can all report the same outcome safely.
 */
@Service
public class PaymentLedger {

	enum Applied {
		DONE, ALREADY_DONE, REFUND_NEEDED
	}

	private final JdbcClient jdbc;

	private final BookingService bookings;

	private final AvailabilityCache cache;

	PaymentLedger(JdbcClient jdbc, BookingService bookings, AvailabilityCache cache) {
		this.jdbc = jdbc;
		this.bookings = bookings;
		this.cache = cache;
	}

	@Transactional
	public PaymentView start(long holdId, int amountCents) {
		long slotId = bookings.slotOfHold(holdId);
		bookings.lockSlot(slotId);
		BookingService.HoldRow hold = bookings.lockHold(holdId);
		if (hold.confirmed() || bookings.hasPendingPayment(holdId)) {
			throw ApiException.conflict("Hold " + holdId + " is already confirmed or being paid for.");
		}
		if (!hold.expiresAt().isAfter(Instant.now())) {
			throw ApiException.gone("Hold " + holdId + " has expired.");
		}
		long id = jdbc.sql("insert into payments (hold_id, amount_cents, status) values (:holdId, :amount, 'PENDING') returning id")
			.param("holdId", holdId)
			.param("amount", amountCents)
			.query(Long.class)
			.single();
		cache.evictAfterCommit(slotId);
		return new PaymentView(id, holdId, "PENDING", null);
	}

	/** Records a final outcome. Idempotent; a success after FAILED asks the caller to refund. */
	@Transactional
	public Applied complete(long paymentId, boolean succeeded, String chargeId) {
		Long holdId = jdbc.sql("select hold_id from payments where id = :id").param("id", paymentId).query(Long.class).optional().orElse(null);
		if (holdId == null) {
			return succeeded ? Applied.REFUND_NEEDED : Applied.ALREADY_DONE;
		}
		long slotId = bookings.slotOfHold(holdId);
		bookings.lockSlot(slotId);
		BookingService.HoldRow hold = bookings.lockHold(holdId);
		boolean lapsed = !hold.expiresAt().isAfter(Instant.now());
		if (lapsed) {
			succeeded = false;
		}
		int moved = jdbc.sql("update payments set status = :status, charge_id = :chargeId where id = :id and status = 'PENDING'")
			.param("status", succeeded ? "SUCCEEDED" : "FAILED")
			.param("chargeId", chargeId)
			.param("id", paymentId)
			.update();
		if (moved == 0) {
			Current current = jdbc.sql("select status, charge_id from payments where id = :id")
				.param("id", paymentId)
				.query((rs, n) -> new Current(rs.getString("status"), rs.getString("charge_id")))
				.single();
			boolean otherCharge = "SUCCEEDED".equals(current.status()) && chargeId != null && !chargeId.equals(current.chargeId());
			return succeeded && ("FAILED".equals(current.status()) || otherCharge) ? Applied.REFUND_NEEDED : Applied.ALREADY_DONE;
		}
		if (succeeded) {
			var booking = bookings.confirmLocked(holdId, slotId, hold.userId(), Instant.now());
			jdbc.sql("update payments set booking_id = :b where id = :id").param("b", booking.id()).param("id", paymentId).update();
		}
		cache.evictAfterCommit(slotId);
		return Applied.DONE;
	}

	public PaymentView find(long paymentId) {
		return jdbc.sql("select id, hold_id, status, booking_id from payments where id = :id")
			.param("id", paymentId)
			.query((rs, n) -> new PaymentView(rs.getLong("id"), rs.getLong("hold_id"), rs.getString("status"), (Long) rs.getObject("booking_id")))
			.optional()
			.orElseThrow(() -> ApiException.notFound("No payment " + paymentId + "."));
	}

	private record Current(String status, String chargeId) {
	}

	int amount(long paymentId) {
		return jdbc.sql("select amount_cents from payments where id = :id").param("id", paymentId).query(Integer.class).single();
	}

}
