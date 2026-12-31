# KARMCHIVE — Security Architecture

This document honestly describes the security controls **currently implemented in Phase A** and those planned for upcoming phases.

## Implemented in Phase A

### Password Storage
- Passwords are hashed using **Argon2id** (`argon2-cffi`, `time_cost=2`, `memory_cost=65536`, `parallelism=2`).
- Minimum password requirements enforced on both frontend and backend (8+ characters, uppercase, lowercase, number).

### Authentication & Stateful Sessions
- Short-lived JWT access tokens (default 15 minutes) contain a session ID (`sid`).
- Every authenticated API request validates that the corresponding `user_sessions` row exists, belongs to the token subject, is not revoked, and has not expired.
- Refresh tokens are 48-byte cryptographically random opaque tokens stored only as **SHA-256 hashes** (`refresh_token_hash`) and **rotated on every refresh**.
- Signing out immediately revokes the server-side session, invalidating both its access and refresh tokens.
- Resetting a password revokes **all active sessions** for the user.

### Two-Factor Authentication (TOTP)
- Optional TOTP authenticator app protection (`pyotp`) with QR code provisioning.
- TOTP secrets are encrypted at rest using **Fernet authenticated encryption** derived from `SECRET_KEY` (never stored in plaintext).
- 8 single-use recovery codes are generated on enablement, shown **once**, and stored only as SHA-256 hashes.
- Disabling 2FA requires both the account password and a valid TOTP or recovery code.

### Multi-User Data Isolation & Authorization
- Every private resource table enforces `user_id` ownership with `ON DELETE CASCADE`.
- Backend queries scope reads, updates, and deletions directly to the authenticated `current_user.id`.
- Admin endpoint (`GET /api/v1/admin/overview`) enforces `role == 'admin'` and returns only aggregate counts — never individual user records or private content.

### Privacy & File Handling
- Profile pictures are validated with Pillow (JPG, PNG, WEBP only; max 5 MB) and re-encoded to strip EXIF metadata.
- Originals and optimized thumbnails are stored in separate storage namespaces (`originals` and `thumbnails`).
- `location_tracking_enabled` defaults to `false`; `archive_default_private` defaults to `true`.
- Forgot-password endpoint always returns a generic response regardless of whether an email exists and never exposes reset tokens in HTTP responses.

### Sensitive Document Encryption & Sealed Letters (Phase D)
- Documents uploaded with `is_sensitive=true` (enabled by default) are encrypted before writing to object storage using a domain-separated **Fernet** authenticated encryption key derived from `SECRET_KEY` (`karmchive:fernet:documents:`). Raw bytes on disk / object storage are ciphertext.
- Signed document preview and download URLs are HMAC-SHA256 authenticated and time-limited (1 hour). Sensitive documents are served with `Cache-Control: no-store`.
- **Letters to Future Me** enforce `unlock_date` server-side: while `today < unlock_date` in the user's configured timezone, `body_html`, `body_text`, and attached media are strictly omitted from API responses.
- **Places** never track GPS silently; location lookup runs only on explicit user click when `location_tracking_enabled` is enabled in Privacy Settings, and saved places default to `has_visited=false`.

## Implemented in Phase E (Zero-Knowledge Private Vault)

- **Client-Side Authenticated Encryption:** All Private Vault records (passwords, usernames, URLs, recovery codes, confidential notes) are encrypted **inside the user's browser** using **AES-256-GCM** with a unique 12-byte random IV per write and user-scoped Additional Authenticated Data (`karmchive:vault:v1:<user_id>`).
- **Key Derivation & Wrapping:** A random 256-bit Data Encryption Key (DEK) is generated locally in the browser and wrapped twice:
  1. By a Key Encryption Key (KEK) derived from the user's **Vault Master Passphrase** via **PBKDF2-HMAC-SHA256 (600,000 iterations)** and a random 16-byte salt.
  2. By a second KEK derived from a one-time offline **Recovery Key** (`KARM-XXXX-...`) with its own independent salt.
- **Zero-Knowledge Server Storage:** The backend (`vault_configs`, `vault_items`) stores **only** salts, iteration counts, wrapped DEKs, IVs, and opaque ciphertexts. The Master Passphrase, Recovery Key, and unwrapped DEK are **never** transmitted to the server.
- **Strict Isolation & No Caching:** Vault API responses send `Cache-Control: no-store`. Vault records never appear in Global Search, Dashboard statistics, Trash, activity log payloads, or Admin endpoints — even platform administrators cannot decrypt or read another user's vault.
- **Auto-Lock:** The unlocked DEK and decrypted records live strictly in React memory and are automatically wiped after the configured inactivity timeout (default 5 minutes), when clicking **Lock now**, or when navigating away from `/vault`.
- **Honest Recovery Trade-Off:** Because KARMCHIVE cannot see your Master Passphrase or Recovery Key, losing **both** means encrypted vault records **cannot** be recovered by support or administrators. Only an explicit destructive reset (`WIPE VAULT` + account password) can re-initialize an empty vault.
- **Known Limitations:** Vault metadata (`category`, `is_favorite`, `created_at`, `updated_at`, and approximate ciphertext length) is visible to the server database. Passphrase brute-force resistance depends on the strength of your Master Passphrase.

## Implemented in Phase H (Collaborative Albums, Share Links & PWA Privacy)

- **Strict Album-Scoped Collaboration:** Sharing one album never exposes another album, private media outside that album, journals, calendar events, documents, or Private Vault records.
- **Role Enforcement:** Invited collaborators start as `pending`. After acceptance, `viewer` collaborators have strictly read-only access (403 on write attempts). `editor` collaborators can contribute only media they own and can remove only media they contributed (403 trying to remove the owner's or another collaborator's media). Revoking a collaborator immediately returns `404` on shared album endpoints.
- **Expiring Private Share Links:** Opaque random tokens (`generate_opaque_token(24)`) expire in 1–90 days, can be revoked immediately, serve `Cache-Control: no-store`, never expose the owner's email address, and omit download URLs unless `allow_download` is explicitly enabled.
- **Privacy-Safe Service Worker (`sw.js`):** Caches only static app-shell assets (`/`, `/index.html`, `/favicon.svg`, `/manifest.webmanifest`, `/assets/*`). Explicitly bypasses all `/api/*`, `/vault`, non-GET requests, and signed URLs (`sig`/`exp` query params).

## Production Recommendations
- Set a strong random `SECRET_KEY` (never use the dev default).
- Serve strictly over HTTPS with secure reverse proxy headers.
- Rotate `SECRET_KEY` carefully (rotating it invalidates active JWTs and re-encryption of TOTP seeds would be required).
- Configure S3-compatible object storage with bucket versioning and server-side encryption enabled.
