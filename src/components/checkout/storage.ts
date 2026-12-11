/**
 * What the checkout keeps in the browser between page loads.
 *
 * sessionStorage on purpose: it holds a name and an address, and it should be
 * gone when the tab is closed — not sit on a shared computer for weeks the
 * way localStorage would.
 */

export const FORM_KEY = "ic3.checkout.form.v1";
export const ATTEMPT_KEY = "ic3.checkout.attempt.v1";

export type StoredForm = {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  address1: string;
  address2: string;
  postalCode: string;
  city: string;
  customerNote: string;
  marketingOptIn: boolean;
  /** "Skapa konto" (default) or guest. Missing in forms stored before accounts. */
  createAccount?: boolean;
  confirmNoHouseNumber: boolean;
  shippingMethod: string | null;
  paymentMethod: string | null;
  /** The code the customer applied. Missing in forms stored before codes existed. */
  discountCode?: string | null;
};

/**
 * One checkout attempt. `key` is sent to the server as the checkout's id:
 * sending the same key twice returns the same order instead of creating two.
 * `signature` is the cart + details the key was made for — when they change,
 * a new key is made and the old order is named in `supersedes` so the server
 * can release its stock.
 */
export type Attempt = {
  key: string;
  signature: string;
  orderToken: string | null;
  supersedes: string | null;
};

export function readSession<T>(key: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeSession(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or full storage — the checkout works without it.
  }
}

export function removeSession(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** crypto.randomUUID needs a secure context; fall back rather than fail. */
export function newCheckoutKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `co-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
