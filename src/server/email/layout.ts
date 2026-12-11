/**
 * Shared building blocks for every e-mail the shop sends.
 *
 * Same look as the storefront: dark (#050b14), ice-blue accent, 600 px wide.
 * Tables and inline CSS only, so it survives Gmail, Outlook and Apple Mail.
 * Everything that comes from a customer or from the database goes through
 * esc() — an e-mail is HTML, and a name like "<b>" must not become markup.
 */
import type { ShopSettings } from "../settings";

export const FONT = "'Helvetica Neue',Helvetica,Arial,sans-serif";
export const C = {
  bg: "#050b14",
  card: "#0b1a2b",
  border: "#1c3047",
  ice: "#99dffb",
  text: "#93a7bd",
  light: "#e7eef8",
  white: "#ffffff",
  ember: "#ff6b4a",
};

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Plain text with line breaks → safe HTML paragraphs. */
export function paragraphs(text: string, color = C.text): string {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:16px 0 0 0; font-family:${FONT}; font-size:15px; line-height:1.65; color:${color};">${esc(p).replace(/\n/g, "<br />")}</p>`,
    )
    .join("");
}

export function eyebrow(text: string): string {
  return `<div style="font-family:${FONT}; font-size:11px; letter-spacing:3px; text-transform:uppercase; color:${C.ice};">${esc(text)}</div>`;
}

export function heading(text: string): string {
  return `<h1 style="margin:14px 0 0 0; font-family:${FONT}; font-size:32px; line-height:1.1; font-weight:800; letter-spacing:1px; text-transform:uppercase; color:${C.white};">${esc(text)}</h1>`;
}

export function p(html: string, color = C.text): string {
  return `<p style="margin:16px 0 0 0; font-family:${FONT}; font-size:15px; line-height:1.65; color:${color};">${html}</p>`;
}

export function small(html: string): string {
  return `<p style="margin:12px 0 0 0; font-family:${FONT}; font-size:12px; line-height:1.6; color:${C.text};">${html}</p>`;
}

export function button(label: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px;"><tr><td align="center" bgcolor="${C.ice}" style="border-radius:4px;"><a href="${esc(href)}" style="display:inline-block; padding:15px 34px; font-family:${FONT}; font-size:14px; font-weight:700; letter-spacing:2px; text-transform:uppercase; color:${C.bg}; text-decoration:none;">${esc(label)}</a></td></tr></table>`;
}

export function card(inner: string, opts: { accent?: boolean; image?: { src: string; alt: string } } = {}): string {
  const border = opts.accent ? C.ice : C.border;
  // A photo across the top of the card. Fixed 2:1, so it never jumps while loading.
  const image = opts.image
    ? `<tr><td style="padding:0; line-height:0; font-size:0;"><img src="${esc(opts.image.src)}" width="600" alt="${esc(opts.image.alt)}" style="display:block; width:100%; max-width:600px; height:auto; border:0; border-radius:14px 14px 0 0;" /></td></tr>`
    : "";
  return `<tr><td style="padding:0 0 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${C.card}; border:1px solid ${border}; border-radius:14px; overflow:hidden;">${image}<tr><td style="padding:32px;">${inner}</td></tr></table></td></tr>`;
}

/** Absolute URL for an image path, so mail clients can load it. */
export function absoluteUrl(siteUrl: string, path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${siteUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;
}

/** Two-column rows: label left, value right. */
export function rows(pairs: [string, string][], opts: { strongLast?: boolean } = {}): string {
  const body = pairs
    .map(([label, value], i) => {
      const strong = opts.strongLast && i === pairs.length - 1;
      const color = strong ? C.white : C.light;
      const weight = strong ? "700" : "400";
      const size = strong ? "17px" : "14px";
      const top = strong ? `border-top:1px solid ${C.border}; padding-top:14px;` : "";
      return `<tr><td style="padding:6px 0; font-family:${FONT}; font-size:14px; color:${C.text}; ${top}">${esc(label)}</td><td align="right" style="padding:6px 0; font-family:${FONT}; font-size:${size}; font-weight:${weight}; color:${color}; ${top}">${value}</td></tr>`;
    })
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:16px;">${body}</table>`;
}

export type FooterOptions = {
  settings: ShopSettings;
  siteUrl: string;
  /** Marketing mail must carry a working opt-out link. */
  unsubscribeUrl?: string;
  /** One line explaining why the recipient got this mail. */
  reason?: string;
};

function footer(o: FooterOptions): string {
  const c = o.settings.company;
  const address = [c.address1, [c.postalCode, c.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const company = [
    c.legalName,
    c.orgNumber ? `org.nr ${c.orgNumber}` : "",
    address,
  ]
    .filter(Boolean)
    .map(esc)
    .join(" · ");
  const unsub = o.unsubscribeUrl
    ? `<br /><a href="${esc(o.unsubscribeUrl)}" style="color:${C.text}; text-decoration:underline;">Avregistrera dig</a>`
    : "";
  const reason = o.reason ? `${esc(o.reason)}<br />` : "";
  return `<tr><td align="center" style="padding:8px 16px 0 16px; font-family:${FONT}; font-size:12px; line-height:1.7; color:#5f738a;">${reason}Frågor? Svara på det här mejlet eller skriv till <a href="mailto:${esc(c.email)}" style="color:${C.ice}; text-decoration:none;">${esc(c.email)}</a>.<br />${company}${unsub}</td></tr>`;
}

export function renderEmail(input: {
  title: string;
  /** Hidden preview line shown next to the subject in the inbox. */
  preheader: string;
  /** Already-escaped <tr> blocks (use card()). */
  blocks: string[];
  footer: FooterOptions;
}): string {
  const logo = `${input.footer.siteUrl}/images/brand/Loga-ic3.png`;
  return `<!DOCTYPE html>
<html lang="sv">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="dark" />
<title>${esc(input.title)}</title>
</head>
<body style="margin:0; padding:0; background-color:${C.bg}; -webkit-font-smoothing:antialiased;">
<div style="display:none; max-height:0; overflow:hidden; opacity:0; color:transparent;">${esc(input.preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${C.bg};">
<tr><td align="center" style="padding:32px 16px 48px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px; max-width:100%;">
<tr><td align="center" style="padding:8px 0 28px 0;">
<img src="${esc(logo)}" width="56" height="56" alt="IC3SWEDEN" style="display:block; border:0; width:56px; height:auto;" />
<div style="margin-top:12px; font-family:${FONT}; font-size:20px; font-weight:700; letter-spacing:6px; color:${C.light}; text-transform:uppercase;">IC3SWEDEN</div>
</td></tr>
${input.blocks.join("\n")}
${footer(input.footer)}
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Rough plain-text version for clients that do not render HTML. */
export function toText(lines: (string | null | undefined | false)[]): string {
  return lines.filter((l): l is string => typeof l === "string").join("\n");
}
