package dev.slot;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import dev.slot.Api.PaymentView;
import dev.slot.ProviderClient.Attempt;
import dev.slot.ProviderClient.Outcome;

/**
 * Starts payments and drives each one to a final state. The payment row is
 * committed before the provider is called, so a crash can never leave a
 * charge without a payment to match it (stage 10 relies on this).
 */
@Service
public class PaymentService {

	private static final Logger log = LoggerFactory.getLogger(PaymentService.class);

	private final PaymentLedger ledger;

	private final ProviderClient provider;

	private final ExecutorService workers = Executors.newVirtualThreadPerTaskExecutor();

	PaymentService(PaymentLedger ledger, ProviderClient provider) {
		this.ledger = ledger;
		this.provider = provider;
	}

	public PaymentView start(long holdId, int amountCents) {
		PaymentView p = ledger.start(holdId, amountCents);
		workers.submit(() -> drive(p.id(), amountCents));
		return p;
	}

	/** Charges with one Idempotency-Key per payment; retries can only ever return the same charge. */
	void drive(long paymentId, int amountCents) {
		try {
			for (int attempt = 1; attempt <= 5; attempt++) {
				Attempt a = provider.charge(paymentId, amountCents);
				switch (a.outcome()) {
					case SUCCEEDED -> {
						record(paymentId, true, a.chargeId());
						return;
					}
					case DECLINED -> {
						record(paymentId, false, a.chargeId());
						return;
					}
					case UNKNOWN -> {
						record(paymentId, false, null);
						return;
					}
					case NOT_CHARGED, IN_PROGRESS -> sleep(200L * attempt);
				}
			}
			// Still no answer: ask the provider what happened to this reference.
			var charges = provider.charges(String.valueOf(paymentId));
			var won = charges.stream().filter(c -> "succeeded".equals(c.status())).findFirst();
			record(paymentId, won.isPresent(), won.map(ProviderClient.Charge::id).orElse(null));
		}
		catch (RuntimeException e) {
			// Left PENDING; the reconciler resolves it.
			log.warn("payment {} left pending: {}", paymentId, e.toString());
		}
	}

	/** Shared by the charge flow, the webhook and the reconciler. */
	void record(long paymentId, boolean succeeded, String chargeId) {
		if (ledger.complete(paymentId, succeeded, chargeId) == PaymentLedger.Applied.REFUND_NEEDED && chargeId != null) {
			log.info("refunding charge {} for payment {}: it cannot become a booking", chargeId, paymentId);
			provider.refund(chargeId);
		}
	}

	private static void sleep(long ms) {
		try {
			Thread.sleep(ms);
		}
		catch (InterruptedException e) {
			Thread.currentThread().interrupt();
		}
	}

}
