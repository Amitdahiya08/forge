package dev.slot;

import java.util.Map;

import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestControllerAdvice
public class ApiErrors {

	@ExceptionHandler(ApiException.class)
	ResponseEntity<Map<String, String>> api(ApiException e) {
		return ResponseEntity.status(e.status()).body(Map.of("error", e.getMessage()));
	}

	@ExceptionHandler(HttpMessageNotReadableException.class)
	ResponseEntity<Map<String, String>> unreadable(HttpMessageNotReadableException e) {
		return ResponseEntity.badRequest().body(Map.of("error", "Request body is not valid JSON for this endpoint."));
	}

	/** A path id that is not a number cannot name an existing record. */
	@ExceptionHandler(MethodArgumentTypeMismatchException.class)
	ResponseEntity<Map<String, String>> badId(MethodArgumentTypeMismatchException e) {
		return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Not found."));
	}

	@ExceptionHandler(HoldRateLimiter.RateLimited.class)
	ResponseEntity<Map<String, String>> limited(HoldRateLimiter.RateLimited e) {
		return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
			.header("Retry-After", String.valueOf(e.retryAfterSeconds))
			.body(Map.of("error", e.getMessage()));
	}

	/** The database is unreachable or too slow: say so quickly instead of hanging (stage 9). */
	// TransactionException covers failing to begin a transaction and failing to roll one back on a dead connection.
	@ExceptionHandler({ CannotGetJdbcConnectionException.class, TransactionException.class, DataAccessResourceFailureException.class,
			QueryTimeoutException.class })
	ResponseEntity<Map<String, String>> unavailable(Exception e) {
		return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).header("Retry-After", "2").body(Map.of("error", "The database is unavailable; retry shortly."));
	}

}
