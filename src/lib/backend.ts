/**
 * Which system runs the shop.
 *
 * "shopify" (default): products and checkout come from Shopify, as before.
 * "own":               products, checkout, orders and stock run on this
 *                      site's own database and payment provider.
 *
 * The switch is one environment variable, NEXT_PUBLIC_SHOP_BACKEND. Leaving
 * it unset keeps everything exactly as it was — so the new shop can be
 * deployed, tested on a preview and switched on (or back off) without a code
 * change. Safe to import from client components.
 */
export type ShopBackend = "own" | "shopify";

export const SHOP_BACKEND: ShopBackend =
  process.env.NEXT_PUBLIC_SHOP_BACKEND === "own" ? "own" : "shopify";

export const isOwnBackend = SHOP_BACKEND === "own";
