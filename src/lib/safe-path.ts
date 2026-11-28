/**
 * Adresser som innehåller en hemlig nyckel: ordersidan, omdömeslänken och
 * avregistreringslänken. Den som har adressen kommer åt sidan, så den får
 * aldrig skickas vidare till Google Analytics. Nyckeln byts mot ":token".
 */
const SECRET_PATHS = /^\/(order|recension|avregistrera)\/[^/?#]+/;
/** Frågeparametrar som aldrig lämnar sajten. */
const SECRET_PARAMS = ["token", "ref", "email"];

/** Sökväg som är säker att rapportera, eller null om sidan inte ska mätas alls. */
export function safePath(pathname: string, search = ""): string | null {
  // Adminvyn är intern — den mäts inte.
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return null;
  const path = pathname.replace(SECRET_PATHS, "/$1/:token");
  const params = new URLSearchParams(search);
  for (const key of SECRET_PARAMS) params.delete(key);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
