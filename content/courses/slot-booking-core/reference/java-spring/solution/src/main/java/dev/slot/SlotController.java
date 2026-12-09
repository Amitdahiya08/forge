package dev.slot;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import dev.slot.Api.BookingView;
import dev.slot.Api.CreateSlot;
import dev.slot.Api.SlotView;

@RestController
public class SlotController {

	private final Slots slots;

	SlotController(Slots slots) {
		this.slots = slots;
	}

	@PostMapping("/slots")
	@ResponseStatus(HttpStatus.CREATED)
	SlotView create(@RequestBody CreateSlot body) {
		if (body.experienceName() == null || body.experienceName().isBlank()) {
			throw ApiException.badRequest("experienceName is required.");
		}
		if (body.capacity() == null || body.capacity() < 1) {
			throw ApiException.badRequest("capacity must be a whole number of at least 1.");
		}
		if (body.startsAt() == null) {
			throw ApiException.badRequest("startsAt is required.");
		}
		Instant startsAt;
		try {
			startsAt = OffsetDateTime.parse(body.startsAt()).toInstant();
		}
		catch (DateTimeParseException e) {
			throw ApiException.badRequest("startsAt must be an ISO-8601 date-time with an offset, e.g. 2031-01-11T09:00:00Z.");
		}
		return slots.create(body.experienceName(), startsAt, body.capacity());
	}

	@GetMapping("/slots/{id}")
	SlotView get(@PathVariable long id) {
		return slots.find(id).orElseThrow(() -> ApiException.notFound("No slot " + id + "."));
	}

	@GetMapping("/slots")
	List<SlotView> list(@RequestParam String experienceName) {
		return slots.listByExperience(experienceName);
	}

	@GetMapping("/slots/{id}/bookings")
	List<BookingView> bookings(@PathVariable long id) {
		if (!slots.exists(id)) {
			throw ApiException.notFound("No slot " + id + ".");
		}
		return slots.bookings(id);
	}

}
