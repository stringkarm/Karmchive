import json
import logging
import os
import smtplib
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from app.core.config import get_settings

logger = logging.getLogger("karmchive.email")


@dataclass
class OutgoingEmail:
    to_email: str
    subject: str
    text_body: str
    html_body: str
    template: str
    sent_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    metadata: dict[str, Any] = field(default_factory=dict)


class EmailService:
    """Email delivery service supporting SMTP and local dev preview storage."""

    def __init__(self) -> None:
        self.outbox: list[OutgoingEmail] = []

    def clear_outbox(self) -> None:
        self.outbox.clear()

    def send_email(
        self,
        *,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: str,
        template: str,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        settings = get_settings()
        email = OutgoingEmail(
            to_email=to_email,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
            template=template,
            metadata=metadata or {},
        )

        if settings.EMAIL_PROVIDER == "smtp":
            self._send_smtp(email)
        else:
            self._write_dev_email(email)

        # Retain in-memory record for local inspection and automated testing.
        if settings.APP_ENV in {"development", "test"}:
            self.outbox.append(email)
            if len(self.outbox) > 100:
                self.outbox = self.outbox[-100:]

    def _send_smtp(self, email: OutgoingEmail) -> None:
        settings = get_settings()
        msg = EmailMessage()
        msg["Subject"] = email.subject
        msg["From"] = settings.SMTP_FROM
        msg["To"] = email.to_email
        msg.set_content(email.text_body)
        msg.add_alternative(email.html_body, subtype="html")

        with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as server:
            if settings.SMTP_USE_TLS:
                server.starttls()
            if settings.SMTP_USER and settings.SMTP_PASSWORD:
                server.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
            server.send_message(msg)

    def _write_dev_email(self, email: OutgoingEmail) -> None:
        settings = get_settings()
        if settings.APP_ENV == "test":
            return
        if os.getenv("VERCEL"):
            logger.info(
                "EMAIL_PROVIDER=dev on Vercel: skipping disk write (template=%s)",
                email.template,
            )
            return
        try:
            dev_dir: Path = settings.local_storage_dir / "dev_emails"
            dev_dir.mkdir(parents=True, exist_ok=True)
            filename = f"{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}_{uuid.uuid4().hex[:8]}_{email.template}.json"
            payload = {
                "to": email.to_email,
                "subject": email.subject,
                "template": email.template,
                "sent_at": email.sent_at,
                "text_body": email.text_body,
                "html_body": email.html_body,
                "metadata": email.metadata,
            }
            (dev_dir / filename).write_text(json.dumps(payload, indent=2), encoding="utf-8")
            logger.info("DEV email written to %s (template=%s)", filename, email.template)
        except OSError as exc:
            logger.warning("Could not persist dev email to filesystem: %s", exc)

    def send_verification_email(self, to_email: str, display_name: str, token: str) -> None:
        settings = get_settings()
        verify_url = f"{settings.FRONTEND_URL.rstrip('/')}/verify-email?token={token}"
        subject = "Verify your email for KARMCHIVE"
        text_body = (
            f"Hello {display_name},\n\n"
            f"Welcome to KARMCHIVE — your personal digital memory archive.\n"
            f"Please verify your email address by visiting:\n\n{verify_url}\n\n"
            f"This link expires in {settings.EMAIL_VERIFICATION_EXPIRE_HOURS} hours.\n"
            f"If you did not create this account, you can safely ignore this message.\n"
        )
        html_body = f"""
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; background:#FAFAFA; padding:32px; color:#111111;">
          <div style="max-width:520px; margin:0 auto; background:#FFFFFF; border:1px solid #E5E5E5; border-radius:14px; padding:32px;">
            <h1 style="font-family: Georgia, serif; font-size:24px; margin:0 0 8px; color:#111111;">KARMCHIVE</h1>
            <p style="font-size:13px; color:#525252; margin:0 0 24px;">Your life, your stories, your memories — kept forever.</p>
            <p style="font-size:15px; line-height:1.6;">Hello {display_name},</p>
            <p style="font-size:15px; line-height:1.6;">Confirm your email address to protect and recover your personal archive across any device.</p>
            <p style="margin:28px 0;">
              <a href="{verify_url}" style="background:#111111; color:#FFFFFF; padding:12px 24px; border-radius:8px; text-decoration:none; font-weight:600;">Verify Email Address</a>
            </p>
            <p style="font-size:13px; color:#737373;">This link expires in {settings.EMAIL_VERIFICATION_EXPIRE_HOURS} hours.</p>
          </div>
        </div>
        """
        self.send_email(
            to_email=to_email,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
            template="email_verification",
            metadata={"verify_url": verify_url, "token": token}
            if settings.APP_ENV in {"development", "test"}
            else {},
        )

    def send_password_reset_email(self, to_email: str, display_name: str, token: str) -> None:
        settings = get_settings()
        reset_url = f"{settings.FRONTEND_URL.rstrip('/')}/reset-password?token={token}"
        subject = "Reset your KARMCHIVE password"
        text_body = (
            f"Hello {display_name},\n\n"
            f"We received a request to reset your KARMCHIVE password.\n"
            f"Use the link below to choose a new password:\n\n{reset_url}\n\n"
            f"This link expires in {settings.PASSWORD_RESET_EXPIRE_MINUTES} minutes.\n"
            f"If you did not request this, you can safely ignore this email.\n"
        )
        html_body = f"""
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; background:#FAFAFA; padding:32px; color:#111111;">
          <div style="max-width:520px; margin:0 auto; background:#FFFFFF; border:1px solid #E5E5E5; border-radius:14px; padding:32px;">
            <h1 style="font-family: Georgia, serif; font-size:24px; margin:0 0 8px; color:#111111;">KARMCHIVE</h1>
            <p style="font-size:13px; color:#525252; margin:0 0 24px;">Password Reset Request</p>
            <p style="font-size:15px; line-height:1.6;">Hello {display_name},</p>
            <p style="font-size:15px; line-height:1.6;">Click the button below to set a new password for your archive. Resetting your password will sign out all other active devices.</p>
            <p style="margin:28px 0;">
              <a href="{reset_url}" style="background:#111111; color:#FFFFFF; padding:12px 24px; border-radius:8px; text-decoration:none; font-weight:600;">Reset Password</a>
            </p>
            <p style="font-size:13px; color:#737373;">This link expires in {settings.PASSWORD_RESET_EXPIRE_MINUTES} minutes.</p>
          </div>
        </div>
        """
        self.send_email(
            to_email=to_email,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
            template="password_reset",
            metadata={"reset_url": reset_url, "token": token}
            if settings.APP_ENV in {"development", "test"}
            else {},
        )


email_service = EmailService()
