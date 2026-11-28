/**
 * Inloggning till /admin.
 *
 * Ett delat lösenord (ADMIN_PASSWORD) och en HMAC-signerad cookie utan
 * serverstate, så sessionen fungerar på serverless.
 *
 * Signeringsnyckeln är ADMIN_SESSION_SECRET när den är satt (minst 32 tecken)
 * — då ligger nyckeln som signerar sessioner inte i samma värde som det man
 * skriver in i ett formulär. Saknas den härleds en nyckel ur lösenordet.
 *
 * Oavsett vilken nyckel som används binds sessionen till lösenordet: byter
 * du ADMIN_PASSWORD blir alla gamla sessioner ogiltiga.
 *
 * Server-only. Importera aldrig från en klientkomponent.
 */
import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ADMIN_COOKIE = "ic3_admin";
/** Sessionens livslängd — en vecka, sedan får man logga in igen. */
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

const password = process.env.ADMIN_PASSWORD;
const explicitSecret = process.env.ADMIN_SESSION_SECRET;

export const isAdminAuthEnabled = Boolean(password && password.length >= 12);

/** Sant när sessioner signeras med en egen hemlighet och inte med lösenordet. */
export const hasDedicatedSessionSecret = Boolean(
  explicitSecret && explicitSecret.length >= 32,
);

function hmac(key: string, payload: string): string {
  return createHmac("sha256", key).update(payload).digest("hex");
}

function signingKey(): string | null {
  if (!password || password.length < 8) return null;
  if (explicitSecret && explicitSecret.length >= 32) return explicitSecret;
  return hmac(password, "ic3-admin-session-key-v2");
}

/** Ändras när lösenordet ändras — gör att ett lösenordsbyte loggar ut alla. */
function passwordFingerprint(): string {
  return hmac(password ?? "", "ic3-admin-password-fingerprint").slice(0, 16);
}

/** Jämförelse som tar lika lång tid oavsett var strängarna skiljer sig. */
function safeEqual(a: string, b: string): boolean {
  // timingSafeEqual kräver samma längd — hasha först så att längden aldrig
  // avslöjar något om det jämförda värdet.
  const hashA = createHmac("sha256", "ic3").update(a, "utf8").digest();
  const hashB = createHmac("sha256", "ic3").update(b, "utf8").digest();
  return timingSafeEqual(hashA, hashB);
}

export function verifyPassword(input: string): boolean {
  if (!password || password.length < 8) return false;
  return safeEqual(input, password);
}

/** Cookie-värde: utgångstid + slumptal + signatur över båda och lösenordets avtryck. */
export function createSessionValue(now = Date.now()): string {
  const key = signingKey();
  if (!key) throw new Error("ADMIN_PASSWORD saknas");
  const expiresAt = Math.floor(now / 1000) + SESSION_MAX_AGE_SECONDS;
  const nonce = randomBytes(9).toString("base64url");
  const signature = hmac(key, `${expiresAt}.${nonce}.${passwordFingerprint()}`);
  return `${expiresAt}.${nonce}.${signature}`;
}

export function isValidSession(
  value: string | undefined,
  now = Date.now(),
): boolean {
  const key = signingKey();
  if (!value || !key) return false;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  const [expiresAt, nonce, signature] = parts;
  if (!/^\d+$/.test(expiresAt) || !nonce || !signature) return false;
  if (Number(expiresAt) * 1000 <= now) return false;
  return safeEqual(
    signature,
    hmac(key, `${expiresAt}.${nonce}.${passwordFingerprint()}`),
  );
}
