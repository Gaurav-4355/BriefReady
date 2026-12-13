"""Shared pytest fixtures configuring an isolated in-memory SQLite database."""

import pytest

from app import db as app_db
from app import main
from app.db_models import Base


@pytest.fixture(autouse=True)
def isolated_in_memory_db():
    """Use a fresh in-memory SQLite database for every test."""
    app_db.configure_engine("sqlite:///:memory:")
    Base.metadata.create_all(bind=app_db.engine)
    main.limiter.enabled = False
    yield
    Base.metadata.drop_all(bind=app_db.engine)
