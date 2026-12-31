import type { VaultConfigResponse, VaultDecryptedPayload } from "@/lib/types";

export const PBKDF2_ITERATIONS = 600_000;
const VAULT_SENTINEL = "KARMCHIVE-VAULT-VERIFIER-V1";
const CRYPTO_VERSION = 1;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const out = new Uint8Array(buffer);
  crypto.getRandomValues(out);
  return out;
}

export function generateRecoveryKey(): string {
  const raw = randomBytes(16);
  const hex = Array.from(raw, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  const groups = hex.match(/.{1,4}/g) || [hex];
  return `KARM-${groups.join("-")}`;
}

export function normalizeRecoveryKey(input: string): string {
  return input.trim().toUpperCase().replace(/^KARM-?/, "").replace(/[\s-]+/g, "");
}

async function deriveKek(secretMaterial: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secretMaterial),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<{ wrapped_b64: string; iv_b64: string }> {
  const rawDek = await crypto.subtle.exportKey("raw", dek);
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, kek, rawDek);
  return {
    wrapped_b64: bytesToBase64(new Uint8Array(ct)),
    iv_b64: bytesToBase64(iv),
  };
}

async function unwrapDek(wrapped_b64: string, iv_b64: string, kek: CryptoKey): Promise<CryptoKey> {
  const rawDek = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(iv_b64) },
    kek,
    base64ToBytes(wrapped_b64)
  );
  return crypto.subtle.importKey("raw", rawDek, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}

async function verifySentinel(dek: CryptoKey, ciphertext_b64: string, iv_b64: string): Promise<boolean> {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(iv_b64) },
      dek,
      base64ToBytes(ciphertext_b64)
    );
    return textDecoder.decode(plain) === VAULT_SENTINEL;
  } catch {
    return false;
  }
}

export async function initializeVaultCrypto(passphrase: string, autoLockMinutes = 5) {
  const dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const recoveryKey = generateRecoveryKey();

  const kdfSalt = randomBytes(16);
  const recoverySalt = randomBytes(16);

  const passKek = await deriveKek(passphrase, kdfSalt, PBKDF2_ITERATIONS);
  const recKek = await deriveKek(normalizeRecoveryKey(recoveryKey), recoverySalt, PBKDF2_ITERATIONS);

  const passWrap = await wrapDek(dek, passKek);
  const recWrap = await wrapDek(dek, recKek);

  const verifierIv = randomBytes(12);
  const verifierCt = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: verifierIv },
    dek,
    textEncoder.encode(VAULT_SENTINEL)
  );

  return {
    dek,
    recoveryKey,
    initPayload: {
      kdf_algorithm: "PBKDF2-SHA256" as const,
      kdf_iterations: PBKDF2_ITERATIONS,
      kdf_salt_b64: bytesToBase64(kdfSalt),
      wrapped_key_passphrase_b64: passWrap.wrapped_b64,
      wrapped_key_passphrase_iv_b64: passWrap.iv_b64,
      recovery_salt_b64: bytesToBase64(recoverySalt),
      wrapped_key_recovery_b64: recWrap.wrapped_b64,
      wrapped_key_recovery_iv_b64: recWrap.iv_b64,
      key_verifier_ciphertext_b64: bytesToBase64(new Uint8Array(verifierCt)),
      key_verifier_iv_b64: bytesToBase64(verifierIv),
      auto_lock_minutes: autoLockMinutes,
      crypto_version: CRYPTO_VERSION,
    },
  };
}

export async function unlockVaultWithPassphrase(passphrase: string, config: VaultConfigResponse): Promise<CryptoKey> {
  if (!config.kdf_salt_b64 || !config.wrapped_key_passphrase_b64 || !config.wrapped_key_passphrase_iv_b64 || !config.key_verifier_ciphertext_b64 || !config.key_verifier_iv_b64 || !config.kdf_iterations) {
    throw new Error("Vault configuration is incomplete.");
  }
  const kek = await deriveKek(passphrase, base64ToBytes(config.kdf_salt_b64), config.kdf_iterations);
  let dek: CryptoKey;
  try {
    dek = await unwrapDek(config.wrapped_key_passphrase_b64, config.wrapped_key_passphrase_iv_b64, kek);
  } catch {
    throw new Error("Incorrect vault master passphrase.");
  }
  const ok = await verifySentinel(dek, config.key_verifier_ciphertext_b64, config.key_verifier_iv_b64);
  if (!ok) {
    throw new Error("Incorrect vault master passphrase.");
  }
  return dek;
}

export async function unlockVaultWithRecoveryKey(recoveryKey: string, config: VaultConfigResponse): Promise<CryptoKey> {
  if (!config.recovery_salt_b64 || !config.wrapped_key_recovery_b64 || !config.wrapped_key_recovery_iv_b64 || !config.key_verifier_ciphertext_b64 || !config.key_verifier_iv_b64 || !config.kdf_iterations) {
    throw new Error("Vault recovery data is unavailable.");
  }
  const kek = await deriveKek(normalizeRecoveryKey(recoveryKey), base64ToBytes(config.recovery_salt_b64), config.kdf_iterations);
  let dek: CryptoKey;
  try {
    dek = await unwrapDek(config.wrapped_key_recovery_b64, config.wrapped_key_recovery_iv_b64, kek);
  } catch {
    throw new Error("Invalid recovery key.");
  }
  const ok = await verifySentinel(dek, config.key_verifier_ciphertext_b64, config.key_verifier_iv_b64);
  if (!ok) {
    throw new Error("Invalid recovery key.");
  }
  return dek;
}

export async function rewrapVaultKey(dek: CryptoKey, newPassphrase: string, regenerateRecovery = false) {
  const newSalt = randomBytes(16);
  const newKek = await deriveKek(newPassphrase, newSalt, PBKDF2_ITERATIONS);
  const passWrap = await wrapDek(dek, newKek);

  const payload: {
    kdf_iterations: number;
    kdf_salt_b64: string;
    wrapped_key_passphrase_b64: string;
    wrapped_key_passphrase_iv_b64: string;
    recovery_salt_b64?: string;
    wrapped_key_recovery_b64?: string;
    wrapped_key_recovery_iv_b64?: string;
  } = {
    kdf_iterations: PBKDF2_ITERATIONS,
    kdf_salt_b64: bytesToBase64(newSalt),
    wrapped_key_passphrase_b64: passWrap.wrapped_b64,
    wrapped_key_passphrase_iv_b64: passWrap.iv_b64,
  };

  let newRecoveryKey: string | null = null;
  if (regenerateRecovery) {
    newRecoveryKey = generateRecoveryKey();
    const rSalt = randomBytes(16);
    const rKek = await deriveKek(normalizeRecoveryKey(newRecoveryKey), rSalt, PBKDF2_ITERATIONS);
    const rWrap = await wrapDek(dek, rKek);
    payload.recovery_salt_b64 = bytesToBase64(rSalt);
    payload.wrapped_key_recovery_b64 = rWrap.wrapped_b64;
    payload.wrapped_key_recovery_iv_b64 = rWrap.iv_b64;
  }

  return { payload, newRecoveryKey };
}

export async function encryptVaultPayload(
  dek: CryptoKey,
  userId: string,
  payload: VaultDecryptedPayload
): Promise<{ ciphertext_b64: string; iv_b64: string }> {
  const iv = randomBytes(12);
  const aad = textEncoder.encode(`karmchive:vault:v1:${userId}`);
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad }, dek, plaintext);
  return {
    ciphertext_b64: bytesToBase64(new Uint8Array(ct)),
    iv_b64: bytesToBase64(iv),
  };
}

export async function decryptVaultPayload(
  dek: CryptoKey,
  userId: string,
  ciphertext_b64: string,
  iv_b64: string
): Promise<VaultDecryptedPayload> {
  const aad = textEncoder.encode(`karmchive:vault:v1:${userId}`);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(iv_b64), additionalData: aad },
    dek,
    base64ToBytes(ciphertext_b64)
  );
  return JSON.parse(textDecoder.decode(plain)) as VaultDecryptedPayload;
}

export interface PasswordGenOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
}

export function generateStrongPassword(opts: PasswordGenOptions): string {
  let upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let lower = "abcdefghijklmnopqrstuvwxyz";
  let digits = "0123456789";
  const symbols = "!@#$%^&*()-_=+[]{};:,.?";
  if (opts.excludeAmbiguous) {
    upper = upper.replace(/[OI]/g, "");
    lower = lower.replace(/[ol]/g, "");
    digits = digits.replace(/[01]/g, "");
  }
  let pool = "";
  if (opts.uppercase) pool += upper;
  if (opts.lowercase) pool += lower;
  if (opts.digits) pool += digits;
  if (opts.symbols) pool += symbols;
  if (!pool) pool = lower + upper + digits;

  const targetLen = Math.min(64, Math.max(8, opts.length));
  const result: string[] = [];
  const limit = 256 - (256 % pool.length);

  while (result.length < targetLen) {
    const buf = new Uint8Array(32);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && result.length < targetLen; i++) {
      if (buf[i] < limit) {
        result.push(pool[buf[i] % pool.length]);
      }
    }
  }
  return result.join("");
}

export function estimatePassphraseStrength(pw: string): { label: string; score: number } {
  let score = 0;
  if (pw.length >= 10) score++;
  if (pw.length >= 14) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^A-Za-z0-9]/.test(pw)) score++;
  if (score <= 1) return { label: "Weak", score: 1 };
  if (score === 2) return { label: "Fair", score: 2 };
  if (score === 3) return { label: "Good", score: 3 };
  if (score === 4) return { label: "Strong", score: 4 };
  return { label: "Very strong", score: 5 };
}
