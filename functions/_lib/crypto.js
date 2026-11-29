const encoder = new TextEncoder();

export function timingSafeEqualStr(a, b) {
  const bytesA = encoder.encode(String(a ?? ""));
  const bytesB = encoder.encode(String(b ?? ""));
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] || 0) ^ (bytesB[i] || 0);
  }
  return diff === 0;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(text)));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(String(message)));
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function resolveAuthSecret(env) {
  if (env && env.ADMIN_SECRET) return String(env.ADMIN_SECRET);
  const pin = getAdminPin(env);
  return sha256Hex(`reign::${pin}::secret-v2`);
}

export function getAdminPin(env) {
  return String((env && env.ADMIN_PIN) || "").trim();
}

export async function createAdminToken(env, ttlMs = 7 * 24 * 60 * 60 * 1000) {
  const secret = await resolveAuthSecret(env);
  const expiry = Date.now() + ttlMs;
  const sig = await hmacSha256Hex(secret, String(expiry));
  return `${expiry}.${sig}`;
}

export async function isValidAdminToken(token, env) {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expiry, sig] = parts;
  if (!expiry || !sig || Number(expiry) < Date.now()) return false;
  const secret = await resolveAuthSecret(env);
  const expected = await hmacSha256Hex(secret, expiry);
  return timingSafeEqualStr(sig, expected);
}

export async function isAdminRequest(request, env) {
  const pin = getAdminPin(env);
  if (!pin) return false;
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return isValidAdminToken(token, env);
}

export function randomHex(byteCount = 16) {
  const buf = new Uint8Array(byteCount);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => b.toString(16).padStart(2, "0")).join("");
}

export function base64ToUint8Array(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
