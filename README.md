# KARMCHIVE

> **"Your life, your stories, your memories — kept forever."**

**KARMCHIVE** is a private, multi-user-ready personal digital memory archive designed so your photos, videos, journal entries, important dates, documents, passwords, places, people, and life stories stay safe and accessible from any device — even if a phone is lost, damaged, or replaced.

## Current Status: All Phases A–H Complete

Every planned KARMCHIVE module is implemented and verified:
- **Phase A — Foundation:** Auth (Argon2id, JWT, revocable sessions, TOTP 2FA + recovery codes), multi-user isolation, customizable dashboard, Settings & Personalization
- **Phase B — Core Archive:** Untouched original photo/video uploads + separate WebP thumbnails/previews, signed URLs, HTTP Range streaming, Albums & Collections, Global Search (`Ctrl+K`), bulk ZIP download, Trash & Recovery
- **Phase C — Memories:** Memory Calendar (month/week/day/year), On This Day, Personal Journal (sanitized rich text, prompts, drafts), Life Timeline
- **Phase D — Personal Features:** People Archive, Places & interactive Leaflet map (`has_visited` flag, optional GPS), Letters to Future Me (server-enforced unlock dates), Fernet-encrypted Document Archive
- **Phase E — Security:** Zero-knowledge client-side encrypted **Private Vault** (AES-256-GCM + PBKDF2-SHA256 600k + Recovery Key + auto-lock)
- **Phase F — KARMCHIVE Recap:** Yearly/monthly/custom factual recaps, full-screen storytelling slideshow, printable HTML keepsake/JSON export, expiring share links
- **Phase G — Backup & Export Center:** Background ZIP exports with SHA-256 checksums, Markdown journals, RFC 5545 `.ics` calendar, optional ciphertext-only Vault export, storage breakdown & reconciliation, ZIP inspect & idempotent restore
- **Phase H — Advanced Features:** Shared & collaborative albums (`viewer`/`editor` roles, expiring private links), in-app Notifications & Reminders Center (respecting user preferences), and privacy-safe PWA app shell

See [docs/FEATURE_STATUS.md](docs/FEATURE_STATUS.md) for the full phase-by-phase roadmap.

## Technology Stack

- **Frontend:** React 19, Vite, TypeScript, Tailwind CSS v4, Radix UI primitives, Lucide icons, Framer Motion
- **Backend:** Python 3.12, FastAPI, SQLAlchemy 2.0, Alembic, Pydantic v2
- **Database:** PostgreSQL 16 (with SQLite fallback supported for quick local runs & tests)
- **Object Storage:** S3-compatible storage (MinIO / AWS S3 / Cloudflare R2 / Backblaze B2) or local filesystem provider, separating `originals` and `thumbnails`
- **Security:** Argon2id password hashing, JWT access tokens bound to revocable server-side sessions, rotating refresh tokens, TOTP two-factor authentication with encrypted secrets at rest and one-time recovery codes

## Quick Start

1. Copy `.env.example` to `.env` (and adjust `SECRET_KEY`, `DATABASE_URL`, `STORAGE_PROVIDER`, and `EMAIL_PROVIDER` as needed).
2. Optional infrastructure via Docker Compose (PostgreSQL, MinIO, Mailpit):
   ```bash
   docker compose up -d
   ```
3. Run the backend (from `backend/`):
   ```bash
   uv sync --python 3.12
   uv run alembic upgrade head
   uv run uvicorn app.main:app --reload --port 8000
   ```
4. Run the frontend (from `frontend/`):
   ```bash
   npm install
   npm run dev
   ```
5. Open `http://localhost:5173`. API documentation is available at `http://localhost:8000/docs`.

## Testing

```bash
# Backend pytest suite
cd backend
uv run pytest -v

# Frontend TypeScript check & production build
cd frontend
npm run build
```

## Documentation

- [Installation Guide](docs/INSTALLATION.md)
- [Security Architecture](docs/SECURITY.md)
- [Backup & Restoration Guide](docs/BACKUP_AND_RESTORE.md)
- [Feature Implementation Status](docs/FEATURE_STATUS.md)
