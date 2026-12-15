"""Delete the authenticated user's account and private application data."""

from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.admin_broadcast import AdminBroadcastDelivery
from app.models.android_login import AndroidLogin
from app.models.android_sync import AndroidSyncCursor, AndroidSyncEntity, AndroidSyncEvent, AndroidSyncReceipt
from app.models.email_otp import EmailOtpCode
from app.models.global_competition import GlobalCompetitionParticipant
from app.models.invite import Invite, InviteLookupAttempt, InviteRedemption, ReferralAttribution
from app.models.nutrition_correction import NutritionCorrection
from app.models.nutrition_personal_value import NutritionPersonalValue
from app.models.program import Program
from app.models.release_notice import ReleaseNoticeReceipt
from app.models.social import Friendship
from app.models.supplement_intake import SupplementIntake, WebPushSubscription
from app.models.support import SupportMessage, SupportTicket
from app.models.user import User
from app.models.user_entitlement import UserEntitlement
from app.models.user_exercise_note import UserExerciseNote
from app.models.user_exercise_pin import UserExercisePin
from app.models.user_program_day_override import UserProgramDayOverride
from app.models.workout import Workout
from app.models.workout_plan_override import WorkoutPlanOverride
from app.services.account_data import delete_user_owned_rows
from app.services.account_merge import confirmed_merge_sources


async def delete_own_account(session: AsyncSession, user: User, expected_owner: UUID) -> list[UUID]:
    if user.id != expected_owner:
        raise HTTPException(409, "Аккаунт изменился. Откройте настройки снова.")
    owner = await session.scalar(
        select(User).where(User.id == expected_owner, User.is_deleted.is_(False))
        .with_for_update().execution_options(populate_existing=True)
    )
    if owner is None:
        raise HTTPException(401, "Пользователь не найден")

    account_ids = {owner.id}
    pending = [owner.id]
    while pending:
        sources = set(await confirmed_merge_sources(session, pending.pop())) - account_ids
        account_ids.update(sources)
        pending.extend(sources)

    for account_id in sorted(account_ids):
        await delete_user_owned_rows(session, account_id)

    linked_logins = AndroidLogin.owner_user_id.in_(account_ids)
    if owner.telegram_id is not None:
        linked_logins = or_(linked_logins, AndroidLogin.telegram_id == owner.telegram_id)
    await session.execute(delete(AndroidLogin).where(linked_logins))
    if owner.auth_email:
        await session.execute(delete(EmailOtpCode).where(func.lower(EmailOtpCode.email) == owner.auth_email.lower()))

    # Preserve other owners' workouts even if they reference one of these programs.
    own_programs = select(Program.id).where(Program.owner_id.in_(account_ids))
    await session.execute(update(Workout).where(Workout.program_id.in_(own_programs)).values(program_id=None))
    await session.execute(delete(Program).where(Program.owner_id.in_(account_ids)))

    own_invites = select(Invite.id).where(Invite.inviter_user_id.in_(account_ids))
    await session.execute(delete(ReferralAttribution).where(or_(
        ReferralAttribution.invite_id.in_(own_invites),
        ReferralAttribution.referred_user_id.in_(account_ids),
    )))
    await session.execute(delete(Invite).where(Invite.inviter_user_id.in_(account_ids)))
    await session.execute(delete(Friendship).where(or_(
        Friendship.user_low_id.in_(account_ids), Friendship.user_high_id.in_(account_ids),
    )))
    await session.execute(delete(SupportTicket).where(SupportTicket.user_id.in_(account_ids)))
    await session.execute(update(SupportMessage).where(
        SupportMessage.author_user_id.in_(account_ids),
    ).values(author_user_id=None))

    for model in (
        SupplementIntake, WebPushSubscription, NutritionPersonalValue, NutritionCorrection,
        UserExerciseNote, UserExercisePin, UserProgramDayOverride, WorkoutPlanOverride,
        GlobalCompetitionParticipant, InviteRedemption, InviteLookupAttempt,
        AndroidSyncEvent, AndroidSyncEntity, AndroidSyncReceipt, AndroidSyncCursor,
    ):
        await session.execute(delete(model).where(model.user_id.in_(account_ids)))

    # Keep accounting and audit references. Release notices carry no contact address.
    now = datetime.now(UTC)
    await session.execute(update(UserEntitlement).where(
        UserEntitlement.user_id.in_(account_ids), UserEntitlement.revoked_at.is_(None),
    ).values(revoked_at=now))
    await session.execute(update(ReleaseNoticeReceipt).where(
        ReleaseNoticeReceipt.user_id.in_(account_ids),
        ReleaseNoticeReceipt.status.in_(("pending", "awaiting_open")),
    ).values(status="skipped", error_code="user_unavailable"))
    await session.execute(update(AdminBroadcastDelivery).where(
        AdminBroadcastDelivery.user_id.in_(account_ids),
        AdminBroadcastDelivery.status.in_(("pending", "sending")),
    ).values(status="skipped", error_code="user_unavailable"))
    await session.execute(update(AdminBroadcastDelivery).where(
        AdminBroadcastDelivery.user_id.in_(account_ids),
    ).values(telegram_id=0))
    await session.execute(update(User).where(User.id.in_(account_ids)).values(
        is_deleted=True, telegram_id=None, auth_email=None, username=None,
        anthropometry={}, goals={"deleted_at": now.isoformat(), "deleted_by_self": True},
        stars_balance=0, subscription_status="free", merged_into_user_id=None,
    ))
    await session.commit()
    return sorted(account_ids)
