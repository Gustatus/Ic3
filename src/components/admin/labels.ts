/**
 * Svenska etiketter och färgton för varje status, samlat på ett ställe så
 * att en order heter samma sak i listan, på ordersidan och i packkön.
 * Ren data — får importeras från både server- och klientkomponenter.
 */

export type Tone = "ok" | "info" | "warn" | "danger" | "muted";

export const ORDER_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Obetald", tone: "muted" },
  paid: { label: "Betald", tone: "ok" },
  cancelled: { label: "Avbruten", tone: "muted" },
  partially_refunded: { label: "Delvis återbetald", tone: "warn" },
  refunded: { label: "Återbetald", tone: "muted" },
};

export const FULFILLMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  unfulfilled: { label: "Ej packad", tone: "warn" },
  label_created: { label: "Fraktsedel klar", tone: "info" },
  shipped: { label: "Skickad", tone: "ok" },
  delivered: { label: "Levererad", tone: "ok" },
  returned: { label: "Returnerad", tone: "danger" },
};

export const SHIPMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Väntar på bokning", tone: "warn" },
  booking: { label: "Bokas just nu", tone: "warn" },
  awaiting_manual: { label: "Boka i PostNord Portal", tone: "warn" },
  booked: { label: "Fraktsedel bokad", tone: "ok" },
  failed: { label: "Bokningen misslyckades", tone: "danger" },
  needs_review: { label: "Okänt utfall — kontrollera", tone: "danger" },
  voided: { label: "Makulerad", tone: "muted" },
};

export const JOB_STATUS: Record<string, { label: string; tone: Tone }> = {
  queued: { label: "Väntar", tone: "info" },
  running: { label: "Körs", tone: "warn" },
  done: { label: "Klar", tone: "ok" },
  dead: { label: "Gav upp", tone: "danger" },
};

export const EMAIL_STATUS: Record<string, { label: string; tone: Tone }> = {
  sending: { label: "Skickas", tone: "warn" },
  sent: { label: "Skickat", tone: "ok" },
  failed: { label: "Misslyckades", tone: "danger" },
  logged: { label: "Ej skickat (ingen mejltjänst)", tone: "muted" },
};

export const REVIEW_STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: "Förfrågan skickad", tone: "muted" },
  pending: { label: "Väntar på granskning", tone: "warn" },
  approved: { label: "Publicerad", tone: "ok" },
  rejected: { label: "Avvisad", tone: "muted" },
};

export const CAMPAIGN_STATUS: Record<string, { label: string; tone: Tone }> = {
  draft: { label: "Utkast", tone: "warn" },
  sending: { label: "Skickas", tone: "info" },
  sent: { label: "Skickat", tone: "ok" },
};

export const AUDIENCE_LABEL: Record<string, string> = {
  club: "Klubbmedlemmar",
  subscribers: "Alla prenumeranter",
  buyers: "Kunder som handlat (med samtycke)",
};

export const JOB_LABEL: Record<string, string> = {
  "shipment.book": "Boka fraktsedel",
  "shipment.track": "Spåra paket",
  "email.order_confirmation": "Orderbekräftelse till kund",
  "email.admin_new_order": "Ny order-mejl till butiken",
  "email.shipped": "Skickat-mejl till kund",
  "email.review_request": "Omdömesförfrågan till kund",
  "email.refund": "Återbetalningsmejl till kund",
  "email.club_welcome": "Välkomstmejl klubben",
  "email.contact_notification": "Kontaktformulär till butiken",
  "email.admin_alert": "Larm till butiken",
  "alert.low_stock": "Lagerlarm",
  "campaign.send": "Utskick till mottagare",
};

export const TEMPLATE_LABEL: Record<string, string> = {
  order_confirmation: "Orderbekräftelse",
  order_shipped: "Skickat",
  review_request: "Omdömesförfrågan",
  refund: "Återbetalning",
  club_welcome: "Välkommen till klubben",
  admin_new_order: "Ny order (internt)",
  admin_alert: "Larm (internt)",
  low_stock: "Lagerlarm (internt)",
  contact_notification: "Kontaktformulär (internt)",
  campaign: "Utskick",
  campaign_test: "Utskick (test)",
};

export const PAYMENT_LABEL: Record<string, string> = {
  swish: "Swish",
  card: "Kort",
  creditcard: "Kort",
  klarna: "Klarna",
  applepay: "Apple Pay",
  googlepay: "Google Pay",
};

export function paymentLabel(method: string | null | undefined): string {
  if (!method) return "—";
  return PAYMENT_LABEL[method.toLowerCase()] ?? method;
}

export const STOCK_REASON: Record<string, string> = {
  sale: "Försäljning",
  refund_restock: "Återförd vid återbetalning",
  restock: "Inleverans",
  adjustment: "Justering",
  import: "Startsaldo / import",
};

const dateTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const dateOnly = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function fmtDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return Number.isNaN(date.getTime()) ? "—" : dateTime.format(date);
}

export function fmtDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return Number.isNaN(date.getTime()) ? "—" : dateOnly.format(date);
}

/** "för 3 timmar sedan" — grovt, för listor. */
export function fmtAgo(d: Date | string | null | undefined, now = Date.now()): string {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  const mins = Math.round((now - date.getTime()) / 60_000);
  if (mins < 1) return "nyss";
  if (mins < 60) return `${mins} min sedan`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} tim sedan`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "dag" : "dagar"} sedan`;
}
