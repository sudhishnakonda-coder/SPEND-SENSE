"""
config.py
---------
Central configuration for SpendSense.
All environment-specific settings live here so no other file
needs to hard-code paths or secret values.
"""

import os

# Absolute path to the project root (the folder that contains this file)
BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# ── Database ──────────────────────────────────────────────────────────────────
# Optional PostgreSQL connection string for persistent cloud deployments
# (e.g. Vercel, Render, Neon, Supabase).  When unset, SpendSense uses SQLite.
def _resolve_database_url():
    """Return a normalized PostgreSQL URL from environment variables, if set."""
    url = (
        os.environ.get("DATABASE_URL")
        or os.environ.get("POSTGRES_URL")
        or os.environ.get("POSTGRES_PRISMA_URL")
        or ""
    ).strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url or None


DATABASE_URL = _resolve_database_url()

# The production SQLite file is stored inside a `data/` sub-directory locally,
# or `/tmp` when deployed on serverless environments like Vercel (where root filesystem is read-only).
DEFAULT_DATA_DIR = "/tmp" if os.environ.get("VERCEL") == "1" else os.path.join(BASE_DIR, "data")
DATA_DIR = os.environ.get("DATA_DIR", DEFAULT_DATA_DIR)
DATABASE_PATH = os.environ.get("DATABASE_PATH", os.path.join(DATA_DIR, "spendsense.db"))

# Separate database used only during automated tests.
# Tests import this path and pass it to the app factory so real data is
# never touched.
TEST_DATABASE_PATH = os.path.join(DATA_DIR, "spendsense_test.db")

# ── Flask ─────────────────────────────────────────────────────────────────────
# SECRET_KEY is required by Flask for session signing.
# In production set the environment variable; the fallback is only for local
# development.
SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-key-change-in-production")

# Set DEBUG = False before deploying to any public server.
DEBUG = os.environ.get("FLASK_DEBUG", "true").lower() == "true"

# ── Application constants ─────────────────────────────────────────────────────
# Warning thresholds (percentages) for budget utilisation alerts.
BUDGET_WARNING_THRESHOLD = 80   # amber / orange warning
BUDGET_DANGER_THRESHOLD  = 100  # red / exceeded

# Expense categories kept in one place so routes and templates stay in sync.
EXPENSE_CATEGORIES = [
    "Food",
    "Transport",
    "Education",
    "Shopping",
    "Entertainment",
    "Bills & Subscriptions",
    "Health & Personal Care",
    "Other",
]
