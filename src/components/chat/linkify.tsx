import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Turns an answer into safe React nodes: plain text, plus links for the few
 * things that are allowed to be links — pages on this site and the shop's own
 * e-mail address. Anything else the model writes (including full URLs) stays
 * plain text, so an answer can never send a visitor to another site.
 */
const SITE_PATH = /^\/(?:shop|klubb|kontakt|spara-order|legal\/villkor|legal\/integritet|products\/[a-z0-9-]{1,80})$/;

const linkClass = "text-ice underline decoration-ice/40 underline-offset-2 hover:decoration-ice";

export function linkify(text: string, contactEmail: string): ReactNode[] {
  const email = contactEmail.toLowerCase();
  return text.split(/(\s+)/).map((token, i) => {
    if (!token || /^\s+$/.test(token)) return token;
    // Punctuation around a link is kept outside it: "(se /shop)." → ( /shop ).
    const lead = token.match(/^[("'«]+/)?.[0] ?? "";
    const rest = token.slice(lead.length);
    const trail = rest.match(/[.,!?:;)"'»]+$/)?.[0] ?? "";
    const core = trail ? rest.slice(0, -trail.length) : rest;

    if (SITE_PATH.test(core)) {
      return (
        <span key={i}>
          {lead}
          <Link href={core} className={linkClass}>
            {core}
          </Link>
          {trail}
        </span>
      );
    }
    if (core.toLowerCase() === email) {
      return (
        <span key={i}>
          {lead}
          <a href={`mailto:${email}`} className={linkClass}>
            {core}
          </a>
          {trail}
        </span>
      );
    }
    return token;
  });
}
