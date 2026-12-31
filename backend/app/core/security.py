import base64
import hashlib
import hmac
import io
import re
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
import pyotp
import qrcode
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from app.core.config import get_settings

_password_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=65536,
    parallelism=2,
)

JWT_ALGORITHM = "HS256"


def utcnow() -> datetime:
    """Return timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def ensure_utc(dt: datetime) -> datetime:
    """Normalize naive datetimes (e.g. from SQLite) to UTC-aware datetimes."""
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def hash_password(password: str) -> str:
    """Hash a password using Argon2id."""
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Verify a plaintext password against an Argon2id hash."""
    try:
        return _password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, ValueError):
        return False


def validate_password_strength(password: str) -> list[str]:
    """Return a list of validation errors if password does not meet requirements."""
    errors: list[str] = []
    if len(password) < 8:
        errors.append("Password must be at least 8 characters long.")
    if not re.search(r"[A-Z]", password):
        errors.append("Password must include at least one uppercase letter.")
    if not re.search(r"[a-z]", password):
        errors.append("Password must include at least one lowercase letter.")
    if not re.search(r"\d", password):
        errors.append("Password must include at least one number.")
    return errors


def generate_opaque_token(nbytes: int = 32) -> str:
    """Generate a URL-safe cryptographically secure token."""
    return secrets.token_urlsafe(nbytes)


def hash_token(raw_token: str) -> str:
    """Hash an opaque token using SHA-256 for storage."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def sign_media_access(media_id: uuid.UUID, user_id: uuid.UUID, variant: str, expires_at_ts: int) -> str:
    """Generate an HMAC-SHA256 signature authorizing time-limited access to a media variant."""
    key = get_settings().SECRET_KEY.encode("utf-8")
    message = f"karmchive:media:{media_id}:{user_id}:{variant}:{expires_at_ts}".encode("utf-8")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def verify_media_signature(
    media_id: uuid.UUID,
    user_id: uuid.UUID,
    variant: str,
    expires_at_ts: int,
    signature: str,
) -> bool:
    """Verify an HMAC-SHA256 media access signature and ensure it has not expired."""
    if expires_at_ts <= int(time.time()):
        return False
    expected = sign_media_access(media_id, user_id, variant, expires_at_ts)
    return hmac.compare_digest(expected, signature)


def _get_fernet() -> Fernet:
    """Derive a Fernet key deterministically from SECRET_KEY."""
    secret = get_settings().SECRET_KEY.encode("utf-8")
    digest = hashlib.sha256(b"karmchive:fernet:totp:" + secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _get_document_fernet() -> Fernet:
    """Derive a domain-separated Fernet key for sensitive document encryption at rest."""
    secret = get_settings().SECRET_KEY.encode("utf-8")
    digest = hashlib.sha256(b"karmchive:fernet:documents:" + secret).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_bytes(raw: bytes) -> bytes:
    """Encrypt binary data using authenticated Fernet encryption."""
    return _get_document_fernet().encrypt(raw)


def decrypt_bytes(ciphertext: bytes) -> bytes:
    """Decrypt binary data encrypted with encrypt_bytes."""
    try:
        return _get_document_fernet().decrypt(ciphertext)
    except InvalidToken as exc:
        raise ValueError("Unable to decrypt document with current SECRET_KEY.") from exc


def sign_resource_access(kind: str, resource_id: uuid.UUID, user_id: uuid.UUID, variant: str, expires_at_ts: int) -> str:
    """Generate an HMAC-SHA256 signature for time-limited access to a user-owned asset."""
    key = get_settings().SECRET_KEY.encode("utf-8")
    message = f"karmchive:{kind}:{resource_id}:{user_id}:{variant}:{expires_at_ts}".encode("utf-8")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def verify_resource_signature(
    kind: str,
    resource_id: uuid.UUID,
    user_id: uuid.UUID,
    variant: str,
    expires_at_ts: int,
    signature: str,
) -> bool:
    if expires_at_ts <= int(time.time()):
        return False
    expected = sign_resource_access(kind, resource_id, user_id, variant, expires_at_ts)
    return hmac.compare_digest(expected, signature)


def encrypt_secret(plaintext: str) -> str:
    """Encrypt a server-managed secret (such as a TOTP seed) at rest."""
    return _get_fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: str) -> str:
    """Decrypt a server-managed secret encrypted with encrypt_secret."""
    try:
        return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("Unable to decrypt secret with current SECRET_KEY.") from exc


def create_access_token(user_id: uuid.UUID, session_id: uuid.UUID, role: str) -> str:
    """Create a short-lived signed JWT access token bound to a server session."""
    settings = get_settings()
    now = utcnow()
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "sid": str(session_id),
        "role": role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)).timestamp()),
        "jti": str(uuid.uuid4()),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=JWT_ALGORITHM)


def create_2fa_challenge_token(user_id: uuid.UUID) -> str:
    """Create a short-lived token used exclusively to complete 2FA login."""
    settings = get_settings()
    now = utcnow()
    payload: dict[str, Any] = {
        "sub": str(user_id),
        "type": "2fa_challenge",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.TWO_FA_CHALLENGE_EXPIRE_MINUTES)).timestamp()),
        "jti": str(uuid.uuid4()),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=JWT_ALGORITHM)


def decode_token(token: str, expected_type: str | None = None) -> dict[str, Any]:
    """Decode and verify a JWT token."""
    settings = get_settings()
    payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[JWT_ALGORITHM])
    if expected_type and payload.get("type") != expected_type:
        raise jwt.InvalidTokenError("Unexpected token type.")
    return payload


def generate_totp_secret() -> str:
    """Generate a base32 TOTP secret."""
    return pyotp.random_base32()


def get_totp_provisioning_uri(secret: str, email: str) -> str:
    """Build an otpauth URI for authenticator apps."""
    totp = pyotp.TOTP(secret)
    return totp.provisioning_uri(name=email, issuer_name=get_settings().APP_NAME)


def generate_qr_data_uri(uri: str) -> str:
    """Render an otpauth URI as a PNG data URI for display in the setup modal."""
    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=6,
        border=2,
    )
    qr.add_data(uri)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#231F1D", back_color="#FFFDF9")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def verify_totp_code(secret: str, code: str) -> bool:
    """Verify a 6-digit TOTP code allowing a ±1 step clock skew window."""
    cleaned = re.sub(r"\s+", "", code)
    if not cleaned.isdigit() or len(cleaned) != 6:
        return False
    totp = pyotp.TOTP(secret)
    return totp.verify(cleaned, valid_window=1)


def generate_recovery_codes(count: int = 8) -> tuple[list[str], list[dict[str, Any]]]:
    """Generate one-time recovery codes returning (plaintext_list, hashed_entries)."""
    plaintext_codes: list[str] = []
    hashed_entries: list[dict[str, Any]] = []
    for _ in range(count):
        raw = f"{secrets.token_hex(2)}-{secrets.token_hex(2)}-{secrets.token_hex(2)}".upper()
        plaintext_codes.append(raw)
        hashed_entries.append({"hash": hash_token(raw.replace("-", "").upper()), "used": False})
    return plaintext_codes, hashed_entries


def normalize_recovery_code(code: str) -> str:
    return re.sub(r"[\s-]+", "", code).upper()


def parse_user_agent(user_agent: str | None) -> tuple[str, str, str, str]:
    """Parse a user agent string into (device_name, device_type, browser, os)."""
    ua = (user_agent or "").strip()
    if not ua:
        return ("Unknown device", "desktop", "Unknown browser", "Unknown OS")

    # Detect OS
    os_name = "Unknown OS"
    device_type = "desktop"
    ua_lower = ua.lower()
    if "iphone" in ua_lower:
        os_name = "iOS"
        device_type = "mobile"
    elif "ipad" in ua_lower:
        os_name = "iPadOS"
        device_type = "tablet"
    elif "android" in ua_lower:
        os_name = "Android"
        device_type = "mobile" if "mobile" in ua_lower else "tablet"
    elif "windows" in ua_lower:
        os_name = "Windows"
    elif "mac os x" in ua_lower or "macintosh" in ua_lower:
        os_name = "macOS"
    elif "linux" in ua_lower:
        os_name = "Linux"

    # Detect Browser
    browser = "Browser"
    if "edg/" in ua_lower:
        browser = "Edge"
    elif "opr/" in ua_lower or "opera" in ua_lower:
        browser = "Opera"
    elif "chrome/" in ua_lower and "edg/" not in ua_lower:
        browser = "Chrome"
    elif "firefox/" in ua_lower:
        browser = "Firefox"
    elif "safari/" in ua_lower and "chrome/" not in ua_lower:
        browser = "Safari"
    elif "curl" in ua_lower or "python" in ua_lower or "httpx" in ua_lower:
        browser = "API Client"

    device_name = f"{browser} on {os_name}"
    return (device_name, device_type, browser, os_name)
