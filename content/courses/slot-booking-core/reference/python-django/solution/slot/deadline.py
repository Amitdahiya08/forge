"""A read timeout for Postgres connections (stage 9).

libpq, the C library under psycopg, waits for the server's reply with no time
limit. When the database hangs (the TCP connection stays open, no bytes come
back), a query blocks its thread forever; connect_timeout only covers opening
a connection, and TCP keepalives do not fire because the network still answers.

So the deadline lives outside the blocked call: one watchdog thread keeps a
table of round trips in flight. When one is older than its deadline, the
watchdog shuts down that connection's socket. The blocked call wakes up at
once with "server closed the connection unexpectedly" (an OperationalError,
which the API answers with 503), and the pool discards the dead connection
and opens a fresh one in the background.

This is what JDBC's socketTimeout does inside the Java driver.

Each request also gets one budget for all its database waits together
(RequestDeadlineMiddleware). A single request can wait more than once: when a
query inside transaction.atomic() is cut, Django reconnects after the failed
rollback and waits on the pool again. Every wait takes the smaller of its own
timeout and what is left of the budget, so the sum stays inside the contract.
"""

import itertools
import logging
import os
import socket
import threading
import time
from contextlib import contextmanager

log = logging.getLogger(__name__)

_request = threading.local()


def within_budget(seconds: float) -> float:
    """`seconds`, or less if the current request's budget runs out sooner."""
    until = getattr(_request, "until", None)
    return seconds if until is None else max(0.0, min(seconds, until - time.monotonic()))


class RequestDeadlineMiddleware:
    """Gives each request a budget for all its database waits (settings.DB_REQUEST_BUDGET)."""

    def __init__(self, get_response):
        from django.conf import settings

        self.get_response = get_response
        self.budget = settings.DB_REQUEST_BUDGET

    def __call__(self, request):
        _request.until = time.monotonic() + self.budget
        try:
            return self.get_response(request)
        finally:
            _request.until = None


class Watchdog:
    def __init__(self, tick: float = 0.05):
        self._tick = tick
        self._lock = threading.Lock()
        self._in_flight: dict[int, tuple[float, int]] = {}  # token -> (deadline, socket fd)
        self._tokens = itertools.count()
        self._thread: threading.Thread | None = None

    @contextmanager
    def deadline(self, conn, seconds: float):
        """Cuts `conn` (a psycopg connection) if the block takes longer than `seconds`
        (or than what is left of the request's budget)."""
        fd = conn.pgconn.socket if conn is not None and not conn.closed else -1
        if fd < 0:
            yield
            return
        token = next(self._tokens)
        with self._lock:
            self._in_flight[token] = (time.monotonic() + within_budget(seconds), fd)
            if self._thread is None:  # started lazily: gunicorn forks its workers first
                self._thread = threading.Thread(target=self._watch, name="db-watchdog", daemon=True)
                self._thread.start()
        try:
            yield
        finally:
            with self._lock:
                self._in_flight.pop(token, None)

    def _watch(self):
        while True:
            time.sleep(self._tick)
            now = time.monotonic()
            with self._lock:
                # Under the lock, a watched fd still belongs to its connection:
                # the owner removes its entry before it can close the socket.
                for token, (deadline, fd) in list(self._in_flight.items()):
                    if deadline <= now:
                        del self._in_flight[token]
                        _shut_down(fd)


def _shut_down(fd: int):
    log.warning("database round trip passed its deadline; closing the connection")
    sock = socket.socket(fileno=os.dup(fd))  # a duplicate: closing it leaves libpq's fd alone
    try:
        sock.shutdown(socket.SHUT_RDWR)  # acts on the connection itself, so libpq sees EOF
    except OSError:
        pass
    finally:
        sock.close()


watchdog = Watchdog()

