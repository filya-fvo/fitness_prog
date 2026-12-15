"""Current-user profile, diary export and account deletion routes."""

from __future__ import annotations

from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.deps import get_current_user
from app.models.user import User
from app.schemas.user import DeletedAccount, DeleteOwnAccount, UserProfileResponse, UserProfileUpdate
from app.services import account_deletion, diary_export, user_service

router = APIRouter(prefix="/users", tags=["users"])


@router.post("/me/delete", response_model=DeletedAccount)
async def delete_me(
    body: DeleteOwnAccount,
    response: Response,
    session: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> DeletedAccount:
    removed = await account_deletion.delete_own_account(session, user, body.expected_owner)
    response.headers["Cache-Control"] = "no-store"
    return DeletedAccount(removed_owner_ids=removed)


@router.get("/me/diary-export/{kind}", response_class=Response)
async def export_my_diary(
    kind: Literal["workouts", "measurements"],
    start: date,
    end: date,
    session: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    if not 0 <= (end - start).days < 366:
        raise HTTPException(status_code=422, detail="Выберите период не длиннее 366 дней")
    export = diary_export.workouts_csv if kind == "workouts" else diary_export.measurements_csv
    return Response(
        content=await export(session, user, start, end),
        media_type="text/csv",
        headers={
            "Cache-Control": "no-store",
            "Content-Disposition": f'attachment; filename="filfit-{kind}-{start}-{end}.csv"',
        },
    )


@router.get("/me", response_model=UserProfileResponse)
async def get_me(
    session: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserProfileResponse:
    return await user_service.to_profile(session, user)


@router.put("/me", response_model=UserProfileResponse)
async def update_me(
    body: UserProfileUpdate,
    session: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserProfileResponse:
    updated = await user_service.update_profile(session, user, body)
    return await user_service.to_profile(session, updated)
