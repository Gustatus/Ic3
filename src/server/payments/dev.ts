/**
 * Local payment simulator.
 *
 * Lets the whole chain — order, payment notification, stock, label, e-mail —
 * run on a laptop with no payment account. It sends the customer to a test
 * page with "approve" and "decline" buttons instead of to a bank.
 *
 * It can never be active in production: index.ts refuses to return it there.
 */
import "server-only";

import type {
  CreatePaymentInput,
  CreatePaymentResult,
  PaymentInfo,
  PaymentMethodOption,
  PaymentProvider,
  PaymentState,
  RefundInput,
} from "./types";

type DevPayment = {
  url: string;
  state: PaymentState;
  amountOre: number;
  currency: string;
  method: string | null;
  orderId: string;
  token: string;
};

// Survives hot reloads in `next dev`.
const store = ((globalThis as unknown as { __ic3devpay?: Map<string, DevPayment> })
  .__ic3devpay ??= new Map<string, DevPayment>());

export const devRefunds: RefundInput[] = [];

export const devProvider: PaymentProvider & {
  /** Test hook: decide how the simulated payment ends. */
  settle(ref: string, state: PaymentState, method?: string): void;
  refFor(token: string): string | null;
} = {
  id: "dev",

  async listMethods(): Promise<PaymentMethodOption[]> {
    return [
      { id: "swish", label: "Swish", description: "Testläge — ingen riktig betalning" },
      { id: "card", label: "Kort", description: "Testläge — ingen riktig betalning" },
      { id: "klarna", label: "Klarna", description: "Testläge — ingen riktig betalning" },
    ];
  },

  async create(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const ref = `dev_${input.order.id}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const url = new URL("/kassa/testbetalning", input.returnUrl);
    url.searchParams.set("ref", ref);
    url.searchParams.set("token", input.order.publicToken);
    store.set(ref, {
      url: url.toString(),
      state: "open",
      amountOre: input.order.totalOre,
      currency: input.order.currency,
      method: input.method ?? null,
      orderId: input.order.id,
      token: input.order.publicToken,
    });
    return { ref, next: { kind: "redirect", url: url.toString() } };
  },

  async fetch(ref: string): Promise<PaymentInfo> {
    const p = store.get(ref);
    if (!p) {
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
    return {
      ref,
      state: p.state,
      amountOre: p.amountOre,
      currency: p.currency,
      method: p.method,
      orderId: p.orderId,
      checkoutUrl: p.state === "open" ? p.url : null,
    };
  },

  async cancel(ref: string) {
    const p = store.get(ref);
    if (!p) return "gone";
    if (p.state === "paid") return "already_paid";
    if (p.state === "in_progress") return "in_progress";
    p.state = "cancelled";
    return "cancelled";
  },

  async refund(input: RefundInput) {
    devRefunds.push(input);
    return { providerRef: `dev_re_${input.refundId}` };
  },

  settle(ref, state, method) {
    const p = store.get(ref);
    if (!p) throw new Error(`Okänd testbetalning: ${ref}`);
    p.state = state;
    if (method) p.method = method;
  },

  refFor(token) {
    for (const [ref, p] of store) if (p.token === token) return ref;
    return null;
  },
};
