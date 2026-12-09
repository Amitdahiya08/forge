#!/usr/bin/env python3
"""Regenerates reference/broken/* and reference/alternatives/* from reference/solution.

Each variant is the reference with a few exact text replacements, written out as
an overlay (only the changed files) plus a variant.yml. Every replacement must
match exactly once, so a change to the reference that breaks a variant fails
here instead of silently producing a variant that no longer has its bug.

Run from anywhere:  python3 content/courses/slot-booking-core/reference/java-spring/make-variants.py
"""
import os
import shutil
import textwrap

HERE = os.path.dirname(os.path.abspath(__file__))
SOL = os.path.join(HERE, "solution")
JAVA = "src/main/java/dev/slot/"
RES = "src/main/resources/"


def read(rel):
    with open(os.path.join(SOL, rel)) as f:
        return f.read()


def variant(kind, name, yml, files):
    d = os.path.join(HERE, kind, name)
    shutil.rmtree(d, ignore_errors=True)
    for rel, change in files.items():
        if isinstance(change, str):  # full replacement content
            s = change
        else:
            s = read(rel)
            for old, new in change:
                n = s.count(old)
                assert n == 1, f"{kind}/{name}: {rel}: expected 1 match, found {n}: {old[:80]!r}"
                s = s.replace(old, new)
        p = os.path.join(d, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            f.write(s)
    with open(os.path.join(d, "variant.yml"), "w") as f:
        f.write(textwrap.dedent(yml).lstrip())


def broken(name, yml, files):
    variant("broken", name, yml, files)


# Existing variants are removed first so a deleted entry here deletes its directory.
for kind in ("broken", "alternatives"):
    shutil.rmtree(os.path.join(HERE, kind), ignore_errors=True)

# ---------------------------------------------------------------- stage 1
broken("01-create-returns-200", """
  description: POST /slots returns the default 200 OK instead of 201 Created.
  stage: slots-crud
  expect: fail
  message_includes: "Creating a slot with POST /slots should return 201 Created. Expected 201 Created; got 200 OK."
""", {JAVA + "SlotController.java": [('\t@PostMapping("/slots")\n\t@ResponseStatus(HttpStatus.CREATED)\n', '\t@PostMapping("/slots")\n')]})

broken("01-relies-on-db-constraint", """
  description: No input validation in the API; the database CHECK constraint rejects capacity 0, so the client gets a 500.
  stage: slots-crud
  expect: fail
  message_includes: "POST /slots with capacity 0 should be rejected with 400 Bad Request, and no slot created. Expected 400 Bad Request; got 500 Internal Server Error."
""", {JAVA + "SlotController.java": [(
    '\t\tif (body.capacity() == null || body.capacity() < 1) {\n\t\t\tthrow ApiException.badRequest("capacity must be a whole number of at least 1.");\n\t\t}\n',
    '\t\tif (body.capacity() == null) {\n\t\t\tthrow ApiException.badRequest("capacity is required.");\n\t\t}\n')]})

broken("01-list-unordered", """
  description: GET /slots?experienceName= returns slots in insertion (id) order, not by startsAt.
  stage: slots-crud
  expect: fail
  message_includes: "should list the slots earliest \\"startsAt\\" first"
""", {JAVA + "Slots.java": [("where s.experience_name = :name order by s.starts_at, s.id", "where s.experience_name = :name order by s.id")]})

# ---------------------------------------------------------------- stage 2
broken("02-off-by-one", """
  description: The full check uses > instead of >=, so one booking more than capacity is accepted.
  stage: naive-booking
  expect: fail
  message_includes: "Booking a slot with no seats left should return 409 Conflict. Expected 409 Conflict; got 201 Created."
""", {JAVA + "BookingService.java": [("if (taken >= capacity) {", "if (taken > capacity) {")]})

broken("02-unknown-slot-500", """
  description: Booking an unknown slot is not checked; reading its capacity throws, so the client gets a 500 instead of 404.
  stage: naive-booking
  expect: fail
  message_includes: "should return 404. Expected 404 Not Found; got 500 Internal Server Error."
""", {JAVA + "BookingService.java": [(
    '\t\t\t.query(Integer.class)\n\t\t\t.optional()\n\t\t\t.orElseThrow(() -> ApiException.notFound("No slot " + slotId + "."));',
    '\t\t\t.query(Integer.class)\n\t\t\t.single();')]})

# ---------------------------------------------------------------- stage 3
LOCK = 'return jdbc.sql("select capacity from slots where id = :id for update")'
broken("03-read-then-write", """
  description: Counts taken seats and inserts in one READ COMMITTED transaction without any lock; concurrent requests all see a free seat.
  stage: no-oversell
  expect: fail
  runs: 3
  message_includes: "it oversold by"
""", {JAVA + "BookingService.java": [(LOCK, 'return jdbc.sql("select capacity from slots where id = :id")')]})

broken("03-self-invocation", """
  description: book() calls a @Transactional method on `this`, so Spring's proxy is bypassed, every statement auto-commits, and the FOR UPDATE lock is released immediately.
  stage: no-oversell
  expect: fail
  runs: 3
  message_includes: "it oversold by"
""", {JAVA + "BookingService.java": [(
    "\t@Transactional\n\tpublic BookingView book(long slotId, String userId) {\n\t\trequireFreeSeat(slotId, Instant.now());",
    "\tpublic BookingView book(long slotId, String userId) {\n\t\treturn insertBooking(slotId, userId);\n\t}\n\n\t@Transactional\n\tpublic BookingView insertBooking(long slotId, String userId) {\n\t\trequireFreeSeat(slotId, Instant.now());")]})

broken("03-serializable-no-retry", """
  description: Uses SERIALIZABLE isolation instead of a lock but never retries, so serialization failures reach the client as 500s.
  stage: no-oversell
  expect: fail
  runs: 3
  message_includes: "Every response should be 201 or 409"
""", {JAVA + "BookingService.java": [
    ("\t@Transactional\n\tpublic BookingView book(", "\t@Transactional(isolation = org.springframework.transaction.annotation.Isolation.SERIALIZABLE)\n\tpublic BookingView book("),
    (LOCK, 'return jdbc.sql("select capacity from slots where id = :id")')]})

# ---------------------------------------------------------------- stage 4
broken("04-holds-not-counted", """
  description: Holds are stored but not counted as taken seats, so a held seat still shows as free and can be booked.
  stage: holds-with-expiry
  expect: fail
  message_includes: "A held seat is not free"
""", {JAVA + "Slots.java": [(
    "\t\t\t+ (select count(*) from holds h where h.slot_id = s.id and h.confirmed_at is null\n\t\t\t   and (h.expires_at > :now or exists (select 1 from payments p where p.hold_id = h.id and p.status = 'PENDING')))\n",
    "\t\t\t+ 0 * extract(epoch from cast(:now as timestamptz))\n")]})

broken("04-expired-hold-confirmable", """
  description: confirm() never checks expiresAt, so an expired hold can still be turned into a booking.
  stage: holds-with-expiry
  expect: fail
  message_includes: "Confirming a hold after its \\"expiresAt\\" should return 410 Gone. Expected 410 Gone; got 201 Created."
""", {JAVA + "BookingService.java": [(
    '\t\tif (!hold.expiresAt().isAfter(now)) {\n\t\t\tthrow ApiException.gone("Hold " + holdId + " expired at " + hold.expiresAt() + ".");\n\t\t}\n', "")]})

broken("04-expiry-never-frees", """
  description: Seats taken counts every unconfirmed hold, expired or not, so an expired hold keeps its seat forever.
  stage: holds-with-expiry
  expect: fail
  message_includes: "A hold that has expired must free its seat"
""", {JAVA + "Slots.java": [("and (h.expires_at > :now or exists", "and (cast(:now as timestamptz) is not null or exists")]})

broken("04-double-confirm", """
  description: confirm() checks confirmed_at without locking the slot or the hold, so two simultaneous confirms both proceed; the unique hold_id index then turns the second into a 500.
  stage: holds-with-expiry
  expect: fail
  runs: 3
  message_includes: "confirmed by 10 requests at the same moment"
""", {JAVA + "BookingService.java": [
    ("\t\tlockSlot(slotId);\n\t\tHoldRow hold = lockHold(holdId);\n\t\tif (hold.confirmed()) {", "\t\tHoldRow hold = peekHold(holdId);\n\t\tif (hold.confirmed()) {"),
    ("\tboolean hasPendingPayment(long holdId) {",
     '\tHoldRow peekHold(long holdId) {\n\t\treturn jdbc.sql("select user_id, expires_at, confirmed_at is not null as confirmed from holds where id = :id")\n\t\t\t.param("id", holdId)\n\t\t\t.query((rs, n) -> new HoldRow(rs.getString("user_id"), rs.getTimestamp("expires_at").toInstant(), rs.getBoolean("confirmed")))\n\t\t\t.single();\n\t}\n\n\tboolean hasPendingPayment(long holdId) {')]})

# ---------------------------------------------------------------- stage 5
broken("05-ignores-key", """
  description: The Idempotency-Key header is read but never used, so a retried request books a second seat.
  stage: idempotent-booking
  expect: fail
  message_includes: "Expected the second POST with the same Idempotency-Key to return the original booking (id"
""", {JAVA + "BookingController.java": [("\t\tif (key == null) {\n\t\t\treturn bookings.book(slotId, userId);", "\t\tif (key == null || !key.isEmpty()) {\n\t\t\treturn bookings.book(slotId, userId);")]})

broken("05-check-then-insert", """
  description: Looks the key up first and only records it after booking, so simultaneous duplicates all see "not seen yet" and each books a seat.
  stage: idempotent-booking
  expect: fail
  runs: 3
  message_includes: "The 201 responses carried"
""", {JAVA + "IdempotentBookings.java": [
    ('\t\tint claimed = jdbc.sql("insert into idempotency_keys (key, slot_id, user_id) values (:key, :slotId, :userId) on conflict do nothing")\n\t\t\t.param("key", key)\n\t\t\t.param("slotId", slotId)\n\t\t\t.param("userId", userId)\n\t\t\t.update();\n\t\tif (claimed == 0) {',
     '\t\tint seen = jdbc.sql("select count(*) from idempotency_keys where key = :key").param("key", key).query(Integer.class).single();\n\t\tif (seen > 0) {'),
    ('\t\tBookingView booking = bookings.book(slotId, userId);\n\t\tjdbc.sql("update idempotency_keys set booking_id = :bookingId where key = :key").param("bookingId", booking.id()).param("key", key).update();',
     '\t\tBookingView booking = bookings.book(slotId, userId);\n\t\tjdbc.sql("insert into idempotency_keys (key, slot_id, user_id, booking_id) values (:key, :slotId, :userId, :bookingId) on conflict do nothing")\n\t\t\t.param("key", key).param("slotId", slotId).param("userId", userId).param("bookingId", booking.id()).update();')]})

broken("05-no-fingerprint", """
  description: A reused key replays the original booking even when the new request is for a different user, instead of refusing it.
  stage: idempotent-booking
  expect: fail
  message_includes: "Reusing an Idempotency-Key for a different userId should be refused with 422."
""", {JAVA + "IdempotentBookings.java": [("\t\t\tif (row.slotId() != slotId || !row.userId().equals(userId)) {", "\t\t\tif (row.slotId() < 0) {")]})

# ---------------------------------------------------------------- stage 6
broken("06-no-provider-idempotency", """
  description: Calls the provider without an Idempotency-Key and retries when the connection drops, so a charge that went through is made a second time.
  stage: payment-state-machine
  expect: fail
  message_includes: "so the provider should hold exactly 1 succeeded charge"
""", {JAVA + "ProviderClient.java": [('\t\t\t\t.header("Idempotency-Key", "payment-" + paymentId)\n', "")]})

broken("06-timeout-means-declined", """
  description: Treats a dropped connection as a decline and fails the payment, although the provider may already have charged the card.
  stage: payment-state-machine
  expect: fail
  message_includes: "The provider made the charge, so the payment must end SUCCEEDED"
""", {JAVA + "PaymentService.java": [(
    "\t\t\t\t\tcase NOT_CHARGED, IN_PROGRESS, UNKNOWN -> sleep(200L * attempt);",
    "\t\t\t\t\tcase UNKNOWN -> {\n\t\t\t\t\t\trecord(paymentId, false, null);\n\t\t\t\t\t\treturn;\n\t\t\t\t\t}\n\t\t\t\t\tcase NOT_CHARGED, IN_PROGRESS -> sleep(200L * attempt);")]})

broken("06-paying-hold-expires", """
  description: A hold being paid for still expires at its expiresAt, so a slow payment succeeds for a seat the hold no longer keeps.
  stage: payment-state-machine
  expect: fail
  message_includes: "The payment is FAILED, but the provider charged the customer"
""", {JAVA + "PaymentLedger.java": [(
    "\t\tint moved = jdbc.sql(\"update payments set status = :status, charge_id = :chargeId where id = :id and status = 'PENDING'\")\n\t\t\t.param(\"status\", succeeded ? \"SUCCEEDED\" : \"FAILED\")",
    "\t\tboolean lapsed = !hold.expiresAt().isAfter(Instant.now());\n\t\tif (lapsed) {\n\t\t\tsucceeded = false;\n\t\t}\n\t\tint moved = jdbc.sql(\"update payments set status = :status, charge_id = :chargeId where id = :id and status = 'PENDING'\")\n\t\t\t.param(\"status\", succeeded ? \"SUCCEEDED\" : \"FAILED\")")]})

# ---------------------------------------------------------------- stage 7
broken("07-no-invalidation", """
  description: A booking does not delete the cached availability, so reads show the old number of seats until the entry expires.
  stage: cached-availability
  expect: fail
  message_includes: "Immediately after a booking, GET /slots/{id} must show the new"
""", {JAVA + "BookingService.java": [(
    "\t\tcache.evictAfterCommit(slotId);\n\t\treturn new BookingView(id, slotId, userId);\n\t}\n\n\t@Transactional\n\tpublic HoldView",
    "\t\treturn new BookingView(id, slotId, userId);\n\t}\n\n\t@Transactional\n\tpublic HoldView")]})

broken("07-no-stampede-protection", """
  description: Every request that misses the cache rebuilds the entry itself, so a burst of misses all query Postgres.
  stage: cached-availability
  expect: fail
  message_includes: "a cache stampede"
""", {JAVA + "AvailabilityCache.java": [('if (Boolean.TRUE.equals(redis.opsForValue().setIfAbsent("lock:" + key, token, LOCK_TTL))) {', "if (token != null) {")]})

# ---------------------------------------------------------------- stage 8
broken("08-get-then-set-limiter", """
  description: The limiter reads the user's count, compares, then writes it back in separate Redis calls, so simultaneous requests all see room.
  stage: hold-rate-limit
  expect: fail
  runs: 3
  message_includes: "The limiter let more than the burst through"
""", {JAVA + "HoldRateLimiter.java": textwrap.dedent('''\
    package dev.slot;

    import java.time.Duration;

    import org.springframework.data.redis.core.StringRedisTemplate;
    import org.springframework.stereotype.Component;

    /** Broken on purpose: read, decide, write in three separate Redis calls. */
    @Component
    public class HoldRateLimiter {

    	private final StringRedisTemplate redis;

    	HoldRateLimiter(StringRedisTemplate redis) {
    		this.redis = redis;
    	}

    	void take(String userId) {
    		String key = "ratelimit:holds:" + userId;
    		String v = redis.opsForValue().get(key);
    		int used = v == null ? 0 : Integer.parseInt(v);
    		if (used >= 5) {
    			throw new RateLimited(10);
    		}
    		redis.opsForValue().set(key, String.valueOf(used + 1), Duration.ofSeconds(10));
    	}

    	static class RateLimited extends RuntimeException {

    		final long retryAfterSeconds;

    		RateLimited(long retryAfterSeconds) {
    			super("Too many holds; retry in " + retryAfterSeconds + " s.");
    			this.retryAfterSeconds = retryAfterSeconds;
    		}

    	}

    }
    ''')})

broken("08-no-retry-after", """
  description: Over-limit requests get 429 but no Retry-After header, so clients cannot tell when to try again.
  stage: hold-rate-limit
  expect: fail
  message_includes: "A 429 must carry a Retry-After header"
""", {JAVA + "ApiErrors.java": [('\t\treturn ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)\n\t\t\t.header("Retry-After", String.valueOf(e.retryAfterSeconds))\n',
                                 "\t\treturn ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)\n")]})

# ---------------------------------------------------------------- stage 9
broken("09-default-timeouts", """
  description: Keeps HikariCP's 30 s connection timeout and the driver's infinite socket timeout, so requests hang with the database.
  stage: pool-and-timeouts
  expect: fail
  message_includes: "should answer 503 within 3 s"
""", {RES + "application.properties": [
    ("spring.datasource.hikari.connection-timeout=2500\n", ""),
    ("spring.datasource.hikari.validation-timeout=1000\n", ""),
    ("spring.datasource.hikari.data-source-properties.connectTimeout=2\n", ""),
    ("spring.datasource.hikari.data-source-properties.socketTimeout=2\n", "")]})

broken("09-db-errors-are-500", """
  description: Database timeouts are not mapped, so a hung database produces 500 Internal Server Error instead of 503.
  stage: pool-and-timeouts
  expect: fail
  message_includes: "should answer 503 within 3 s. It answered 500"
""", {JAVA + "ApiErrors.java": [(
    "\t@ExceptionHandler({ CannotGetJdbcConnectionException.class, TransactionException.class, DataAccessResourceFailureException.class,\n\t\t\tQueryTimeoutException.class })",
    "\t@ExceptionHandler({ QueryTimeoutException.class })")]})

# ---------------------------------------------------------------- stage 10
broken("10-no-orphan-refund", """
  description: The reconciler only looks at charges for payments it knows, so a charge nobody owns is never refunded.
  stage: reconciliation
  expect: fail
  message_includes: "A reconcile pass should refund it"
""", {JAVA + "Reconciler.java": [("\t\t\tif (p == null) {\n\t\t\t\tprovider.refund(c.id());\n\t\t\t\tfixed++;\n\t\t\t}\n\t\t\telse if", "\t\t\tif (p == null) {\n\t\t\t\tcontinue;\n\t\t\t}\n\t\t\telse if")]})

broken("10-ignores-stuck-payments", """
  description: The reconciler never looks at its own PENDING payments, so a payment whose charge never happened stays PAYING forever.
  stage: reconciliation
  expect: fail
  message_includes: "the hold should leave PAYING"
""", {JAVA + "Reconciler.java": [("\"select id from payments where status = 'PENDING' and created_at < now() - interval '5 seconds'\"",
                                  "\"select id from payments where status = 'PENDING' and false\"")]})

# ---------------------------------------------------------------- alternative design
# Optimistic instead of pessimistic for the contended paths: book and hold run at
# SERIALIZABLE without row locks, and the controller retries serialization failures.
variant("alternatives", "serializable-retry", """
  description: Optimistic design for booking and holding. No row lock on the slot; those transactions run at SERIALIZABLE and the controller retries them with jittered backoff when Postgres reports a serialization failure.
  stage: reconciliation
  expect: pass
  runs: 2
""", {
    JAVA + "BookingService.java": [
        ("\t@Transactional\n\tpublic BookingView book(", "\t@Transactional(isolation = org.springframework.transaction.annotation.Isolation.SERIALIZABLE)\n\tpublic BookingView book("),
        ("\t@Transactional\n\tpublic HoldView hold(", "\t@Transactional(isolation = org.springframework.transaction.annotation.Isolation.SERIALIZABLE)\n\tpublic HoldView hold("),
        ("\t\tint capacity = lockSlot(slotId);\n", "\t\tint capacity = readCapacity(slotId);\n"),
        ("\tint lockSlot(long slotId) {",
         '\tprivate int readCapacity(long slotId) {\n\t\treturn jdbc.sql("select capacity from slots where id = :id")\n\t\t\t.param("id", slotId)\n\t\t\t.query(Integer.class)\n\t\t\t.optional()\n\t\t\t.orElseThrow(() -> ApiException.notFound("No slot " + slotId + "."));\n\t}\n\n\tint lockSlot(long slotId) {'),
    ],
    JAVA + "BookingController.java": [
        ("\t\tif (key == null) {\n\t\t\treturn bookings.book(slotId, userId);\n\t\t}",
         "\t\tif (key == null) {\n\t\t\treturn retrying(() -> bookings.book(slotId, userId));\n\t\t}"),
        ("\t\treturn idempotent.book(key, slotId, userId);", "\t\treturn retrying(() -> idempotent.book(key, slotId, userId));"),
        ("\t\tlimiter.take(userId);\n\t\treturn bookings.hold(slotId, userId);", "\t\tlimiter.take(userId);\n\t\treturn retrying(() -> bookings.hold(slotId, userId));"),
        ("\tprivate static String userId(UserRequest body) {",
         "\t/** Re-runs the whole transaction when Postgres aborts it with a serialization failure (SQLSTATE 40001). */\n\tprivate static <T> T retrying(java.util.function.Supplier<T> work) {\n\t\tfor (int attempt = 1;; attempt++) {\n\t\t\ttry {\n\t\t\t\treturn work.get();\n\t\t\t}\n\t\t\tcatch (org.springframework.dao.ConcurrencyFailureException e) {\n\t\t\t\tif (attempt >= 40) {\n\t\t\t\t\tthrow e;\n\t\t\t\t}\n\t\t\t\ttry {\n\t\t\t\t\tThread.sleep(java.util.concurrent.ThreadLocalRandom.current().nextLong(1, Math.min(50, 2L * attempt) + 1));\n\t\t\t\t}\n\t\t\t\tcatch (InterruptedException ie) {\n\t\t\t\t\tThread.currentThread().interrupt();\n\t\t\t\t\tthrow e;\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n\n\tprivate static String userId(UserRequest body) {"),
    ],
})

print("variants written:", len(os.listdir(os.path.join(HERE, "broken"))), "broken,", len(os.listdir(os.path.join(HERE, "alternatives"))), "alternative(s)")
