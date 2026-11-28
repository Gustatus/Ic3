/**
 * The shop talks to "a payment provider", not to a specific company. Each
 * provider (Mollie, Stripe, the local dev simulator) implements this
 * interface, so changing provider is one file — not a rewrite of the order
 * logic.
 */
import type { orderItems, orders } from "../db/schema";

export type OrderRow = typeof orders.$inferSelect;
export type OrderItemRow = typeof orderItems.$inferSelect;

export type PaymentState =
  | "open" // created, customer has not paid yet
  | "in_progress" // customer is paying / bank is processing — do not cancel
  | "paid"
  | "failed"
  | "cancelled"
  | "expired";

export type PaymentInfo = {
  ref: string;
  state: PaymentState;
  /** Amount actually paid/authorised, in öre. */
  amountOre: number;
  currency: string;
  /** swish, card, klarna … as the provider names it. */
  method: string | null;
  /** Our order id, read back from the provider's metadata. */
  orderId: string | null;
  /** Where to send the customer to pay, while the payment is still open. */
  checkoutUrl: string | null;
};

export type CreatePaymentInput = {
  order: OrderRow;
  items: OrderItemRow[];
  /** Method the customer picked on our checkout page, if the provider wants it. */
  method?: string | null;
  /** Absolute URLs. */
  returnUrl: string;
  cancelUrl: string;
  webhookUrl: string;
};

export type CreatePaymentResult = {
  ref: string;
  /**
   * redirect: send the browser to this URL to pay.
   * client: the page finishes the payment itself with this secret.
   */
  next: { kind: "redirect"; url: string } | { kind: "client"; clientSecret: string };
};

export type PaymentMethodOption = {
  id: string;
  label: string;
  description?: string;
  imageUrl?: string | null;
};

export type RefundInput = {
  ref: string;
  amountOre: number;
  currency: string;
  reason?: string;
  /** Our refund row id — sent to the provider so a retried call cannot refund twice. */
  refundId: string;
  orderNumber: number;
};

export interface PaymentProvider {
  readonly id: string;
  /** Methods to show on the checkout page for this amount. */
  listMethods(amountOre: number): Promise<PaymentMethodOption[]>;
  create(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  /** Ask the provider what the truth is — never trust a webhook body alone. */
  fetch(ref: string): Promise<PaymentInfo>;
  /** Stop an unpaid payment so it cannot be completed later. */
  cancel(ref: string): Promise<"cancelled" | "already_paid" | "in_progress" | "gone">;
  refund(input: RefundInput): Promise<{ providerRef: string }>;
}

export class PaymentProviderError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "PaymentProviderError";
  }
}
