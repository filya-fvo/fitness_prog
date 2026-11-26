"""Authentication routes: Telegram initData / email OTP -> JWT."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from loguru import logger
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings, get_settings
from app.core.database import get_db
from app.core.security import InitDataError
from app.deps import get_current_user
from app.models.user import User
from app.schemas.auth import (
    AuthUserResponse,
    EmailAuthResponse,
    EmailLinkResponse,
    EmailOtpRequest,
    EmailOtpRequestResponse,
    EmailOtpVerifyRequest,
    TelegramAuthRequest,
    TelegramAuthResponse,
    TelegramBrowserAuthRequest,
    TelegramBrowserLoginConfig,
)
from app.schemas.subscription import SubscriptionState
from app.schemas.user import UserProfileResponse
from app.services.account_merge import MERGE_PREFERENCE_KEY, confirmed_merge_sources
from app.services.auth_service import authenticate_telegram, authenticate_telegram_browser
from app.services.local_test_auth import login_local_test_user
from app.services.email_auth_service import (
    request_link_code,
    request_login_code,
    verify_link_code,
    verify_login_code,
)
from app.services.user_service import to_profile
from app.services.legal_consent import get_legal_status
from app.services.telegram_browser_auth import (
    TelegramBrowserAuthError,
    TelegramBrowserAuthUnavailable,
    create_login_nonce,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _is_loopback(request: Request) -> bool:
    return request.client is not None and request.client.host in {"127.0.0.1", "::1"}


async def _user_response(
    session: AsyncSession, profile: UserProfileResponse
) -> AuthUserResponse:
    merged_ids = await confirmed_merge_sources(session, profile.id) if profile.telegram_id is not None else []
    preference = profile.goals.get(MERGE_PREFERENCE_KEY)
    return AuthUserResponse(
        id=profile.id,
        telegram_id=profile.telegram_id,
        username=profile.username,
        auth_email=getattr(profile, "auth_email", None),
        subscription=profile.subscription,
        subscription_status=profile.subscription_status,
        onboarding_completed=profile.onboarding_completed,
        legal_status=profile.legal_status,
        merged_from_user_ids=merged_ids,
        last_merge_preference=preference if merged_ids and preference in ("email", "telegram") else None,
    )


@router.post("/local-test-user", response_model=TelegramAuthResponse, include_in_schema=False)
async def auth_local_test_user(
    request: Request,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TelegramAuthResponse:
    """Manual QA entrypoint; deliberately invisible outside local development."""
    if settings.environment != "development" or not _is_loopback(request):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Не найдено")
    user, token = await login_local_test_user(session, settings)
    goals = user.goals if isinstance(user.goals, dict) else {}
    return TelegramAuthResponse(
        access_token=token,
        expires_in_days=settings.jwt_expire_days,
        user=AuthUserResponse(
            id=user.id,
            telegram_id=None,
            username=user.username,
            auth_email=user.auth_email,
            subscription=SubscriptionState(tier="free", active=False),
            subscription_status="free",
            onboarding_completed=bool(goals.get("onboarding_completed")),
            legal_status=await get_legal_status(session, user.id),
        ),
    )


@router.post(
    "/telegram",
    response_model=TelegramAuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Validate Telegram initData and issue JWT",
)
async def auth_telegram(
    body: TelegramAuthRequest,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TelegramAuthResponse:
    """POST /auth/telegram — TZ §8 + API contract."""
    try:
        user, token = await authenticate_telegram(session, body.init_data, settings)
    except InitDataError as exc:
        logger.warning("initData_validation_failed detail={}", str(exc))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Не удалось подтвердить данные авторизации Telegram",
        ) from exc

    profile = await to_profile(session, user)
    logger.info("auth_ok telegram_id={} user_id={}", profile.telegram_id, profile.id)
    return TelegramAuthResponse(
        access_token=token,
        expires_in_days=settings.jwt_expire_days,
        user=await _user_response(session, profile),
    )


@router.get(
    "/telegram/browser/config",
    response_model=TelegramBrowserLoginConfig,
    summary="Get public Telegram Login configuration and a short-lived nonce",
)
async def auth_telegram_browser_config(
    settings: Settings = Depends(get_settings),
) -> TelegramBrowserLoginConfig:
    client_id = settings.effective_telegram_login_client_id
    if client_id is None:
        return TelegramBrowserLoginConfig(enabled=False)
    return TelegramBrowserLoginConfig(
        enabled=True,
        client_id=int(client_id),
        nonce=create_login_nonce(settings),
    )


@router.post(
    "/telegram/browser",
    response_model=TelegramAuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Validate Telegram OIDC id_token and issue JWT",
)
async def auth_telegram_browser(
    body: TelegramBrowserAuthRequest,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> TelegramAuthResponse:
    try:
        user, token = await authenticate_telegram_browser(
            session,
            body.id_token,
            body.nonce,
            settings,
        )
    except TelegramBrowserAuthError as exc:
        logger.warning("telegram_browser_auth_rejected reason={}", str(exc))
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Не удалось подтвердить вход через Telegram",
        ) from exc
    except TelegramBrowserAuthUnavailable as exc:
        logger.warning("telegram_browser_auth_unavailable err_type={}", type(exc).__name__)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Вход через Telegram временно недоступен",
        ) from exc
    profile = await to_profile(session, user)
    logger.info("telegram_browser_auth_ok telegram_id={} user_id={}", profile.telegram_id, profile.id)
    return TelegramAuthResponse(
        access_token=token,
        expires_in_days=settings.jwt_expire_days,
        user=await _user_response(session, profile),
    )


@router.post(
    "/email/request-code",
    response_model=EmailOtpRequestResponse,
    status_code=status.HTTP_200_OK,
    summary="Request email OTP for browser login",
)
async def auth_email_request_code(
    body: EmailOtpRequest,
    request: Request,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> EmailOtpRequestResponse:
    ip = request.client.host if request.client else None
    result = await request_login_code(
        session,
        email_raw=str(body.email),
        settings=settings,
        request_ip=ip,
    )
    return EmailOtpRequestResponse(**result)


@router.post(
    "/email/verify",
    response_model=EmailAuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Verify email OTP and issue JWT",
)
async def auth_email_verify(
    body: EmailOtpVerifyRequest,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> EmailAuthResponse:
    user, token = await verify_login_code(
        session,
        email_raw=str(body.email),
        code_raw=body.code,
        settings=settings,
    )
    profile = await to_profile(session, user)
    return EmailAuthResponse(
        access_token=token,
        expires_in_days=settings.jwt_expire_days,
        user=await _user_response(session, profile),
    )


@router.post(
    "/email/link/request-code",
    response_model=EmailOtpRequestResponse,
    status_code=status.HTTP_200_OK,
    summary="Request OTP to link email to current account",
)
async def auth_email_link_request_code(
    body: EmailOtpRequest,
    request: Request,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
    user: User = Depends(get_current_user),
) -> EmailOtpRequestResponse:
    ip = request.client.host if request.client else None
    result = await request_link_code(
        session,
        user=user,
        email_raw=str(body.email),
        settings=settings,
        request_ip=ip,
    )
    return EmailOtpRequestResponse(**result)


@router.post(
    "/email/link/verify",
    response_model=EmailLinkResponse,
    status_code=status.HTTP_200_OK,
    summary="Verify OTP and attach email to current account",
)
async def auth_email_link_verify(
    body: EmailOtpVerifyRequest,
    session: AsyncSession = Depends(get_db),
    settings: Settings = Depends(get_settings),
    user: User = Depends(get_current_user),
) -> EmailLinkResponse:
    result = await verify_link_code(
        session,
        user=user,
        email_raw=str(body.email),
        code_raw=body.code,
        settings=settings,
        merge_preference=body.merge_preference,
    )
    if result.merge_required:
        return EmailLinkResponse(
            ok=True,
            message="Найдены два аккаунта. Выберите, какие данные профиля считать основными.",
            merge_required=True,
            merge_preview=result.preview,
        )
    if result.user is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Не удалось объединить аккаунты")
    profile = await to_profile(session, result.user)
    return EmailLinkResponse(
        ok=True,
        message=(
            "Аккаунты объединены. История из почты и Telegram сохранена."
            if result.merged_from_user_ids
            else "Почта привязана. Теперь можно входить через неё в браузере."
        ),
        user=await _user_response(session, profile),
    )
