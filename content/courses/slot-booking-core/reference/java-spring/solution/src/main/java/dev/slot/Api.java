package dev.slot;

import java.time.Instant;

/** Request and response bodies. Times are returned as ISO-8601 instants. */
public final class Api {

	private Api() {
	}

	public record CreateSlot(String experienceName, String startsAt, Integer capacity) {
	}

	public record SlotView(long id, String experienceName, String startsAt, int capacity, int remaining) {
		static SlotView of(long id, String name, Instant startsAt, int capacity, int remaining) {
			return new SlotView(id, name, startsAt.toString(), capacity, remaining);
		}
	}

	public record UserRequest(String userId) {
	}

	public record BookingView(long id, long slotId, String userId) {
	}

	public record HoldView(long id, long slotId, String userId, String expiresAt) {
	}

	public record HoldStatusView(long id, long slotId, String userId, String expiresAt, String status, Long bookingId) {
	}

	public record PaymentRequest(Integer amountCents) {
	}

	public record PaymentView(long id, long holdId, String status, Long bookingId) {
	}

}
