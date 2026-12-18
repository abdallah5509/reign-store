import bcrypt from "bcryptjs";
import { randomHex, sha256Hex, timingSafeEqualStr } from "./crypto.js";

export const SESSION_COOKIE = "reign_session";
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const COOKIE_PATTERN = /(?:^|;\s*)reign_session=([a-f0-9]{64})(?:;|$)/i;

export function allowedOrigins(env = {}) {
  return new Set(
    String(env.ALLOWED_ORIGINS || "https://abdallah5509.github.io")
      .split(",")
      .map((value) => value.trim().replace(/\/$/, ""))
      .filter((value) => {
        if (!value || value === "*") return false;
        try {
          const parsed = new URL(value);
          return parsed.origin === value && parsed.protocol === "https:";
        } catch {
          return false;
        }
      })
  );
}

export function requestOriginAllowed(request, env = {}) {
  const origin = String(request.headers.get("Origin") || "").replace(/\/$/, "");
  if (!origin) return false;
  let ownOrigin;
  try {
    ownOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }
  return origin === ownOrigin || allowedOrigins(env).has(origin);
}

export function corsHeaders(request, env = {}) {
  const origin = String(request.headers.get("Origin") || "").replace(/\/$/, "");
  if (!origin || origin === new URL(request.url).origin || !allowedOrigins(env).has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin"
  };
}

export function securityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: data: blob:; connect-src 'self' https:; form-action 'self' https://wa.me"
  };
}

export async function verifyAdminPassword(password, passwordHash) {
  if (typeof password !== "string" || !passwordHash || new TextEncoder().encode(password).length > 72) return false;
  try {
    return bcrypt.getRounds(passwordHash) >= 12 && await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
}

export async function createAdminSession(db) {
  const token = randomHex(32);
  const csrfToken = randomHex(32);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const tokenHash = await sha256Hex(token);
  await db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(Date.now()).run();
  await db.prepare(
    "INSERT INTO sessions (token_hash, csrf_token, expires_at) VALUES (?, ?, ?)"
  ).bind(tokenHash, csrfToken, expiresAt).run();
  return { token, csrfToken, expiresAt };
}

function sessionToken(request) {
  return (request.headers.get("Cookie") || "").match(COOKIE_PATTERN)?.[1] || "";
}

export async function getAdminSession(db, request) {
  const token = sessionToken(request);
  if (!db || !token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db.prepare(
    "SELECT csrf_token, expires_at FROM sessions WHERE token_hash = ?"
  ).bind(tokenHash).first();
  if (!row || Number(row.expires_at) <= Date.now()) {
    if (row) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }
  return { tokenHash, csrfToken: row.csrf_token, expiresAt: Number(row.expires_at) };
}

export async function revokeAdminSession(db, request) {
  const token = sessionToken(request);
  if (!db || !token) return;
  const tokenHash = await sha256Hex(token);
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
}

export function validCsrfRequest(request, session, env = {}) {
  return Boolean(
    session &&
    requestOriginAllowed(request, env) &&
    timingSafeEqualStr(request.headers.get("X-CSRF-Token") || "", session.csrfToken)
  );
}

export function sessionCookie(request, env, token, maxAge = 28800) {
  const origin = String(request.headers.get("Origin") || "").replace(/\/$/, "");
  const crossOrigin = origin && origin !== new URL(request.url).origin && allowedOrigins(env).has(origin);
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=${crossOrigin ? "None" : "Strict"}`;
}

export async function hitRateLimit(db, bucketKey, maxRequests = 120, windowMs = 60_000) {
  const now = Date.now();
  const windowStart = Math.floor(now / windowMs) * windowMs;
  await db.prepare(
    "INSERT INTO rate_limits (bucket_key, window_start, request_count) VALUES (?, ?, 1) ON CONFLICT(bucket_key) DO UPDATE SET request_count = CASE WHEN rate_limits.window_start = excluded.window_start THEN rate_limits.request_count + 1 ELSE 1 END, window_start = excluded.window_start"
  ).bind(bucketKey, windowStart).run();
  const state = await db.prepare("SELECT request_count FROM rate_limits WHERE bucket_key = ?").bind(bucketKey).first();
  const count = Number(state?.request_count || 0);
  const resetAt = windowStart + windowMs;
  if (count % 100 === 0) await db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(now - 24 * 60 * 60 * 1000).run().catch(() => {});
  return { allowed: count <= maxRequests, remaining: Math.max(0, maxRequests - count), retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
}

export async function logSecurity(env, event, detail = "") {
  const message = `event=${event} detail=${String(detail).replace(/[\r\n]/g, " ").slice(0, 160)}`;
  console.warn("[REIGN security]", message);
  const webhook = String(env.SECURITY_ALERT_WEBHOOK || "");
  try {
    if (webhook && new URL(webhook).protocol === "https:") {
      await fetch(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: `REIGN security alert: ${message}` })
      });
    }
  } catch {
    console.error("[REIGN security] alert delivery failed");
  }
}
