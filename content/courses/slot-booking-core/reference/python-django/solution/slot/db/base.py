"""Django's PostgreSQL backend with deadlines (stage 9).

Django loads `<ENGINE>.base.DatabaseWrapper`; subclassing the built-in backend
is the documented way to change how it talks to the database. Two additions:

1. A deadline on every round trip. Queries (including BEGIN and savepoints,
   which psycopg sends as part of a query) pass through an execute wrapper, and
   COMMIT and ROLLBACK through commit() and rollback(). Each is watched by the
   watchdog in slot/deadline.py.

2. Only working connections are handed out. A connection can die while it sits
   idle in the pool (here: the proxy drops every connection when the database
   recovers), and nothing notices until it is used. Like HikariCP, a connection
   that has been idle for more than 0.5 s is tested with one empty round trip
   before use; a dead one goes back to the pool, which replaces it, and the next
   is tried at once. (psycopg_pool's own `check` option pauses for up to a second
   after each failed check, and its pool timeout does not bound the check.)

Every wait here also stops when the request's database budget runs out.
"""

import time

import psycopg
from django.conf import settings
from django.db.backends.postgresql import base
from psycopg import IsolationLevel

from slot.deadline import watchdog, within_budget

IDLE_BEFORE_CHECK_S = 0.5
CHECK_TIMEOUT_S = 0.5


class DatabaseWrapper(base.DatabaseWrapper):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.execute_wrappers.append(self._query_deadline)

    # ---- 1. a deadline on every round trip ----

    def _deadline(self):
        return watchdog.deadline(self.connection, settings.DB_ROUND_TRIP_TIMEOUT)

    def _query_deadline(self, execute, sql, params, many, context):
        with self._deadline():
            return execute(sql, params, many, context)

    def commit(self):
        if self.connection is None:
            return super().commit()
        with self._deadline():
            return super().commit()

    def rollback(self):
        if self.connection is None:
            return super().rollback()
        with self._deadline():
            return super().rollback()

    # ---- 2. only working connections ----

    def get_new_connection(self, conn_params):
        if self.pool is None:
            return super().get_new_connection(conn_params)
        self.isolation_level = IsolationLevel.READ_COMMITTED  # as Django's own version records it
        self.pool.open()
        give_up = time.monotonic() + within_budget(self.pool.timeout)
        while True:
            conn = self.pool.getconn(timeout=give_up - time.monotonic())  # PoolTimeout once time is up
            if _works(conn, give_up):
                return conn
            self.pool.putconn(conn)  # broken: the pool discards it and opens a replacement

    def close(self):
        if self.connection is not None:
            self.connection.idle_since = time.monotonic()  # it goes back to the pool now
        super().close()

    def _configure_connection(self, connection):
        # The pool calls this once for each connection it opens: a brand-new
        # connection counts as just used, so its first borrow skips the check.
        connection.idle_since = time.monotonic()
        return super()._configure_connection(connection)


def _works(conn, give_up: float) -> bool:
    if time.monotonic() - getattr(conn, "idle_since", 0.0) < IDLE_BEFORE_CHECK_S:
        return True
    try:
        with watchdog.deadline(conn, max(0.05, min(CHECK_TIMEOUT_S, give_up - time.monotonic()))):
            conn.execute("")
        return True
    except psycopg.Error:
        return False
