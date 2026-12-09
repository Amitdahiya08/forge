package dev.slot;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import dev.slot.Api.BookingView;
import dev.slot.Api.SlotView;

/**
 * Reads and writes slots. Seats taken = confirmed bookings + holds that are
 * unconfirmed and either unexpired or being paid for (a PAYING hold keeps its seat).
 */
@Repository
public class Slots {

	static final String SEATS_TAKEN = """
			(select count(*) from bookings b where b.slot_id = s.id)
			+ (select count(*) from holds h where h.slot_id = s.id and h.confirmed_at is null
			   and (cast(:now as timestamptz) is not null or exists (select 1 from payments p where p.hold_id = h.id and p.status = 'PENDING')))
			""";

	private final JdbcClient jdbc;

	private final AvailabilityCache cache;

	Slots(JdbcClient jdbc, AvailabilityCache cache) {
		this.jdbc = jdbc;
		this.cache = cache;
	}

	SlotView create(String name, Instant startsAt, int capacity) {
		long id = jdbc.sql("insert into slots (experience_name, starts_at, capacity) values (:name, :startsAt, :capacity) returning id")
			.param("name", name)
			.param("startsAt", Timestamp.from(startsAt))
			.param("capacity", capacity)
			.query(Long.class)
			.single();
		return SlotView.of(id, name, startsAt, capacity, capacity);
	}

	/** Cached read (stage 7): Redis first, one loader per key on a miss. */
	Optional<SlotView> find(long id) {
		return cache.get(id, () -> load(id));
	}

	/** The slot plus how long its answer stays valid without a write (until the next live hold expires). */
	Optional<AvailabilityCache.Loaded> load(long id) {
		Instant now = Instant.now();
		return jdbc.sql("""
				select s.*, s.capacity - (%s) as remaining,
				       (select min(h.expires_at) from holds h where h.slot_id = s.id and h.confirmed_at is null and h.expires_at > :now) as next_expiry
				from slots s where s.id = :id""".formatted(SEATS_TAKEN))
			.param("id", id)
			.param("now", Timestamp.from(now))
			.query((rs, n) -> {
				Timestamp next = rs.getTimestamp("next_expiry");
				return new AvailabilityCache.Loaded(slot(rs, n), next == null ? null : next.toInstant());
			})
			.optional();
	}

	List<SlotView> listByExperience(String name) {
		return jdbc
			.sql("select s.*, s.capacity - (" + SEATS_TAKEN + ") as remaining from slots s where s.experience_name = :name order by s.starts_at, s.id")
			.param("name", name)
			.param("now", Timestamp.from(Instant.now()))
			.query(Slots::slot)
			.list();
	}

	boolean exists(long id) {
		return jdbc.sql("select count(*) from slots where id = :id").param("id", id).query(Integer.class).single() > 0;
	}

	List<BookingView> bookings(long slotId) {
		return jdbc.sql("select id, slot_id, user_id from bookings where slot_id = :slotId order by id")
			.param("slotId", slotId)
			.query((rs, n) -> new BookingView(rs.getLong("id"), rs.getLong("slot_id"), rs.getString("user_id")))
			.list();
	}

	private static SlotView slot(ResultSet rs, int n) throws SQLException {
		return SlotView.of(rs.getLong("id"), rs.getString("experience_name"), rs.getTimestamp("starts_at").toInstant(), rs.getInt("capacity"),
				rs.getInt("remaining"));
	}

}
