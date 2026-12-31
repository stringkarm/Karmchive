import uuid
from datetime import timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session, joinedload

from app.api.deps import AuthContext, get_client_ip, get_current_auth_context
from app.core.config import get_settings
from app.core.database import get_db
from app.core.email import email_service
from app.core.security import (
    create_2fa_challenge_token,
    create_access_token,
    decode_token,
    decrypt_secret,
    encrypt_secret,
    ensure_utc,
    generate_opaque_token,
    generate_qr_data_uri,
    generate_recovery_codes,
    generate_totp_secret,
    get_totp_provisioning_uri,
    hash_password,
    hash_token,
    normalize_recovery_code,
    parse_user_agent,
    utcnow,
    validate_password_strength,
    verify_password,
    verify_totp_code,
)
from app.models.user import (
    AuthToken,
    DEFAULT_DASHBOARD_WIDGETS,
    DEFAULT_NOTIFICATION_PREFERENCES,
    User,
    UserPreferences,
    UserProfile,
    UserSession,
)
from app.schemas.auth import (
    AuthTokenResponse,
    ForgotPasswordRequest,
    LoginRequest,
    MessageResponse,
    RefreshTokenRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SessionResponse,
    TwoFactorDisableRequest,
    TwoFactorEnableRequest,
    TwoFactorEnableResponse,
    TwoFactorLoginRequest,
    TwoFactorSetupResponse,
    VerifyEmailRequest,
)
from app.services.user_service import log_activity, serialize_user

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _issue_session_tokens(
    db: Session,
    user: User,
    request: Request,
) -> tuple[str, str, int, UserSession]:
    settings = get_settings()
    raw_refresh = generate_opaque_token(48)
    ua = request.headers.get("user-agent")
    device_name, device_type, browser, os_name = parse_user_agent(ua)
    now = utcnow()
    session = UserSession(
        user_id=user.id,
        refresh_token_hash=hash_token(raw_refresh),
        device_name=device_name,
        device_type=device_type,
        browser=browser,
        os=os_name,
        ip_address=get_client_ip(request),
        user_agent=(ua or "")[:512] or None,
        last_active_at=now,
        expires_at=now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
    )
    db.add(session)
    db.flush()

    access_token = create_access_token(user.id, session.id, user.role)
    expires_in = settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    return access_token, raw_refresh, expires_in, session


def _consume_recovery_code(user: User, candidate_code: str) -> bool:
    normalized = normalize_recovery_code(candidate_code)
    if not normalized:
        return False
    candidate_hash = hash_token(normalized)
    codes = [dict(entry) for entry in (user.recovery_codes_hashes or [])]
    for entry in codes:
        if not entry.get("used") and entry.get("hash") == candidate_hash:
            entry["used"] = True
            user.recovery_codes_hashes = codes
            return True
    return False


def _verify_second_factor(user: User, code: str) -> bool:
    if not user.totp_enabled or not user.totp_secret_encrypted:
        return False
    secret = decrypt_secret(user.totp_secret_encrypted)
    if verify_totp_code(secret, code):
        return True
    return _consume_recovery_code(user, code)


def _create_verification_token(db: Session, user: User) -> str:
    settings = get_settings()
    raw_token = generate_opaque_token(32)
    token_row = AuthToken(
        user_id=user.id,
        token_type="email_verification",
        token_hash=hash_token(raw_token),
        expires_at=utcnow() + timedelta(hours=settings.EMAIL_VERIFICATION_EXPIRE_HOURS),
    )
    db.add(token_row)
    return raw_token


@router.post("/register", response_model=AuthTokenResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)) -> AuthTokenResponse:
    settings = get_settings()
    normalized_email = payload.email.strip().lower()
    display_name = payload.display_name.strip()
    if not display_name:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Display name is required.")

    pw_errors = validate_password_strength(payload.password)
    if pw_errors:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=" ".join(pw_errors))

    existing = db.query(User.id).filter(User.email == normalized_email).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        )

    tz_name = settings.DEFAULT_TIMEZONE
    if payload.timezone:
        try:
            ZoneInfo(payload.timezone)
            tz_name = payload.timezone
        except ZoneInfoNotFoundError:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid timezone identifier.",
            )

    user = User(
        email=normalized_email,
        password_hash=hash_password(payload.password),
        role="user",
        is_active=True,
        email_verified=False,
        recovery_codes_hashes=[],
        storage_quota_bytes=settings.DEFAULT_STORAGE_QUOTA_BYTES,
        storage_used_bytes=0,
    )
    db.add(user)
    db.flush()

    profile = UserProfile(user_id=user.id, display_name=display_name)
    prefs = UserPreferences(
        user_id=user.id,
        timezone=tz_name,
        dashboard_widgets=[dict(w) for w in DEFAULT_DASHBOARD_WIDGETS],
        notification_preferences=dict(DEFAULT_NOTIFICATION_PREFERENCES),
    )
    db.add_all([profile, prefs])
    db.flush()

    verify_token = _create_verification_token(db, user)
    access_token, refresh_token, expires_in, _ = _issue_session_tokens(db, user, request)
    log_activity(
        db,
        user_id=user.id,
        action="account.registered",
        entity_type="user",
        entity_id=str(user.id),
        summary="Created your KARMCHIVE personal archive",
        ip_address=get_client_ip(request),
    )
    db.commit()
    db.refresh(user)
    user = (
        db.query(User)
        .options(joinedload(User.profile), joinedload(User.preferences))
        .filter(User.id == user.id)
        .first()
    )

    email_service.send_verification_email(normalized_email, display_name, verify_token)

    return AuthTokenResponse(
        requires_2fa=False,
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=expires_in,
        user=serialize_user(user),
    )


@router.post("/login", response_model=AuthTokenResponse)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)) -> AuthTokenResponse:
    normalized_email = payload.email.strip().lower()
    user = (
        db.query(User)
        .options(joinedload(User.profile), joinedload(User.preferences))
        .filter(User.email == normalized_email)
        .first()
    )
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email address or password.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated.",
        )

    if user.totp_enabled:
        challenge = create_2fa_challenge_token(user.id)
        return AuthTokenResponse(requires_2fa=True, challenge_token=challenge)

    access_token, refresh_token, expires_in, session = _issue_session_tokens(db, user, request)
    log_activity(
        db,
        user_id=user.id,
        action="auth.login",
        entity_type="session",
        entity_id=str(session.id),
        summary=f"Signed in from {session.device_name}",
        ip_address=session.ip_address,
    )
    db.commit()

    return AuthTokenResponse(
        requires_2fa=False,
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=expires_in,
        user=serialize_user(user),
    )


@router.post("/login/2fa", response_model=AuthTokenResponse)
def login_2fa(
    payload: TwoFactorLoginRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    try:
        decoded = decode_token(payload.challenge_token, expected_type="2fa_challenge")
        user_id = uuid.UUID(str(decoded["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Two-factor challenge is invalid or expired. Please sign in again.",
        )

    user = (
        db.query(User)
        .options(joinedload(User.profile), joinedload(User.preferences))
        .filter(User.id == user_id)
        .first()
    )
    if user is None or not user.is_active or not user.totp_enabled:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authentication state.")

    if not _verify_second_factor(user, payload.code):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid verification code or recovery code.",
        )

    access_token, refresh_token, expires_in, session = _issue_session_tokens(db, user, request)
    log_activity(
        db,
        user_id=user.id,
        action="auth.login_2fa",
        entity_type="session",
        entity_id=str(session.id),
        summary=f"Signed in with 2FA from {session.device_name}",
        ip_address=session.ip_address,
    )
    db.commit()

    return AuthTokenResponse(
        requires_2fa=False,
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=expires_in,
        user=serialize_user(user),
    )


@router.post("/refresh", response_model=AuthTokenResponse)
def refresh_token(
    payload: RefreshTokenRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    settings = get_settings()
    token_hash = hash_token(payload.refresh_token)
    session = db.query(UserSession).filter(UserSession.refresh_token_hash == token_hash).first()
    now = utcnow()
    if session is None or session.revoked_at is not None or ensure_utc(session.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token is invalid or expired.",
        )

    user = (
        db.query(User)
        .options(joinedload(User.profile), joinedload(User.preferences))
        .filter(User.id == session.user_id)
        .first()
    )
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account unavailable.")

    new_refresh = generate_opaque_token(48)
    session.refresh_token_hash = hash_token(new_refresh)
    session.last_active_at = now
    session.expires_at = now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    ip = get_client_ip(request)
    if ip:
        session.ip_address = ip

    access_token = create_access_token(user.id, session.id, user.role)
    db.commit()

    return AuthTokenResponse(
        requires_2fa=False,
        access_token=access_token,
        refresh_token=new_refresh,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(user),
    )


@router.post("/logout", response_model=MessageResponse)
def logout(
    request: Request,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    auth.session.revoked_at = utcnow()
    log_activity(
        db,
        user_id=auth.user.id,
        action="auth.logout",
        entity_type="session",
        entity_id=str(auth.session.id),
        summary=f"Signed out from {auth.session.device_name}",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Signed out successfully.")


@router.post("/verify-email", response_model=MessageResponse)
def verify_email(payload: VerifyEmailRequest, db: Session = Depends(get_db)) -> MessageResponse:
    token_hash = hash_token(payload.token)
    token_row = (
        db.query(AuthToken)
        .filter(
            AuthToken.token_hash == token_hash,
            AuthToken.token_type == "email_verification",
        )
        .first()
    )
    now = utcnow()
    if token_row is None or token_row.used_at is not None or ensure_utc(token_row.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification link is invalid or has expired.",
        )

    user = db.get(User, token_row.user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Account not found.")

    token_row.used_at = now
    user.email_verified = True
    user.email_verified_at = now
    log_activity(
        db,
        user_id=user.id,
        action="account.email_verified",
        entity_type="user",
        entity_id=str(user.id),
        summary="Verified email address",
    )
    db.commit()
    return MessageResponse(message="Your email address has been verified.")


@router.post("/resend-verification", response_model=MessageResponse)
def resend_verification(
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    if auth.user.email_verified:
        return MessageResponse(message="Your email address is already verified.")

    raw_token = _create_verification_token(db, auth.user)
    db.commit()
    email_service.send_verification_email(
        auth.user.email,
        auth.user.profile.display_name,
        raw_token,
    )
    return MessageResponse(message="Verification email sent. Please check your inbox.")


@router.post("/forgot-password", response_model=MessageResponse)
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)) -> MessageResponse:
    settings = get_settings()
    normalized_email = payload.email.strip().lower()
    user = (
        db.query(User)
        .options(joinedload(User.profile))
        .filter(User.email == normalized_email, User.is_active.is_(True))
        .first()
    )
    if user is not None:
        raw_token = generate_opaque_token(32)
        reset_row = AuthToken(
            user_id=user.id,
            token_type="password_reset",
            token_hash=hash_token(raw_token),
            expires_at=utcnow() + timedelta(minutes=settings.PASSWORD_RESET_EXPIRE_MINUTES),
        )
        db.add(reset_row)
        db.commit()
        email_service.send_password_reset_email(user.email, user.profile.display_name, raw_token)

    return MessageResponse(
        message="If an account exists for that email address, a password reset link has been sent."
    )


@router.post("/reset-password", response_model=MessageResponse)
def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> MessageResponse:
    pw_errors = validate_password_strength(payload.new_password)
    if pw_errors:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=" ".join(pw_errors))

    token_hash = hash_token(payload.token)
    token_row = (
        db.query(AuthToken)
        .filter(
            AuthToken.token_hash == token_hash,
            AuthToken.token_type == "password_reset",
        )
        .first()
    )
    now = utcnow()
    if token_row is None or token_row.used_at is not None or ensure_utc(token_row.expires_at) <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password reset link is invalid or has expired.",
        )

    user = db.get(User, token_row.user_id)
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Account unavailable.")

    user.password_hash = hash_password(payload.new_password)
    token_row.used_at = now

    # Revoke every active session on password reset.
    active_sessions = (
        db.query(UserSession)
        .filter(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))
        .all()
    )
    for sess in active_sessions:
        sess.revoked_at = now

    log_activity(
        db,
        user_id=user.id,
        action="security.password_reset",
        entity_type="user",
        entity_id=str(user.id),
        summary="Reset password and signed out all active devices",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Password updated successfully. Please sign in with your new password.")


@router.post("/2fa/setup", response_model=TwoFactorSetupResponse)
def setup_2fa(
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> TwoFactorSetupResponse:
    if auth.user.totp_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-factor authentication is already enabled.",
        )

    secret = generate_totp_secret()
    auth.user.totp_pending_secret_encrypted = encrypt_secret(secret)
    db.commit()

    uri = get_totp_provisioning_uri(secret, auth.user.email)
    qr_uri = generate_qr_data_uri(uri)
    return TwoFactorSetupResponse(secret=secret, otpauth_uri=uri, qr_code_data_uri=qr_uri)


@router.post("/2fa/enable", response_model=TwoFactorEnableResponse)
def enable_2fa(
    payload: TwoFactorEnableRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> TwoFactorEnableResponse:
    if auth.user.totp_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-factor authentication is already enabled.",
        )
    if not auth.user.totp_pending_secret_encrypted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Start 2FA setup before verifying a code.",
        )

    pending_secret = decrypt_secret(auth.user.totp_pending_secret_encrypted)
    if not verify_totp_code(pending_secret, payload.code):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid 6-digit verification code. Please check your authenticator app.",
        )

    plaintext_codes, hashed_codes = generate_recovery_codes(count=8)
    auth.user.totp_secret_encrypted = auth.user.totp_pending_secret_encrypted
    auth.user.totp_pending_secret_encrypted = None
    auth.user.totp_enabled = True
    auth.user.recovery_codes_hashes = hashed_codes

    log_activity(
        db,
        user_id=auth.user.id,
        action="security.2fa_enabled",
        entity_type="user",
        entity_id=str(auth.user.id),
        summary="Enabled two-factor authentication (TOTP)",
        ip_address=get_client_ip(request),
    )
    db.commit()

    return TwoFactorEnableResponse(
        message="Two-factor authentication is now enabled. Save these recovery codes in a safe place.",
        recovery_codes=plaintext_codes,
    )


@router.post("/2fa/disable", response_model=MessageResponse)
def disable_2fa(
    payload: TwoFactorDisableRequest,
    request: Request,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    if not auth.user.totp_enabled:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-factor authentication is not enabled.",
        )
    if not verify_password(payload.password, auth.user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect password.")
    if not _verify_second_factor(auth.user, payload.code):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid verification code or recovery code.",
        )

    auth.user.totp_enabled = False
    auth.user.totp_secret_encrypted = None
    auth.user.totp_pending_secret_encrypted = None
    auth.user.recovery_codes_hashes = []

    log_activity(
        db,
        user_id=auth.user.id,
        action="security.2fa_disabled",
        entity_type="user",
        entity_id=str(auth.user.id),
        summary="Disabled two-factor authentication",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message="Two-factor authentication has been disabled.")


@router.get("/sessions", response_model=list[SessionResponse])
def list_sessions(
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> list[SessionResponse]:
    now = utcnow()
    sessions = (
        db.query(UserSession)
        .filter(
            UserSession.user_id == auth.user.id,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
        .order_by(UserSession.last_active_at.desc())
        .all()
    )
    return [
        SessionResponse(
            id=s.id,
            device_name=s.device_name,
            device_type=s.device_type,
            browser=s.browser,
            os=s.os,
            ip_address=s.ip_address,
            last_active_at=s.last_active_at,
            created_at=s.created_at,
            expires_at=s.expires_at,
            is_current=(s.id == auth.session.id),
        )
        for s in sessions
    ]


@router.delete("/sessions/{session_id}", response_model=MessageResponse)
def revoke_session(
    session_id: uuid.UUID,
    request: Request,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    target = (
        db.query(UserSession)
        .filter(UserSession.id == session_id, UserSession.user_id == auth.user.id)
        .first()
    )
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found.")

    if target.revoked_at is None:
        target.revoked_at = utcnow()
        log_activity(
            db,
            user_id=auth.user.id,
            action="security.session_revoked",
            entity_type="session",
            entity_id=str(target.id),
            summary=f"Revoked session on {target.device_name}",
            ip_address=get_client_ip(request),
        )
        db.commit()
    return MessageResponse(message="Session revoked successfully.")


@router.post("/sessions/revoke-others", response_model=MessageResponse)
def revoke_other_sessions(
    request: Request,
    auth: AuthContext = Depends(get_current_auth_context),
    db: Session = Depends(get_db),
) -> MessageResponse:
    now = utcnow()
    others = (
        db.query(UserSession)
        .filter(
            UserSession.user_id == auth.user.id,
            UserSession.id != auth.session.id,
            UserSession.revoked_at.is_(None),
        )
        .all()
    )
    for sess in others:
        sess.revoked_at = now

    log_activity(
        db,
        user_id=auth.user.id,
        action="security.sessions_revoked_others",
        entity_type="user",
        entity_id=str(auth.user.id),
        summary=f"Signed out {len(others)} other active device(s)",
        ip_address=get_client_ip(request),
    )
    db.commit()
    return MessageResponse(message=f"Signed out {len(others)} other active session(s).")
