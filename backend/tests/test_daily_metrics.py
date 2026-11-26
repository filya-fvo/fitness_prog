from __future__ import annotations

import asyncio
import os
import uuid
from datetime import date

import pytest
import pytest_asyncio
from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.models.daily_metric import DailyMetric
from app.models.user import User
from app.schemas.daily_metrics import DailyMetricResponse, DailyMetricUpdate
from app.services.daily_metrics import get_for_day, save_for_day


class FakeSession:
    def __init__(self, owner_id: uuid.UUID) -> None:
        self.owner_id = owner_id
        self.row: DailyMetric | None = None
        self.added: DailyMetric | None = None

    async def scalar(self, query):
        if query.column_descriptions[0]["entity"] is User:
            return self.owner_id
        return self.row

    def add(self, row: DailyMetric) -> None:
        self.added = row
        self.row = row
        if row.id is None:
            row.id = uuid.uuid4()

    async def flush(self) -> None:
        return None

    async def commit(self) -> None:
        return None

    async def refresh(self, _row: DailyMetric) -> None:
        return None


def test_daily_metric_schema_rejects_impossible_values() -> None:
    with pytest.raises(ValidationError):
        DailyMetricUpdate(sleep_minutes=1500)
    with pytest.raises(ValidationError):
        DailyMetricUpdate(steps=-1)
    with pytest.raises(ValidationError):
        DailyMetricUpdate()
    with pytest.raises(ValidationError):
        DailyMetricUpdate(weight_kg=82)
    with pytest.raises(ValidationError):
        DailyMetricUpdate(cycle_readiness="unknown")
    legacy = DailyMetricUpdate(weight_kg=82, steps=5000)
    assert legacy.steps == 5000
    assert DailyMetricResponse(date=date(2026, 8, 27)).model_dump()["weight_kg"] is None


@pytest.mark.asyncio
async def test_save_daily_metrics_sets_and_clears_manual_source() -> None:
    user = User(id=uuid.uuid4(), anthropometry={}, goals={})
    session = FakeSession(user.id)
    row = await save_for_day(
        session,  # type: ignore[arg-type]
        user,
        date(2026, 8, 15),
        DailyMetricUpdate(sleep_minutes=450, steps=9000, cycle_readiness="reduce"),
    )
    assert row.sleep_minutes == 450
    assert row.steps == 9000
    assert row.cycle_readiness == "reduce"
    assert row.sources == {
        "sleep_minutes": "manual",
        "steps": "manual",
        "cycle_readiness": "manual",
    }

    row = await save_for_day(
        session,  # type: ignore[arg-type]
        user,
        date(2026, 8, 15),
        DailyMetricUpdate(steps=None, cycle_readiness=None),
    )
    assert row.sleep_minutes == 450
    assert row.steps is None
    assert row.cycle_readiness is None
    assert row.sources == {"sleep_minutes": "manual"}
    assert not hasattr(row, "weight_kg")


@pytest_asyncio.fixture
async def metrics_database():
    url = os.environ.get("DAILY_METRICS_TEST_URL")
    if not url:
        pytest.skip("DAILY_METRICS_TEST_URL required for isolated PostgreSQL checks")
    parsed = make_url(url)
    assert parsed.host == "127.0.0.1" and parsed.database == "filfit_metrics_test"
    schema = "daily_metrics_test_" + uuid.uuid4().hex
    admin = create_async_engine(url)
    async with admin.begin() as connection:
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
    try:
        async with engine.begin() as connection:
            await connection.execute(text("CREATE TYPE subscription_status AS ENUM ('free', 'pro_stars')"))
            await connection.run_sync(User.__table__.create)
            await connection.run_sync(DailyMetric.__table__.create)
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()
        async with admin.begin() as connection:
            await connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        await admin.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("initial_state", ["new", "active", "deleted"])
async def test_simultaneous_daily_metrics_saves_keep_both_field_sources(
    metrics_database, monkeypatch, initial_state,
):
    from app.routers.daily_metrics import put_daily_metrics

    day = date(2026, 11, 26)
    async with metrics_database() as first, metrics_database() as second, metrics_database() as observer:
        owner = User()
        first.add(owner)
        await first.flush()
        initial_row = None
        if initial_state != "new":
            initial_row = DailyMetric(
                user_id=owner.id, date=day, active_minutes=30,
                sources={"active_minutes": "manual"}, is_deleted=initial_state == "deleted",
            )
            first.add(initial_row)
        await first.commit()

        first_pid = await first.scalar(text("SELECT pg_backend_pid()"))
        second_pid = await second.scalar(text("SELECT pg_backend_pid()"))
        if initial_state == "active":
            stale_row = await second.get(DailyMetric, initial_row.id)
            assert stale_row is not None and stale_row.sleep_minutes is None
        flushed = asyncio.Event()
        release = asyncio.Event()
        commit = first.commit

        async def hold_commit():
            await first.flush()
            flushed.set()
            await release.wait()
            await commit()

        monkeypatch.setattr(first, "commit", hold_commit)
        pending = [asyncio.create_task(put_daily_metrics(DailyMetricUpdate(sleep_minutes=450), day, first, owner))]
        ready = asyncio.create_task(flushed.wait())
        try:
            done, _ = await asyncio.wait([ready, pending[0]], timeout=5, return_when=asyncio.FIRST_COMPLETED)
            if pending[0] in done:
                await pending[0]
            assert ready in done
            pending.append(asyncio.create_task(
                put_daily_metrics(DailyMetricUpdate(steps=9000), day, second, User(id=owner.id))
            ))
            async with asyncio.timeout(5):
                while first_pid not in await observer.scalar(
                    text("SELECT pg_blocking_pids(:pid)"), {"pid": second_pid}
                ):
                    await asyncio.sleep(0.01)
        finally:
            ready.cancel()
            release.set()
            outcomes = await asyncio.gather(*pending, return_exceptions=True)

        assert all(isinstance(outcome, DailyMetricResponse) for outcome in outcomes), outcomes
        persisted = await get_for_day(observer, owner, day)
        sources = {"sleep_minutes": "manual", "steps": "manual"}
        if initial_state == "active":
            sources["active_minutes"] = "manual"
        assert persisted is not None
        assert persisted.sleep_minutes == 450 and persisted.steps == 9000
        assert persisted.active_minutes == (30 if initial_state == "active" else None)
        assert persisted.sources == sources
        if initial_row is not None:
            assert persisted.id == initial_row.id
