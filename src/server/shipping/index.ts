import "server-only";

import { isPostnordConfigured, postnordCarrier } from "./postnord";
import { simulatedCarrier } from "./simulated";
import type { Carrier } from "./types";

/**
 * How labels are made right now:
 * - "postnord":  booked automatically through PostNord's API.
 * - "manual":    the order lands in the pack queue; someone books the label in
 *                PostNord Portal and pastes the tracking number into admin.
 * - "simulated": local testing only — dummy label, dummy tracking number.
 */
export type ShippingMode = "postnord" | "manual" | "simulated";

function isProduction(): boolean {
  return (
    process.env.VERCEL_ENV === "production" ||
    (process.env.NODE_ENV === "production" && !process.env.VERCEL_ENV)
  );
}

export function shippingMode(): ShippingMode {
  const forced = process.env.SHIPPING_MODE;
  if (forced === "manual") return "manual";
  if (forced === "simulated") return isProduction() ? "manual" : "simulated";
  return isPostnordConfigured() ? "postnord" : "manual";
}

/** The carrier that books automatically, or null in manual mode. */
export function getCarrier(): Carrier | null {
  const mode = shippingMode();
  if (mode === "postnord") return postnordCarrier;
  if (mode === "simulated") return simulatedCarrier;
  return null;
}

/** Tracking works whenever a PostNord key exists — also for manually booked labels. */
export function getTracker(): Carrier | null {
  return isPostnordConfigured() ? postnordCarrier : null;
}
