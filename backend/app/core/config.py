import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env files."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    APP_NAME: str = "KARMCHIVE"
    APP_ENV: Literal["development", "staging", "production", "test"] = "development"
    APP_DEBUG: bool = True
    APP_VERSION: str = "0.1.0"
    API_V1_PREFIX: str = "/api/v1"

    SECRET_KEY: str = "dev-only-karmchive-secret-key-change-in-production-0123456789abcdef"
    FRONTEND_URL: str = "http://localhost:5173"
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    DEFAULT_TIMEZONE: str = "Asia/Manila"

    DATABASE_URL: str = "sqlite:///./karmchive_dev.db"

    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    EMAIL_VERIFICATION_EXPIRE_HOURS: int = 24
    PASSWORD_RESET_EXPIRE_MINUTES: int = 60
    TWO_FA_CHALLENGE_EXPIRE_MINUTES: int = 5

    STORAGE_PROVIDER: Literal["local", "s3", "vercel_blob"] = "local"
    LOCAL_STORAGE_PATH: str = "./storage_data"
    S3_ENDPOINT_URL: str | None = None
    S3_ACCESS_KEY: str | None = None
    S3_SECRET_KEY: str | None = None
    S3_BUCKET_ORIGINALS: str = "karmchive-originals"
    S3_BUCKET_THUMBNAILS: str = "karmchive-thumbnails"
    S3_REGION: str = "us-east-1"

    EMAIL_PROVIDER: Literal["dev", "smtp"] = "dev"
    SMTP_HOST: str = "localhost"
    SMTP_PORT: int = 1025
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_USE_TLS: bool = False
    SMTP_FROM: str = "no-reply@karmchive.local"

    DEFAULT_STORAGE_QUOTA_BYTES: int = 10 * 1024 * 1024 * 1024  # 10 GiB
    MAX_AVATAR_SIZE_BYTES: int = 5 * 1024 * 1024  # 5 MiB
    MAX_PHOTO_SIZE_BYTES: int = 50 * 1024 * 1024  # 50 MiB
    MAX_VIDEO_SIZE_BYTES: int = 250 * 1024 * 1024  # 250 MiB
    MAX_DOCUMENT_SIZE_BYTES: int = 25 * 1024 * 1024  # 25 MiB
    SIGNED_MEDIA_URL_TTL_SECONDS: int = 3600  # 1 hour
    TRASH_RETENTION_DAYS: int = 30

    # Comma-separated emails that are automatically granted the administrator role.
    ADMIN_EMAILS: str = ""

    @property
    def admin_emails_list(self) -> list[str]:
        return [e.strip().lower() for e in self.ADMIN_EMAILS.split(",") if e.strip()]

    @property
    def resolved_database_url(self) -> str:
        if os.getenv("VERCEL") and self.DATABASE_URL.startswith("sqlite"):
            for env_name in ("POSTGRES_URL", "POSTGRES_PRISMA_URL", "SUPABASE_DATABASE_URL"):
                value = os.getenv(env_name, "").strip()
                if value:
                    return value
        return self.DATABASE_URL

    @property
    def cors_origins_list(self) -> list[str]:
        origins = [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]
        extras = ["https://karmchive.vercel.app"]
        for env_name in ("VERCEL_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
            host = os.getenv(env_name, "").strip().removeprefix("https://").removeprefix("http://")
            if host:
                extras.append(f"https://{host}")
        for item in extras:
            if item not in origins:
                origins.append(item)
        return origins

    @property
    def local_storage_dir(self) -> Path:
        return Path(self.LOCAL_STORAGE_PATH).resolve()


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
