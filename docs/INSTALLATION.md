# KARMCHIVE — Installation & Configuration Guide

## Prerequisites

- **Node.js** 20+ (and `npm`)
- **Python** 3.12+ (managed automatically via `uv` recommended)
- **Docker Desktop** (optional, recommended for PostgreSQL 16, MinIO S3-compatible storage, and Mailpit SMTP testing)

## 1. Environment Variables

Copy `.env.example` to `.env` at the repository root:

```bash
cp .env.example .env
```

Key settings:

| Variable | Description | Default |
|---|---|---|
| `SECRET_KEY` | Signing key for JWTs and Fernet key derivation for TOTP seeds. **Change in production.** | dev placeholder |
| `DATABASE_URL` | SQLAlchemy DB URL (`postgresql+psycopg://...` or `sqlite:///./karmchive_dev.db`) | SQLite in `config.py` / Postgres in `.env.example` |
| `DEFAULT_TIMEZONE` | Default timezone for newly registered users | `Asia/Manila` |
| `STORAGE_PROVIDER` | `local` or `s3` | `local` |
| `S3_ENDPOINT_URL` | MinIO / R2 / S3 endpoint URL | `http://localhost:9000` |
| `S3_BUCKET_ORIGINALS` | Bucket for untouched original files | `karmchive-originals` |
| `S3_BUCKET_THUMBNAILS` | Bucket for optimized thumbnails | `karmchive-thumbnails` |
| `EMAIL_PROVIDER` | `dev` (writes JSON previews to `storage_data/dev_emails/`) or `smtp` | `dev` |

## 2. Optional Docker Infrastructure

```bash
docker compose up -d
```

Services started:
- **PostgreSQL 16** on `localhost:5432`
- **MinIO** API on `localhost:9000` and console on `localhost:9001` (buckets `karmchive-originals` and `karmchive-thumbnails` are created automatically)
- **Mailpit** SMTP on `localhost:1025` and web inbox on `localhost:8025`

To use Mailpit with KARMCHIVE, set in `.env`:
```env
EMAIL_PROVIDER=smtp
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_USE_TLS=false
```

## 3. Backend Setup

```bash
cd backend
uv sync --python 3.12
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI docs: `http://localhost:8000/docs`

## 4. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

App URL: `http://localhost:5173` (Vite proxies `/api` requests to `http://127.0.0.1:8000`).

## 5. Promoting an Admin User

New accounts always default to the `user` role. To grant platform administration access (aggregate metrics only — never grants access to private user content or vaults):

```sql
UPDATE users SET role = 'admin' WHERE email = 'you@example.com';
```
