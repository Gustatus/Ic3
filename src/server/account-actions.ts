"use server";

/**
 * Everything a customer can do under "Mitt konto".
 *
 * Server Actions check that Origin matches Host, which is the CSRF guard.
 * Every action that changes something starts by reading the session — the
 * customer id never comes from the form.
 */
import "server-only";

import { waitUntil } from "@vercel/functions";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { isOwnBackend } from "@/lib/backend";

import {
  consumeLoginToken,
  endAllSessions,
  endSession,
  requestLoginLink,
  setClubMembership,
  updateProfile,
} from "./accounts";
import {
  ACCOUNT_COOKIE,
  clearAccountCookie,
  currentCustomer,
  setAccountCookie,
} from "./account-session";
import type { ActionState } from "./admin/action-types";
import { requestIp } from "./admin/auth";
import { isDbConfigured } from "./db/client";
import { isEmailConfigured } from "./email/send";
import { normalizeEmail } from "./shipping/address";
import { throttle } from "./throttle";

const SENT =
  "Om adressen finns hos oss har vi mejlat en inloggningslänk. Den brukar komma inom någon minut och gäller i 15 minuter — kolla skräpposten om den dröjer.";
const NOT_LOGGED_IN: ActionState = {
  ok: false,
  error: "Du är inte inloggad längre. Logga in igen.",
};

export async function requestLoginAction(_: ActionState, fd: FormData): Promise<ActionState> {
  if (!isOwnBackend || !isDbConfigured) {
    return { ok: false, error: "Inloggningen är inte tillgänglig just nu." };
  }
  const email = normalizeEmail(String(fd.get("email") ?? ""));
  if (!email) return { ok: false, error: "Fyll i din e-postadress." };

  // Per visitor, so the form cannot be used to hammer the database …
  const perIp = await throttle(`konto-login:${requestIp()}`, 6, 15 * 60_000);
  if (!perIp.allowed) {
    return { ok: false, error: "För många försök. Vänta en stund och försök igen." };
  }
  // … and per address, so nobody can make the shop mail a stranger repeatedly.
  // Same answer as a success: the form never tells who is a customer.
  const perEmail = await throttle(`konto-login-mail:${email}`, 3, 60 * 60_000);
  if (perEmail.allowed) {
    // In the background, so the answer takes the same time whether or not
    // the address belongs to a customer.
    waitUntil(
      requestLoginLink(email)
        .then((r) => {
          if (r.url && !isEmailConfigured() && process.env.NODE_ENV !== "production") {
            // Local development without a mail service: the link is only here.
            console.info(`[konto] inloggningslänk (ingen mejltjänst kopplad): ${r.url}`);
          }
        })
        .catch((err) => console.error("[konto] kunde inte skicka inloggningslänk", err)),
    );
  }
  return { ok: true, message: SENT };
}

/** The button on /konto/verifiera. A POST, so a mail scanner's GET cannot use up the link. */
export async function verifyLoginAction(fd: FormData): Promise<void> {
  const token = String(fd.get("t") ?? "");
  const perIp = await throttle(`konto-verify:${requestIp()}`, 20, 15 * 60_000);
  const result = perIp.allowed && isDbConfigured ? await consumeLoginToken(token) : null;
  if (!result) redirect("/konto/logga-in?fel=lank");
  setAccountCookie(result.sessionToken);
  redirect("/konto");
}

export async function logoutAction(): Promise<void> {
  if (isDbConfigured) await endSession(cookies().get(ACCOUNT_COOKIE)?.value);
  clearAccountCookie();
  redirect("/konto/logga-in?ut=1");
}

export async function logoutEverywhereAction(): Promise<void> {
  const customer = await currentCustomer();
  if (customer) await endAllSessions(customer.id);
  clearAccountCookie();
  redirect("/konto/logga-in?ut=1");
}

export async function saveProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const customer = await currentCustomer();
  if (!customer) return NOT_LOGGED_IN;
  const result = await updateProfile(customer.id, {
    firstName: String(fd.get("firstName") ?? ""),
    lastName: String(fd.get("lastName") ?? ""),
    phone: String(fd.get("phone") ?? ""),
  });
  if (!result.ok) return { ok: false, error: result.error };
  revalidatePath("/konto");
  return { ok: true, message: "Uppgifterna är sparade." };
}

export async function setClubAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const customer = await currentCustomer();
  if (!customer) return NOT_LOGGED_IN;
  const member = fd.get("member") === "true";
  await setClubMembership(customer.id, member);
  revalidatePath("/konto");
  return {
    ok: true,
    message: member
      ? "Du är med i IC3 Klubb. Köplänken kommer 24 timmar före varje drop."
      : "Du är avregistrerad. Mejl om dina ordrar får du fortfarande.",
  };
}
