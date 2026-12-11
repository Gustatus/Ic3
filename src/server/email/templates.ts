/**
 * The shop's e-mails. Each function returns subject + HTML + plain text and
 * does nothing else — no database, no sending — so every mail can be
 * rendered in a test or previewed in admin.
 *
 * Customer mails are Swedish, in IC3's voice: short, direct, no corporate
 * filler. Internal mails (to the shop) are plain and practical.
 */
import type { orderItems, orders, shipments } from "../db/schema";
import { formatOre } from "../money";
import type { ShopSettings } from "../settings";
import {
  C,
  FONT,
  button,
  card,
  esc,
  eyebrow,
  heading,
  heroImage,
  p,
  paragraphs,
  renderEmail,
  rows,
  small,
  toText,
} from "./layout";

type Order = typeof orders.$inferSelect;
type Item = typeof orderItems.$inferSelect;
type Shipment = typeof shipments.$inferSelect;

export type Rendered = { subject: string; html: string; text: string };

export type Ctx = { settings: ShopSettings; siteUrl: string };

const PAYMENT_LABELS: Record<string, string> = {
  swish: "Swish",
  card: "Kort",
  creditcard: "Kort",
  klarna: "Klarna",
  applepay: "Apple Pay",
  googlepay: "Google Pay",
};

export function paymentLabel(method: string | null): string {
  if (!method) return "—";
  return PAYMENT_LABELS[method.toLowerCase()] ?? method;
}

function orderUrl(ctx: Ctx, order: Order): string {
  return `${ctx.siteUrl}/order/${order.publicToken}`;
}

function itemsTable(items: Item[]): string {
  const body = items
    .map(
      (i) =>
        `<tr><td style="padding:10px 0; border-bottom:1px solid ${C.border}; font-family:${FONT}; font-size:14px; color:${C.light};">${esc(i.title)}${i.variantTitle ? `<br /><span style="font-size:12px; color:${C.text};">${esc(i.variantTitle)} · ${i.quantity} st</span>` : `<br /><span style="font-size:12px; color:${C.text};">${i.quantity} st</span>`}</td><td align="right" valign="top" style="padding:10px 0; border-bottom:1px solid ${C.border}; font-family:${FONT}; font-size:14px; color:${C.light}; white-space:nowrap;">${formatOre(i.lineTotalOre)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:12px;">${body}</table>`;
}

function totals(order: Order, settings: ShopSettings): string {
  const pairs: [string, string][] = [
    ["Delsumma", formatOre(order.subtotalOre)],
    ...(order.discountOre > 0
      ? ([[`Rabatt${order.discountCode ? ` (${order.discountCode})` : ""}`, `−${formatOre(order.discountOre)}`]] as [string, string][])
      : []),
    [`Frakt — ${order.shippingLabel}`, order.shippingOre ? formatOre(order.shippingOre) : "Fri frakt"],
    ["Totalt", formatOre(order.totalOre)],
  ];
  const vat =
    settings.vatRegistered && order.vatOre > 0
      ? small(`Varav moms ${formatOre(order.vatOre)}.`)
      : "";
  return rows(pairs, { strongLast: true }) + vat;
}

function addressBlock(order: Order): string {
  const lines = [
    `${order.shipFirstName} ${order.shipLastName}`,
    order.shipAddress1,
    order.shipAddress2,
    `${order.shipPostalCode} ${order.shipCity}`,
  ].filter(Boolean);
  return `<div style="margin-top:12px; font-family:${FONT}; font-size:14px; line-height:1.6; color:${C.light};">${lines.map(esc).join("<br />")}</div>`;
}

function trackingCard(shipment: Shipment, lead: string): string {
  return card(
    eyebrow("Spårningsnummer") +
      `<div style="margin-top:12px; font-family:'Courier New',monospace; font-size:22px; letter-spacing:2px; color:${C.white};">${esc(shipment.trackingNumber)}</div>` +
      p(lead) +
      (shipment.trackingUrl ? button("Spåra paketet", shipment.trackingUrl) : ""),
    { accent: true },
  );
}

/* ------------------------------------------------------------------------ *
 * Customer mails
 * ------------------------------------------------------------------------ */

export function orderConfirmation(
  ctx: Ctx,
  order: Order,
  items: Item[],
  shipment: Shipment | null,
): Rendered {
  const name = order.shipFirstName;
  const hasTracking = Boolean(shipment?.trackingNumber);
  const subject = `Tack för din order #${order.number} — IC3SWEDEN`;
  const intro = hasTracking
    ? "Betalningen är klar och fraktsedeln är redan skapad. Vi packar inom 1–3 arbetsdagar och du får ett mejl till när paketet är på väg."
    : "Betalningen är klar och vi har börjat plocka din order. Du får ett mejl med spårningsnummer så fort paketet lämnar oss — normalt inom 1–3 arbetsdagar.";

  const blocks = [
    heroImage(ctx.siteUrl, "mejl-hero-order.jpg", "IC3 Face-Off Cap"),
    card(
      eyebrow(`Order #${order.number} · bekräftad`) +
        heading(`Tack, ${name}.`) +
        p(esc(intro)) +
        button("Följ din order", orderUrl(ctx, order)),
    ),
    hasTracking
      ? trackingCard(
          shipment!,
          "Spårningen börjar visa något först när paketet lämnats in hos PostNord — det kan dröja någon dag.",
        )
      : "",
    card(
      eyebrow("Din beställning") +
        itemsTable(items) +
        totals(order, ctx.settings) +
        small(`Betalsätt: ${esc(paymentLabel(order.paymentMethod))}`),
    ),
    card(
      eyebrow("Levereras till") +
        addressBlock(order) +
        small(
          `${esc(order.shippingLabel)}. PostNord aviserar via sms till ${esc(order.phone ?? "ditt mobilnummer")}.`,
        ),
    ),
    card(
      eyebrow("Bra att veta") +
        p(
          `Du har 14 dagars ångerrätt från den dag du tar emot varan. Vill du ångra köpet eller har en fråga — svara bara på det här mejlet. Fullständiga <a href="${esc(ctx.siteUrl)}/legal/villkor" style="color:${C.ice};">köpvillkor</a> finns på sajten.`,
        ),
    ),
  ].filter(Boolean);

  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: `Vi har din order #${order.number}. Den packas inom 1–3 arbetsdagar.`,
      blocks,
      footer: { settings: ctx.settings, siteUrl: ctx.siteUrl },
    }),
    text: toText([
      `Tack, ${name}.`,
      "",
      intro,
      "",
      `Order #${order.number}`,
      ...items.map((i) => `${i.quantity} × ${i.title} — ${formatOre(i.lineTotalOre)}`),
      order.discountOre > 0 &&
        `Rabatt${order.discountCode ? ` (${order.discountCode})` : ""}: −${formatOre(order.discountOre)}`,
      `Frakt: ${order.shippingOre ? formatOre(order.shippingOre) : "fri"}`,
      `Totalt: ${formatOre(order.totalOre)}`,
      ctx.settings.vatRegistered && order.vatOre > 0 && `Varav moms: ${formatOre(order.vatOre)}`,
      "",
      hasTracking && `Spårningsnummer: ${shipment!.trackingNumber}`,
      `Följ din order: ${orderUrl(ctx, order)}`,
      "",
      "14 dagars ångerrätt från mottagandet. Svara på mejlet om du har frågor.",
    ]),
  };
}

export function orderShipped(ctx: Ctx, order: Order, shipment: Shipment | null): Rendered {
  const subject = `Din order #${order.number} är på väg — IC3SWEDEN`;
  const blocks = [
    heroImage(ctx.siteUrl, "mejl-hero-skickad.jpg", "IC3 Face-Off Cap"),
    card(
      eyebrow(`Order #${order.number} · skickad`) +
        heading("Nu är den på väg.") +
        p(
          esc(
            "Paketet har lämnat oss och är hos PostNord. Leveransen tar normalt 2–4 arbetsdagar och PostNord aviserar via sms.",
          ),
        ),
    ),
    shipment?.trackingNumber
      ? trackingCard(
          shipment,
          "Visar spårningen inget ännu? Det tar ofta några timmar efter inlämning innan första händelsen syns.",
        )
      : "",
    card(
      eyebrow("Levereras till") +
        addressBlock(order) +
        button("Se din order", orderUrl(ctx, order)),
    ),
  ].filter(Boolean);
  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: `Order #${order.number} har lämnat oss. Spårningsnummer inuti.`,
      blocks,
      footer: { settings: ctx.settings, siteUrl: ctx.siteUrl },
    }),
    text: toText([
      "Nu är den på väg.",
      "",
      `Order #${order.number} har lämnat oss och är hos PostNord.`,
      shipment?.trackingNumber && `Spårningsnummer: ${shipment.trackingNumber}`,
      shipment?.trackingUrl && `Spåra: ${shipment.trackingUrl}`,
      `Din order: ${orderUrl(ctx, order)}`,
    ]),
  };
}

/** Sent when someone asks to log in to "Mitt konto". */
export function loginLink(ctx: Ctx, url: string, minutes: number): Rendered {
  const subject = "Din inloggningslänk — IC3SWEDEN";
  const blocks = [
    card(
      eyebrow("Mitt konto") +
        heading("Logga in.") +
        p(
          esc(
            `Någon — förhoppningsvis du — bad om att få logga in på ic3sweden.se. Länken gäller i ${minutes} minuter och fungerar en gång.`,
          ),
        ) +
        button("Logga in", url) +
        small(
          "Var det inte du? Då behöver du inte göra något — ingen kommer in utan den här länken. Dela den inte med någon.",
        ),
    ),
  ];
  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: `Länken gäller i ${minutes} minuter.`,
      blocks,
      footer: { settings: ctx.settings, siteUrl: ctx.siteUrl },
    }),
    text: toText([
      "Logga in på ic3sweden.se med den här länken:",
      url,
      "",
      `Länken gäller i ${minutes} minuter och fungerar en gång.`,
      "Var det inte du? Då behöver du inte göra något.",
    ]),
  };
}

/** Sent when someone asks for their order link on /spara-order. */
export function orderLink(ctx: Ctx, order: Order): Rendered {
  const subject = `Länk till din order #${order.number} — IC3SWEDEN`;
  const blocks = [
    card(
      eyebrow(`Order #${order.number}`) +
        heading("Här är din order.") +
        p(
          esc(
            "Någon — förhoppningsvis du — bad om länken till den här ordern på ic3sweden.se. Där ser du status, spårningsnummer och vad du beställt.",
          ),
        ) +
        button("Öppna din order", orderUrl(ctx, order)) +
        small("Var det inte du? Då behöver du inte göra något. Länken har bara skickats hit."),
    ),
  ];
  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: `Status och spårning för order #${order.number}.`,
      blocks,
      footer: { settings: ctx.settings, siteUrl: ctx.siteUrl },
    }),
    text: toText([
      `Här är länken till din order #${order.number}:`,
      orderUrl(ctx, order),
      "",
      "Var det inte du som bad om den behöver du inte göra något.",
    ]),
  };
}

export function reviewRequest(
  ctx: Ctx,
  order: Order,
  products: { title: string; reviewUrl: string }[],
): Rendered {
  const subject = "Hur blev det? — IC3SWEDEN";
  const links = products
    .map((pr) => button(`Tyck till om ${pr.title}`, pr.reviewUrl))
    .join("");
  const blocks = [
    card(
      eyebrow(`Order #${order.number}`) +
        heading(`Hur blev det, ${order.shipFirstName}?`) +
        p(
          esc(
            "Du har haft din order några dagar nu. Ett ärligt omdöme — bra eller dåligt — hjälper nästa person att välja, och hjälper oss att göra nästa drop bättre. Det tar en minut.",
          ),
        ) +
        links +
        small("Omdömen publiceras med förnamn och märks som verifierat köp."),
    ),
  ];
  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: "En minut av din tid — berätta vad du tycker.",
      blocks,
      footer: {
        settings: ctx.settings,
        siteUrl: ctx.siteUrl,
        reason: "Du får det här mejlet en gång, eftersom du handlat hos oss.",
      },
    }),
    text: toText([
      `Hur blev det, ${order.shipFirstName}?`,
      "",
      "Lämna gärna ett omdöme — det tar en minut:",
      ...products.map((pr) => `${pr.title}: ${pr.reviewUrl}`),
    ]),
  };
}

export function refundNotice(
  ctx: Ctx,
  order: Order,
  amountOre: number,
  reason: string | null,
): Rendered {
  const subject = `Återbetalning för order #${order.number} — IC3SWEDEN`;
  const blocks = [
    card(
      eyebrow(`Order #${order.number}`) +
        heading("Återbetalning på väg.") +
        p(
          `Vi har återbetalat <strong style="color:${C.white};">${formatOre(amountOre)}</strong> till samma betalsätt som du använde (${esc(paymentLabel(order.paymentMethod))}). Pengarna syns normalt inom 1–5 bankdagar.`,
        ) +
        (reason ? small(`Anledning: ${esc(reason)}`) : "") +
        button("Se din order", orderUrl(ctx, order)),
    ),
  ];
  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: `${formatOre(amountOre)} återbetalas till ditt betalsätt.`,
      blocks,
      footer: { settings: ctx.settings, siteUrl: ctx.siteUrl },
    }),
    text: toText([
      `Vi har återbetalat ${formatOre(amountOre)} för order #${order.number}.`,
      "Pengarna syns normalt inom 1–5 bankdagar.",
      reason && `Anledning: ${reason}`,
    ]),
  };
}

export function clubWelcome(ctx: Ctx, unsubscribeUrl: string): Rendered {
  const subject = "Välkommen in i kylan — du står på listan";
  const benefit = (n: string, title: string, body: string) =>
    `<tr><td valign="top" style="padding:10px 14px 10px 0; font-family:${FONT}; font-size:13px; color:${C.ice};">${n}</td><td style="padding:10px 0; font-family:${FONT}; font-size:14px; line-height:1.55; color:${C.text};"><strong style="color:${C.light};">${esc(title)}</strong> ${esc(body)}</td></tr>`;
  const blocks = [
    heroImage(ctx.siteUrl, "mejl-hero-klubb.jpg", "IC3 Face-Off Cap"),
    card(
      eyebrow("IC3 Klubb") +
        heading("Välkommen in i kylan.") +
        p(
          esc(
            "Du står på listan. Från och med nu får du köplänken till varje drop 24 timmar innan den announceras publikt — och mejl samma dag något är tillbaka i lager.",
          ),
        ) +
        p(esc("Inget konto, inget lösenord, ingen avgift. Allt kommer hit till inkorgen.")) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:20px;">${benefit("01", "24 timmar före.", "Köplänken till varje drop innan den blir publik.")}${benefit("02", "Restock-varning.", "Mejl samma dag en slutsåld modell är tillbaka.")}${benefit("03", "Insyn bakom droppen.", "Skisser, prover och datum före alla andra.")}</table>` +
        button("Se vad som finns nu", `${ctx.siteUrl}/shop`),
    ),
  ];
  return {
    subject,
    html: renderEmail({
      title: subject,
      preheader: "Härifrån får du varje drop 24 timmar före alla andra.",
      blocks,
      footer: {
        settings: ctx.settings,
        siteUrl: ctx.siteUrl,
        unsubscribeUrl,
        reason: "Du får det här mejlet eftersom du gått med i IC3 Klubb.",
      },
    }),
    text: toText([
      "Välkommen in i kylan.",
      "",
      "Du står på listan. Du får köplänken till varje drop 24 timmar före alla andra.",
      `Shop: ${ctx.siteUrl}/shop`,
      `Avregistrera: ${unsubscribeUrl}`,
    ]),
  };
}

export function campaignMail(
  ctx: Ctx,
  campaign: {
    subject: string;
    preheader: string;
    heading: string;
    body: string;
    ctaLabel: string | null;
    ctaUrl: string | null;
  },
  unsubscribeUrl: string,
): Rendered {
  const blocks = [
    card(
      eyebrow("IC3 Klubb") +
        (campaign.heading ? heading(campaign.heading) : "") +
        paragraphs(campaign.body) +
        (campaign.ctaLabel && campaign.ctaUrl ? button(campaign.ctaLabel, campaign.ctaUrl) : ""),
    ),
  ];
  return {
    subject: campaign.subject,
    html: renderEmail({
      title: campaign.subject,
      preheader: campaign.preheader,
      blocks,
      footer: {
        settings: ctx.settings,
        siteUrl: ctx.siteUrl,
        unsubscribeUrl,
        reason: "Du får det här mejlet eftersom du anmält dig till IC3:s utskick.",
      },
    }),
    text: toText([
      campaign.heading,
      "",
      campaign.body,
      "",
      campaign.ctaUrl,
      "",
      `Avregistrera: ${unsubscribeUrl}`,
    ]),
  };
}

/* ------------------------------------------------------------------------ *
 * Internal mails — to the shop
 * ------------------------------------------------------------------------ */

function internal(ctx: Ctx, subject: string, preheader: string, inner: string): Rendered["html"] {
  return renderEmail({
    title: subject,
    preheader,
    blocks: [card(inner)],
    footer: { settings: ctx.settings, siteUrl: ctx.siteUrl, reason: "Internt mejl från butikens system." },
  });
}

export function adminNewOrder(
  ctx: Ctx,
  order: Order,
  items: Item[],
  shipment: Shipment | null,
  opts: { labelAttached: boolean },
): Rendered {
  const name = `${order.shipFirstName} ${order.shipLastName}`;
  const subject = `${order.attention ? "⚠ " : ""}Ny order #${order.number} — ${formatOre(order.totalOre)} — ${name}, ${order.shipCity}`;
  const adminUrl = `${ctx.siteUrl}/admin/ordrar/${order.id}`;

  let label: string;
  if (shipment?.status === "booked" && shipment.trackingNumber) {
    label = opts.labelAttached
      ? `Fraktsedeln är skapad och bifogad som PDF — skriv ut, klistra på, lämna in. Spårningsnummer <strong style="color:${C.white};">${esc(shipment.trackingNumber)}</strong>.`
      : `Fraktsedel finns. Spårningsnummer <strong style="color:${C.white};">${esc(shipment.trackingNumber)}</strong>.`;
  } else if (shipment?.status === "awaiting_manual") {
    label = `<strong style="color:${C.ember};">Boka fraktsedeln i PostNord Portal</strong> och ange spårningsnumret på ordern i admin — då får kunden sitt spårningsmejl.`;
  } else if (shipment?.status === "failed" || shipment?.status === "needs_review") {
    label = `<strong style="color:${C.ember};">Fraktsedeln skapades inte automatiskt:</strong> ${esc(shipment.error ?? "okänt fel")}`;
  } else {
    label = "Fraktsedel är inte bokad ännu.";
  }

  const inner =
    eyebrow(`Ny order · ${paymentLabel(order.paymentMethod)}`) +
    heading(`#${order.number}`) +
    (order.attention
      ? p(`<strong style="color:${C.ember};">Kräver åtgärd:</strong> ${esc(order.attention)}`)
      : "") +
    p(label) +
    itemsTable(items) +
    totals(order, ctx.settings) +
    `<div style="margin-top:20px;">${eyebrow("Skickas till")}</div>` +
    addressBlock(order) +
    small(`${esc(order.email)} · ${esc(order.phone ?? "")}`) +
    (order.customerNote ? p(`Kundens meddelande: ${esc(order.customerNote)}`) : "") +
    button("Öppna ordern", adminUrl);

  return {
    subject,
    html: internal(ctx, subject, `${name} · ${items.map((i) => `${i.quantity} × ${i.title}`).join(", ")}`, inner),
    text: toText([
      `Ny order #${order.number} — ${formatOre(order.totalOre)}`,
      name,
      order.shipAddress1,
      `${order.shipPostalCode} ${order.shipCity}`,
      `${order.email} · ${order.phone ?? ""}`,
      "",
      ...items.map((i) => `${i.quantity} × ${i.title} (${i.sku ?? "—"})`),
      "",
      shipment?.trackingNumber ? `Spårningsnummer: ${shipment.trackingNumber}` : "Fraktsedel: ej bokad",
      order.attention && `KRÄVER ÅTGÄRD: ${order.attention}`,
      adminUrl,
    ]),
  };
}

export function adminAlert(
  ctx: Ctx,
  input: { title: string; message: string; url?: string; urlLabel?: string },
): Rendered {
  const subject = `⚠ ${input.title} — IC3 butik`;
  const inner =
    eyebrow("Kräver åtgärd") +
    heading(input.title) +
    paragraphs(input.message, C.light) +
    (input.url ? button(input.urlLabel ?? "Öppna i admin", input.url) : "");
  return {
    subject,
    html: internal(ctx, subject, input.message.slice(0, 120), inner),
    text: toText([input.title, "", input.message, "", input.url]),
  };
}

export function contactNotification(
  ctx: Ctx,
  msg: { name: string; email: string; topic: string; body: string },
): Rendered {
  const subject = `Kontaktformulär: ${msg.topic} — ${msg.name}`;
  const inner =
    eyebrow("Nytt meddelande") +
    heading(msg.topic) +
    small(`Från ${esc(msg.name)} · <a href="mailto:${esc(msg.email)}" style="color:${C.ice};">${esc(msg.email)}</a>`) +
    paragraphs(msg.body, C.light) +
    small("Svara direkt på det här mejlet — svaret går till kunden.") +
    button("Öppna i admin", `${ctx.siteUrl}/admin/meddelanden`);
  return {
    subject,
    html: internal(ctx, subject, msg.body.slice(0, 120), inner),
    text: toText([`Från: ${msg.name} <${msg.email}>`, `Ämne: ${msg.topic}`, "", msg.body]),
  };
}
