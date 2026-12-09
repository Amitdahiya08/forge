package dev.slot;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Compares our payments with the provider's charges and repairs what crashes
 * leave behind (stage 10). Every repair goes through the same conditional
 * transitions as live traffic, so passes are idempotent and safe to run
 * alongside webhooks.
 */
@Service
public class Reconciler {

	private static final Logger log = LoggerFactory.getLogger(Reconciler.class);

	private final JdbcClient jdbc;

	private final ProviderClient provider;

	private final PaymentService payments;

	Reconciler(JdbcClient jdbc, ProviderClient provider, PaymentService payments) {
		this.jdbc = jdbc;
		this.provider = provider;
		this.payments = payments;
	}

	@Scheduled(initialDelay = 15_000, fixedDelay = 15_000)
	void scheduled() {
		try {
			run();
		}
		catch (RuntimeException e) {
			log.warn("reconcile pass failed: {}", e.toString());
		}
	}

	public synchronized Map<String, Integer> run() {
		int fixed = 0;
		List<ProviderClient.Charge> charges = provider.charges(null);
		Map<String, List<ProviderClient.Charge>> byRef = charges.stream().collect(Collectors.groupingBy(ProviderClient.Charge::reference));

		// 1. Our payments stuck in PENDING for more than 5 seconds.
		List<Long> stuck = jdbc.sql("select id from payments where status = 'PENDING' and created_at < now() - interval '5 seconds'")
			.query(Long.class)
			.list();
		for (long id : stuck) {
			var won = byRef.getOrDefault(String.valueOf(id), List.of()).stream().filter(c -> "succeeded".equals(c.status()) && !c.refunded()).findFirst();
			payments.record(id, won.isPresent(), won.map(ProviderClient.Charge::id).orElse(null));
			fixed++;
		}

		// 2. Succeeded charges that are not, or cannot become, one booking.
		List<ProviderClient.Charge> live = charges.stream().filter(c -> "succeeded".equals(c.status()) && !c.refunded()).toList();
		Long[] ids = live.stream().map(c -> c.reference()).filter(r -> r.matches("\\d{1,18}")).map(Long::valueOf).toArray(Long[]::new);
		Map<Long, String[]> known = new HashMap<>();
		if (ids.length > 0) {
			jdbc.sql("select id, status, charge_id from payments where id = any(:ids)")
				.param("ids", ids)
				.query((rs, n) -> known.put(rs.getLong("id"), new String[] { rs.getString("status"), rs.getString("charge_id") }))
				.list();
		}
		Set<Long> stuckSet = Set.copyOf(stuck);
		for (var c : live) {
			Long id = c.reference().matches("\\d{1,18}") ? Long.valueOf(c.reference()) : null;
			String[] p = id == null ? null : known.get(id);
			if (p == null) {
				provider.refund(c.id());
				fixed++;
			}
			else if ("PENDING".equals(p[0]) && !stuckSet.contains(id)) {
				payments.record(id, true, c.id());
				fixed++;
			}
			else if ("FAILED".equals(p[0]) || ("SUCCEEDED".equals(p[0]) && p[1] != null && !p[1].equals(c.id()))) {
				provider.refund(c.id());
				fixed++;
			}
		}
		if (fixed > 0) {
			log.info("reconcile pass repaired {} item(s)", fixed);
		}
		return Map.of("checkedCharges", charges.size(), "stuckPayments", stuck.size(), "fixed", fixed);
	}

}
