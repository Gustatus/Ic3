/**
 * The logged-in customer for the current request.
 *
 * Read this only in pages under /konto and in the account actions. Reading a
 * cookie makes a page dynamic, so it must never be called from the shared
 * layout or header — that would turn off caching for the whole storefront.
 */
import "server-only";

import { cookies } from "next/headers";

import { customerForSession, SESSION_DAYS, type AccountCustomer } from "./accounts";
import { isDbConfigured } from "./db/client";

/** Separate from the admin cookie: a customer session is never an admin one. */
export const ACCOUNT_COOKIE = "ic3_konto";

export async function currentCustomer(): Promise<AccountCustomer | null> {
  if (!isDbConfigured) return null;
  return customerForSession(cookies().get(ACCOUNT_COOKIE)?.value);
}

export function setAccountCookie(sessionToken: string): void {
  cookies().set(ACCOUNT_COOKIE, sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export function clearAccountCookie(): void {
  cookies().delete(ACCOUNT_COOKIE);
}
