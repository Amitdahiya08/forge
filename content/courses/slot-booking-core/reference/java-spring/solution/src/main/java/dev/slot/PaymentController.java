package dev.slot;

import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import dev.slot.Api.HoldStatusView;
import dev.slot.Api.PaymentRequest;
import dev.slot.Api.PaymentView;

@RestController
public class PaymentController {

	private final PaymentService payments;

	private final PaymentLedger ledger;

	private final BookingService bookings;

	private final Reconciler reconciler;

	PaymentController(PaymentService payments, PaymentLedger ledger, BookingService bookings, Reconciler reconciler) {
		this.payments = payments;
		this.ledger = ledger;
		this.bookings = bookings;
		this.reconciler = reconciler;
	}

	@GetMapping("/holds/{holdId}")
	HoldStatusView hold(@PathVariable long holdId) {
		return bookings.holdStatus(holdId);
	}

	@PostMapping("/holds/{holdId}/payments")
	@ResponseStatus(HttpStatus.ACCEPTED)
	PaymentView pay(@PathVariable long holdId, @RequestBody(required = false) PaymentRequest body) {
		if (body == null || body.amountCents() == null || body.amountCents() < 1) {
			throw ApiException.badRequest("amountCents must be a whole number of at least 1.");
		}
		return payments.start(holdId, body.amountCents());
	}

	@GetMapping("/payments/{paymentId}")
	PaymentView payment(@PathVariable long paymentId) {
		return ledger.find(paymentId);
	}

	/** Always 2xx: duplicates and unknown references are fine; the reconciler covers gaps. */
	@PostMapping("/webhooks/payments")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	void webhook(@RequestBody Map<String, Object> event) {
		String ref = String.valueOf(event.get("reference"));
		if (!ref.matches("\\d{1,18}")) {
			return;
		}
		String status = String.valueOf(event.get("status"));
		payments.record(Long.parseLong(ref), "succeeded".equals(status), String.valueOf(event.get("chargeId")));
	}

	@PostMapping("/admin/reconcile")
	Map<String, Integer> reconcile() {
		return reconciler.run();
	}

}
