package dev.slot;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Forge waits for GET /healthz to return 200 before it runs any test. */
@RestController
public class HealthController {

	@GetMapping("/healthz")
	public String healthz() {
		return "ok";
	}

}
