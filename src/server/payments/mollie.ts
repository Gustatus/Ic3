/**
 * Mollie — card, Swish and Klarna through one integration.
 *
 * Written from docs.mollie.com as read on 2026-11-28 (Payments API v2):
 *   create payment   POST   /v2/payments
 *   get payment      GET    /v2/payments/{id}
 *   cancel payment   DELETE /v2/payments/{id}        (422 when not cancelable)
 *   create refund    POST   /v2/payments/{id}/refunds
 *   list methods     GET    /v2/methods?amount[value]=…&amount[currency]=SEK
 *
 * How a payment works here: we create the payment, send the customer to
 * Mollie's hosted page (`_links.checkout.href`), and Mollie calls our webhook
 * with nothing but the payment id. That call is not signed — by design. We
 * never act on it directly; we fetch the payment from Mollie with our API key
 * and act on what Mollie itself says (see sync.ts). This is the verification
 * method Mollie recommends.
 *
 * STATUS: not yet run against Mollie — that needs an API key from the
 * company's own Mollie account. One thing to confirm with the first test key:
 * Mollie's testing page mentions EUR-only testing in one place while showing
 * SEK elsewhere, so check that a SEK test payment goes through.
 */
import "server-only";

import { vatFromGross } from "../money";
import { allocateDiscount } from "../orders/discount-math";
import {
  PaymentProviderError,
  type CreatePaymentInput,
  type CreatePaymentResult,
  type PaymentInfo,
  type PaymentMethodOption,
  type PaymentProvider,
  type PaymentState,
  type RefundInput,
} from "./types";

const BASE = "https://api.mollie.com/v2";

function apiKey(): string | null {
  const key = process.env.MOLLIE_API_KEY?.trim();
  return key && /^(test|live)_/.test(key) ? key : null;
}

export function isMollieConfigured(): boolean {
  return apiKey() !== null;
}

/** True while the shop runs on a test key — no real money moves. */
export function isMollieTestMode(): boolean {
  return apiKey()?.startsWith("test_") ?? false;
}

const value = (ore: number) => (ore / 100).toFixed(2);
const sek = (ore: number) => ({ currency: "SEK", value: value(ore) });
const toOre = (v: string | undefined) => Math.round(Number(v ?? "0") * 100);

type MollieError = { status?: number; title?: string; detail?: string };

async function call<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  opts: { body?: unknown; idempotencyKey?: string } = {},
): Promise<{ status: number; body: T }> {
  const key = apiKey();
  if (!key) throw new PaymentProviderError("Mollie är inte konfigurerat (MOLLIE_API_KEY saknas).");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    Accept: "application/hal+json",
  };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch (err) {
    throw new PaymentProviderError(
      `Ingen kontakt med Mollie: ${err instanceof Error ? err.message : "okänt fel"}`,
    );
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  // 422 on DELETE (not cancelable) and 404 are answers, not failures — the
  // callers below decide what they mean.
  if (!res.ok && res.status !== 422 && res.status !== 404) {
    const e = (body ?? {}) as MollieError;
    throw new PaymentProviderError(
      `Mollie ${res.status}: ${e.detail ?? e.title ?? "okänt fel"}`,
      res.status,
    );
  }
  return { status: res.status, body: body as T };
}

type MolliePayment = {
  id: string;
  mode?: "live" | "test";
  status: "open" | "pending" | "authorized" | "paid" | "canceled" | "expired" | "failed";
  amount: { currency: string; value: string };
  method: string | null;
  isCancelable?: boolean;
  metadata?: { orderId?: string } | null;
  _links?: { checkout?: { href?: string } };
};

const STATES: Record<MolliePayment["status"], PaymentState> = {
  open: "open",
  // The customer has started paying, or the bank has it. Leave it alone.
  pending: "in_progress",
  authorized: "in_progress",
  paid: "paid",
  canceled: "cancelled",
  expired: "expired",
  failed: "failed",
};

function toInfo(p: MolliePayment): PaymentInfo {
  return {
    ref: p.id,
    state: STATES[p.status] ?? "in_progress",
    amountOre: toOre(p.amount?.value),
    currency: p.amount?.currency ?? "SEK",
    method: p.method ?? null,
    orderId: p.metadata?.orderId ?? null,
    checkoutUrl: p._links?.checkout?.href ?? null,
  };
}

/** Mollie's webhook must be reachable from the internet; localhost is rejected. */
function isPublicUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host) && !host.endsWith(".local");
  } catch {
    return false;
  }
}

const METHOD_ORDER = ["swish", "creditcard", "klarna"];
const METHOD_LABELS: Record<string, { label: string; description: string }> = {
  swish: { label: "Swish", description: "Godkänn i Swish-appen." },
  creditcard: { label: "Kort", description: "Visa, Mastercard, Apple Pay, Google Pay." },
  klarna: { label: "Klarna", description: "Betala direkt, senare eller dela upp." },
};

type MollieMethod = {
  id: string;
  description?: string;
  status?: string;
  image?: { svg?: string; size2x?: string };
};

const methodCache = new Map<string, { at: number; value: PaymentMethodOption[] }>();

/** Builds the create-payment body. Exported for tests — pure. */
export function buildPayment(input: CreatePaymentInput): Record<string, unknown> {
  const { order, items } = input;
  const vat = order.vatOre > 0;
  const address = {
    givenName: order.shipFirstName,
    familyName: order.shipLastName,
    streetAndNumber: [order.shipAddress1, order.shipAddress2].filter(Boolean).join(", "),
    postalCode: order.shipPostalCode.replace(/\s/g, ""),
    city: order.shipCity,
    country: order.shipCountry,
    email: order.email,
    ...(order.phone ? { phone: order.phone } : {}),
  };
  const shipRate = items.reduce((m, i) => Math.max(m, i.vatRateBp), 0);
  // Klarna requires order lines, and they must add up to the amount exactly.
  const lines = [
    ...items.map((i) => ({
      type: "physical",
      description: [i.title, i.variantTitle].filter(Boolean).join(" – ").slice(0, 255),
      quantity: i.quantity,
      unitPrice: sek(i.unitPriceOre),
      totalAmount: sek(i.lineTotalOre),
      vatRate: vat ? (i.vatRateBp / 100).toFixed(2) : "0.00",
      vatAmount: sek(vat ? vatFromGross(i.lineTotalOre, i.vatRateBp) : 0),
      ...(i.sku ? { sku: i.sku } : {}),
    })),
    // A discount is its own negative line (one per VAT rate), so the lines
    // still add up to the amount — Klarna refuses the payment otherwise.
    ...allocateDiscount(
      items.map((i) => ({ lineTotalOre: i.lineTotalOre, vatRateBp: i.vatRateBp })),
      order.discountOre ?? 0,
      vat,
    ).map((part) => ({
      type: "discount",
      description: `Rabatt${order.discountCode ? ` – ${order.discountCode}` : ""}`.slice(0, 255),
      quantity: 1,
      unitPrice: sek(-part.amountOre),
      totalAmount: sek(-part.amountOre),
      vatRate: vat ? (part.vatRateBp / 100).toFixed(2) : "0.00",
      vatAmount: sek(-part.vatOre),
    })),
    ...(order.shippingOre > 0
      ? [
          {
            type: "shipping_fee",
            description: `Frakt – ${order.shippingLabel}`.slice(0, 255),
            quantity: 1,
            unitPrice: sek(order.shippingOre),
            totalAmount: sek(order.shippingOre),
            vatRate: vat ? (shipRate / 100).toFixed(2) : "0.00",
            vatAmount: sek(vat ? vatFromGross(order.shippingOre, shipRate) : 0),
          },
        ]
      : []),
  ];
  const method = input.method && METHOD_ORDER.includes(input.method) ? input.method : undefined;
  return {
    amount: sek(order.totalOre),
    description: `IC3SWEDEN order #${order.number}`,
    redirectUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    ...(isPublicUrl(input.webhookUrl) ? { webhookUrl: input.webhookUrl } : {}),
    locale: "sv_SE",
    ...(method ? { method } : {}),
    metadata: { orderId: order.id, orderNumber: String(order.number) },
    billingAddress: address,
    shippingAddress: address,
    lines,
  };
}

export const mollieProvider: PaymentProvider = {
  id: "mollie",

  async listMethods(amountOre: number): Promise<PaymentMethodOption[]> {
    const cacheKey = `${isMollieTestMode()}:${value(amountOre)}`;
    const hit = methodCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.value;
    try {
      const qs = new URLSearchParams({
        "amount[value]": value(amountOre),
        "amount[currency]": "SEK",
        locale: "sv_SE",
        billingCountry: "SE",
      });
      const { body } = await call<{ _embedded?: { methods?: MollieMethod[] } }>(
        "GET",
        `/methods?${qs.toString()}`,
      );
      const methods = (body?._embedded?.methods ?? [])
        // In test mode Mollie also lists methods that are still under review.
        .filter((m) => METHOD_ORDER.includes(m.id) && (!m.status || m.status === "activated" || isMollieTestMode()))
        .sort((a, b) => METHOD_ORDER.indexOf(a.id) - METHOD_ORDER.indexOf(b.id))
        .map((m) => ({
          id: m.id,
          label: METHOD_LABELS[m.id]?.label ?? m.description ?? m.id,
          description: METHOD_LABELS[m.id]?.description,
          imageUrl: m.image?.svg ?? m.image?.size2x ?? null,
        }));
      methodCache.set(cacheKey, { at: Date.now(), value: methods });
      return methods;
    } catch (err) {
      // An empty list is fine: the customer then picks the method on Mollie's page.
      console.error("[mollie] kunde inte hämta betalsätt", err);
      return [];
    }
  },

  async create(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const { body } = await call<MolliePayment>("POST", "/payments", {
      body: buildPayment(input),
    });
    const url = body?._links?.checkout?.href;
    if (!body?.id || !url) {
      throw new PaymentProviderError("Mollie svarade utan betalningslänk.");
    }
    return { ref: body.id, next: { kind: "redirect", url } };
  },

  async fetch(ref: string): Promise<PaymentInfo> {
    if (!/^tr_[A-Za-z0-9]+$/.test(ref)) {
      throw new PaymentProviderError("Ogiltigt betalnings-id.");
    }
    const { status, body } = await call<MolliePayment>("GET", `/payments/${ref}`);
    if (status === 404 || !body?.id) {
      return {
        ref,
        state: "expired",
        amountOre: 0,
        currency: "SEK",
        method: null,
        orderId: null,
        checkoutUrl: null,
      };
    }
    return toInfo(body);
  },

  async cancel(ref: string) {
    const { status, body } = await call<MolliePayment>("GET", `/payments/${ref}`);
    if (status === 404 || !body?.id) return "gone";
    if (body.status === "paid") return "already_paid";
    if (body.status === "pending" || body.status === "authorized") return "in_progress";
    if (body.status !== "open") return "gone";
    // Many open payments cannot be cancelled (cards, for one) — they simply
    // expire at Mollie. If one is paid after we gave up on it, the
    // late-payment path in markOrderPaid still honours it.
    if (!body.isCancelable) return "gone";
    const res = await call<MolliePayment>("DELETE", `/payments/${ref}`);
    return res.status === 422 ? "gone" : "cancelled";
  },

  async refund(input: RefundInput) {
    const { status, body } = await call<{ id?: string; status?: string }>(
      "POST",
      `/payments/${input.ref}/refunds`,
      {
        body: {
          amount: { currency: input.currency, value: value(input.amountOre) },
          description: `Återbetalning order #${input.orderNumber}`.slice(0, 255),
          metadata: { refundId: input.refundId },
        },
        // Same refund row → same key: a retried call cannot refund twice.
        idempotencyKey: `refund-${input.refundId}`,
      },
    );
    if (status === 422 || status === 404 || !body?.id) {
      throw new PaymentProviderError("Mollie kunde inte skapa återbetalningen.", status);
    }
    return { providerRef: body.id };
  },
};
