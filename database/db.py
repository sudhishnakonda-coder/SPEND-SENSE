"""
database/db.py
--------------
Handles database connectivity and initialization for SpendSense.

Supports two backends transparently behind the same `get_db()` interface:
  1. PostgreSQL (when `DATABASE_URL` / `POSTGRES_URL` is configured) — required
     for persistent cloud storage on serverless/ephemeral hosts like Vercel or Render.
  2. SQLite (default when no `DATABASE_URL` is set, and in unit tests).
"""

import os
import re
import sqlite3
import click
from flask import g, current_app

_INSERT_EXPENSES_RE = re.compile(
    r"^\s*INSERT\s+INTO\s+expenses\b", re.IGNORECASE
)


def _translate_placeholders(sql):
    """Replace SQLite `?` placeholders with PostgreSQL `%s` outside single-quoted literals."""
    out = []
    in_quote = False
    i = 0
    while i < len(sql):
        ch = sql[i]
        if ch == "'":
            out.append(ch)
            # Handle escaped single quotes '' inside SQL string literals.
            if in_quote and i + 1 < len(sql) and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_quote = not in_quote
        elif ch == "?" and not in_quote:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


class _PostgresCursorWrapper:
    """Expose a sqlite3.Cursor-compatible interface over a psycopg cursor."""

    def __init__(self, cursor, lastrowid=None):
        self._cursor = cursor
        self.lastrowid = lastrowid
        self.rowcount = cursor.rowcount

    def fetchone(self):
        return self._cursor.fetchone()

    def fetchall(self):
        return self._cursor.fetchall()


class _PostgresConnectionWrapper:
    """Wrap a psycopg connection so existing SQLite-style callers work unchanged."""

    def __init__(self, conn):
        self._conn = conn

    def execute(self, sql, params=()):
        pg_sql = _translate_placeholders(sql).strip()
        is_insert_expenses = bool(_INSERT_EXPENSES_RE.match(pg_sql))
        if is_insert_expenses and "returning" not in pg_sql.lower():
            pg_sql = pg_sql.rstrip(";") + " RETURNING id"

        cur = self._conn.cursor()
        cur.execute(pg_sql, tuple(params) if params is not None else ())
        lastrowid = None
        if is_insert_expenses:
            row = cur.fetchone()
            if row is not None:
                lastrowid = row["id"]
        return _PostgresCursorWrapper(cur, lastrowid=lastrowid)

    def executescript(self, sql):
        with self._conn.cursor() as cur:
            cur.execute(sql)

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()

    def close(self):
        self._conn.close()


def get_db():
    """
    Return the database connection for the current application context.

    The connection is stored on Flask's `g` object so one connection is reused
    within a single HTTP request and automatically closed on teardown.
    """
    if "db" not in g:
        db_url = current_app.config.get("DATABASE_URL")
        if db_url:
            import psycopg
            from psycopg.rows import dict_row

            conn = psycopg.connect(db_url, row_factory=dict_row)
            g.db = _PostgresConnectionWrapper(conn)
        else:
            g.db = sqlite3.connect(
                current_app.config["DATABASE"],
                detect_types=sqlite3.PARSE_DECLTYPES,
            )
            # Return rows as dict-like objects so columns can be accessed by name.
            g.db.row_factory = sqlite3.Row

    return g.db


def close_db(error=None):
    """Pop the database connection from `g` and close it."""
    db = g.pop("db", None)
    if db is not None:
        if error is not None:
            try:
                db.rollback()
            except Exception:
                pass
        db.close()


def init_db():
    """
    Execute the appropriate schema script against the current database.

    Both schema scripts use CREATE TABLE IF NOT EXISTS, so calling this on an
    existing database with data is completely safe.
    """
    db = get_db()
    schema_file = "schema_pg.sql" if current_app.config.get("DATABASE_URL") else "schema.sql"
    schema_path = os.path.join(os.path.dirname(__file__), schema_file)
    with open(schema_path, "r", encoding="utf-8") as f:
        db.executescript(f.read())
    db.commit()


def init_app(app):
    """
    Register database helpers with a Flask application instance.
    """
    if not app.config.get("DATABASE_URL") and os.path.dirname(app.config["DATABASE"]):
        os.makedirs(os.path.dirname(app.config["DATABASE"]), exist_ok=True)

    app.teardown_appcontext(close_db)

    @app.cli.command("init-db")
    def init_db_command():
        """Create the database tables (safe to run on an existing database)."""
        with app.app_context():
            init_db()
        click.echo("Database initialised successfully.")
