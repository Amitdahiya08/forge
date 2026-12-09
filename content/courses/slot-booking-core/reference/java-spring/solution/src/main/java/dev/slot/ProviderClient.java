package dev.slot;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/** HTTP client for the payment provider, with explicit connect and read timeouts. */
@Component
public class ProviderClient {

	/** What a charge attempt told us. UNKNOWN: no answer, so the charge may or may not exist. */
	enum Outcome {
		SUCCEEDED, DECLINED, NOT_CHARGED, IN_PROGRESS, UNKNOWN
	}

	record Attempt(Outcome outcome, String chargeId) {
	}

	record Charge(String id, String reference, String status, boolean refunded) {
	}

	private final RestClient http;

	ProviderClient(@Value("${slot.payment-provider-url}") String baseUrl) {
		var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build());
		factory.setReadTimeout(Duration.ofSeconds(5));
		this.http = RestClient.builder().baseUrl(baseUrl).requestFactory(factory).build();
	}

	Attempt charge(long paymentId, int amountCents) {
		try {
			Map<?, ?> body = http.post()
				.uri("/charges")
				.header("Idempotency-Key", "payment-" + paymentId)
				.body(Map.of("amountCents", amountCents, "reference", String.valueOf(paymentId)))
				.retrieve()
				.body(Map.class);
			String status = String.valueOf(body.get("status"));
			return new Attempt("succeeded".equals(status) ? Outcome.SUCCEEDED : Outcome.DECLINED, String.valueOf(body.get("id")));
		}
		catch (RestClientResponseException e) {
			if (e.getStatusCode().value() == 409) {
				return new Attempt(Outcome.IN_PROGRESS, null);
			}
			// The provider documents 5xx as "no charge was made".
			return new Attempt(e.getStatusCode().is5xxServerError() ? Outcome.NOT_CHARGED : Outcome.UNKNOWN, null);
		}
		catch (ResourceAccessException e) {
			return new Attempt(Outcome.UNKNOWN, null);
		}
	}

	List<Charge> charges(String reference) {
		return http.get()
			.uri(reference == null ? "/charges" : "/charges?reference={r}", reference == null ? new Object[0] : new Object[] { reference })
			.retrieve()
			.body(new ParameterizedTypeReference<List<Charge>>() {
			});
	}

	void refund(String chargeId) {
		http.post().uri("/charges/{id}/refunds", chargeId).retrieve().toBodilessEntity();
	}

}
