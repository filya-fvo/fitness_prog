"""Actual server registration, authentication and safe sync boundaries."""

import uuid
from datetime import date, timedelta
from pathlib import Path
import httpx
import pytest
from sqlalchemy.exc import DBAPIError
from app.main import app
from app.deps import get_current_user
from app.models.user import User
from app.routers import android_sync
from app.schemas.android_sync import Operation
from tests.test_telegram_link import database as database


@pytest.mark.asyncio
async def test_android_sync_requires_existing_account_session():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        for method, path in (("GET", "/android-sync/v1/pull"), ("POST", "/android-sync/v1/push")):
            response = await client.request(method, path, json={} if method == "POST" else None)
            assert response.status_code in (401, 403), response.text
    assert "post" in app.openapi()["paths"]["/android-sync/v1/push"]
    assert "get" in app.openapi()["paths"]["/android-sync/v1/pull"]


@pytest.mark.asyncio
async def test_android_sync_rejects_invalid_cursor_and_oversized_page_without_database():
    app.dependency_overrides[get_current_user] = lambda: User(id=uuid.uuid4())
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            for params in (
                {"cursor": -1},
                {"cursor": 9223372036854775808},
                {"limit": 101},
                {"limit": 0},
            ):
                assert (await client.get("/android-sync/v1/pull", params=params)).status_code == 422
    finally:
        app.dependency_overrides.pop(get_current_user, None)


@pytest.mark.asyncio
async def test_android_sync_database_failure_returns_safe_retry_message(monkeypatch):
    async def unavailable(*args):
        raise DBAPIError("SQL secret", {"private": "value"}, Exception("private failure"))

    monkeypatch.setattr(android_sync.sync_service, "pull", unavailable)
    app.dependency_overrides[get_current_user] = lambda: User(id=uuid.uuid4())
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            response = await client.get("/android-sync/v1/pull")
        assert response.status_code == 503
        assert response.json() == {"detail": "Синхронизация временно недоступна. Повторите позже."}
    finally:
        app.dependency_overrides.pop(get_current_user, None)


@pytest.mark.asyncio
async def test_large_product_snapshot_stays_below_asyncpg_bind_limit(monkeypatch):
    from sqlalchemy.dialects.postgresql import dialect
    from app.services.android_sync import snapshot as module

    class EmptyRows:
        def unique(self):
            return self

        def all(self):
            return []

    class Session:
        async def scalars(self, query):
            if "nutrition_products" in str(query):
                count = len(
                    query.compile(
                        dialect=dialect(), compile_kwargs={"render_postcompile": True}
                    ).params
                )
                assert count <= 1000, f"Unbounded product IN query: {count} arguments"
            return EmptyRows()

    sizes = []

    async def personal(session, *, user_id, product_ids):
        assert len(product_ids) <= 1000
        sizes.append(len(product_ids))
        return {}

    monkeypatch.setattr(module.nutrition_corrections, "personal_values_map", personal)
    identifiers = {str(uuid.uuid4()) for _ in range(32768)}
    assert await module.snapshot(Session(), User(id=uuid.uuid4()), identifiers) == {}
    assert sum(sizes) == len(identifiers)


@pytest.mark.asyncio
async def test_android_receipt_can_confirm_completion_without_exposing_history(database, monkeypatch):
    _, owner, other, factory = database
    engine = factory.kw["bind"]
    migration = Path(__file__).resolve().parents[2] / "supabase/migrations/20261008000053_android_sync.sql"
    async with engine.begin() as connection:
        raw = await connection.get_raw_connection()
        await raw.driver_connection.execute(migration.read_text(encoding="utf-8"))

    local_day = date(2026, 11, 29)
    monkeypatch.setattr(android_sync, "engine", engine)
    monkeypatch.setattr(android_sync.sync_service, "user_local_day", lambda _user: local_day)
    app.dependency_overrides[get_current_user] = lambda: owner
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            path = "/android-sync/v1/push"
            created = Operation(
                id=uuid.uuid4(), owner=owner.id, kind="workout", entityId=str(uuid.uuid4()),
                action="create", body={"scheduled_date": local_day.isoformat(), "exercise_ids": []}, createdAt=1,
            )
            creation = await client.post(path, json=created.model_dump(mode="json"))
            assert creation.status_code == 200, creation.text
            workout = creation.json()["entity"]
            completed = Operation(
                id=uuid.uuid4(), owner=owner.id, kind="workout", entityId=workout["id"],
                action="complete", body={"rpe": 7}, baseRevision=workout["revision"], createdAt=2,
            )
            enabled = {"accept_receipt_only": "true"}
            first = await client.post(path, params=enabled, json=completed.model_dump(mode="json"))
            assert first.status_code == 200 and first.json()["entity"]["data"]["status"] == "completed"

            local_day += timedelta(days=1)
            legacy = await client.post(path, json=completed.model_dump(mode="json"))
            assert legacy.status_code == 403
            retry = await client.post(path, params=enabled, json=completed.model_dump(mode="json"))
            assert retry.status_code == 200, retry.text
            assert retry.json() == {"operationId": str(completed.id), "acceptedOnly": True}
            feed = await client.get("/android-sync/v1/pull")
            assert feed.status_code == 200, feed.text
            archived = [item for item in feed.json()["changes"] if item["id"] == workout["id"]]
            assert len(archived) == 1
            assert archived[0]["deleted"] and archived[0]["unavailable"] and archived[0]["data"] == {}

            replaced = completed.model_copy(update={"body": {"rpe": 10}})
            changed = await client.post(path, params=enabled, json=replaced.model_dump(mode="json"))
            assert changed.status_code == 409
            fresh = completed.model_copy(update={"id": uuid.uuid4()})
            denied = await client.post(path, params=enabled, json=fresh.model_dump(mode="json"))
            assert denied.status_code == 403
            assert denied.json()["detail"]["code"] == "completion_unconfirmed"
            app.dependency_overrides[get_current_user] = lambda: other
            wrong_owner = await client.post(path, params=enabled, json=completed.model_dump(mode="json"))
            assert wrong_owner.status_code == 403
    finally:
        app.dependency_overrides.pop(get_current_user, None)
