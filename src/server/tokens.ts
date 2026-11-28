import "server-only";

import { randomBytes } from "node:crypto";

/** URL-safe random token. 24 bytes = 192 bits — not guessable. */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}
