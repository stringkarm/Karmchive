# KARMCHIVE — Backup & Restoration Guide

> **"Your life, your stories, your memories — kept forever."**

## Philosophy

KARMCHIVE exists to ensure that losing, damaging, or replacing a phone never means losing a lifetime of memories. Always follow the **3-2-1 backup strategy**: keep 3 copies of your data, on 2 different storage media, with 1 copy off-site.

## In-App Backup & Export Center (`/backup`)

Phase G provides a complete, authenticated Backup & Export Center backed by persistent `backup_jobs` records, background ZIP generation, object storage persistence, and SHA-256 checksums.

### Supported Export Types
- **Complete Archive Backup (`full_archive`)** — Portable ZIP containing `manifest.json`, `RESTORE_INSTRUCTIONS.txt`, `metadata/archive_metadata.json`, `journals/journals.json`, readable Markdown journals (`journals/entries/*.md`), RFC 5545 calendar (`calendar/events.ics` + `calendar/events.json`), optional untouched original photos/videos (`media/originals/*`), optional decrypted authorized documents (`documents/files/*`), and optional zero-knowledge encrypted Private Vault backup (`vault/vault_encrypted_backup.json`).
- **Single Album (`album`)** — `album.json` + ordered original media files.
- **Journals (`journals`)** — Structured JSON + Markdown files + attached originals.
- **Memory Calendar (`calendar`)** — Importable `.ics` (Google/Apple Calendar) + JSON backup.
- **Documents (`documents`)** — Decrypted owner files grouped by category + metadata index.
- **Metadata Only (`metadata`)** — Lightweight JSON + `.ics` snapshot without binary media files.

### Security & Privacy Guarantees
- **Never exported:** Password hashes, TOTP 2FA secrets, recovery code hashes, and active session tokens.
- **Private Vault protection:** Excluded by default. When explicitly enabled (`include_vault_ciphertext=true`), ONLY opaque AES-256-GCM ciphertext blobs and KDF/wrapped-key metadata are included — never plaintext. Keep your Master Passphrase or offline Recovery Key safe.
- **Locked Future Letters:** Letters whose unlock date has not arrived remain redacted (`is_locked: true`, `body_redacted: true`).
- **Access control & expiration:** Backup downloads require either a valid HMAC-signed URL or Bearer authentication scoped to the owning user. Generated export ZIPs expire automatically after **7 days** and can be deleted anytime.

### Verifying & Restoring from a Backup ZIP
1. Sign in to KARMCHIVE on any device and open **Backup & Export** (`/backup`).
2. Under **Verify & Restore from Backup ZIP**, select your `.zip` archive (up to 50 MB for in-app upload).
3. Click **Inspect & Verify** to check `manifest.json`, SHA-256 checksum, file count, and restorable record counts.
4. Click **Restore Records** to non-destructively restore journals (sanitized HTML), calendar events, saved places, and people. Existing matching records are automatically skipped so restoring twice never creates duplicates.
5. For original photos/videos and documents, re-upload files from `media/originals/` and `documents/files/` via **Photos & Videos** and **Documents**.

### Verifying SHA-256 Checksum Locally
- **Windows PowerShell:**
  ```powershell
  Get-FileHash .\karmchive_full_archive_YYYYMMDD_HHMMSS.zip -Algorithm SHA256
  ```
- **macOS / Linux:**
  ```bash
  sha256sum karmchive_full_archive_YYYYMMDD_HHMMSS.zip
  ```

Compare the output against the checksum shown in KARMCHIVE Backup History (also returned in the `X-Content-SHA256` download response header).

## Server-Level Redundancy (Self-Hosting & Production)

### 1. Database Backup (PostgreSQL)
```bash
pg_dump -Fc -h localhost -U karmchive karmchive > karmchive_$(date +%Y%m%d).dump
```

Restore:
```bash
pg_restore -c -h localhost -U karmchive -d karmchive karmchive_YYYYMMDD.dump
```

### 2. Object Storage Replication
- **S3-compatible storage (MinIO / AWS S3 / Cloudflare R2 / Backblaze B2):** Enable bucket versioning and replicate both `karmchive-originals` and `karmchive-thumbnails` to a secondary region or independent provider.
- **Local storage mode:** Mirror `storage_data/originals/` and `storage_data/thumbnails/` to encrypted off-site storage. Do not rely solely on a single local disk.

### 3. Secrets & Configuration
Store your `.env` (especially `SECRET_KEY`, which protects encrypted TOTP secrets and Fernet-encrypted documents) securely in an offline password manager or hardware-backed secrets manager. Never commit `.env` to Git.
