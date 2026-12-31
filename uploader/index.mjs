import { createHmac, timingSafeEqual } from "node:crypto";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";

const MAX_ALLOWED_UPLOAD_BYTES = 260 * 1024 * 1024; // 260 MiB safety ceiling

function base64UrlDecode(segment) {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, "base64");
}

function verifyGrantToken(token, secret) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString("utf8"));
    payload = JSON.parse(base64UrlDecode(payloadB64).toString("utf8"));
  } catch {
    return null;
  }

  if (!header || header.alg !== "HS256") return null;

  const expectedSig = createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = base64UrlDecode(sigB64);
  if (actualSig.length !== expectedSig.length) return null;
  if (!timingSafeEqual(actualSig, expectedSig)) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload?.type !== "blob_upload_grant") return null;
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (
    typeof payload.pathname !== "string" ||
    !payload.pathname.startsWith("originals/") ||
    payload.pathname.includes("..")
  ) {
    return null;
  }
  if (
    typeof payload.max_size_bytes !== "number" ||
    payload.max_size_bytes <= 0 ||
    payload.max_size_bytes > MAX_ALLOWED_UPLOAD_BYTES
  ) {
    return null;
  }
  return payload;
}

function corsHeaders(request) {
  const origin = request.headers.get("origin");
  const headers = {
    "Cache-Control": "no-store",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
  if (origin) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Vary"] = "Origin";
  }
  return headers;
}

export default {
  async fetch(request) {
    const headers = corsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      return Response.json({ detail: "Method not allowed." }, { status: 405, headers });
    }

    const secret = process.env.SECRET_KEY || "";
    const rwToken = process.env.BLOB_READ_WRITE_TOKEN || "";
    if (!secret || !rwToken) {
      return Response.json(
        { detail: "Direct upload service is not configured." },
        { status: 503, headers }
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ detail: "Invalid JSON body." }, { status: 400, headers });
    }

    const grant = verifyGrantToken(body?.upload_grant_token, secret);
    if (!grant) {
      return Response.json(
        { detail: "Invalid or expired upload authorization." },
        { status: 401, headers }
      );
    }

    const allowedContentTypes =
      typeof grant.mime_type === "string" && grant.mime_type.length > 0
        ? [grant.mime_type]
        : ["image/*", "video/*"];

    try {
      const clientToken = await generateClientTokenFromReadWriteToken({
        token: rwToken,
        pathname: grant.pathname,
        allowedContentTypes,
        maximumSizeInBytes: grant.max_size_bytes,
        validUntil: Date.now() + 10 * 60 * 1000,
        addRandomSuffix: false,
        allowOverwrite: true,
      });
      return Response.json({ clientToken }, { status: 200, headers });
    } catch (err) {
      console.error("Failed to generate Blob client token:", err instanceof Error ? err.message : "unknown");
      return Response.json(
        { detail: "Could not authorize cloud upload." },
        { status: 500, headers }
      );
    }
  },
};
