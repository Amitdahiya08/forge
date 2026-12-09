package dev.slot;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import dev.slot.Api.BookingView;
import dev.slot.Api.HoldView;
import dev.slot.Api.UserRequest;

@RestController
public class BookingController {

	private final BookingService bookings;

	private final IdempotentBookings idempotent;

	private final HoldRateLimiter limiter;

	BookingController(BookingService bookings, IdempotentBookings idempotent, HoldRateLimiter limiter) {
		this.bookings = bookings;
		this.idempotent = idempotent;
		this.limiter = limiter;
	}

	@PostMapping("/slots/{slotId}/bookings")
	@ResponseStatus(HttpStatus.CREATED)
	BookingView book(@PathVariable long slotId, @RequestBody(required = false) UserRequest body,
			@RequestHeader(name = "Idempotency-Key", required = false) String key) {
		String userId = userId(body);
		if (key == null) {
			return retrying(() -> bookings.book(slotId, userId));
		}
		if (key.isEmpty() || key.length() > 255) {
			throw ApiException.badRequest("Idempotency-Key must be 1 to 255 characters.");
		}
		return retrying(() -> idempotent.book(key, slotId, userId));
	}

	@PostMapping("/slots/{slotId}/holds")
	@ResponseStatus(HttpStatus.CREATED)
	HoldView hold(@PathVariable long slotId, @RequestBody(required = false) UserRequest body) {
		String userId = userId(body);
		limiter.take(userId);
		return retrying(() -> bookings.hold(slotId, userId));
	}

	@PostMapping("/holds/{holdId}/confirm")
	@ResponseStatus(HttpStatus.CREATED)
	BookingView confirm(@PathVariable long holdId) {
		return bookings.confirm(holdId);
	}

	/** Re-runs the whole transaction when Postgres aborts it with a serialization failure (SQLSTATE 40001). */
	private static <T> T retrying(java.util.function.Supplier<T> work) {
		for (int attempt = 1;; attempt++) {
			try {
				return work.get();
			}
			catch (org.springframework.dao.ConcurrencyFailureException e) {
				if (attempt >= 40) {
					throw e;
				}
				try {
					Thread.sleep(java.util.concurrent.ThreadLocalRandom.current().nextLong(1, Math.min(50, 2L * attempt) + 1));
				}
				catch (InterruptedException ie) {
					Thread.currentThread().interrupt();
					throw e;
				}
			}
		}
	}

	private static String userId(UserRequest body) {
		if (body == null || body.userId() == null || body.userId().isBlank()) {
			throw ApiException.badRequest("userId is required.");
		}
		return body.userId();
	}

}
