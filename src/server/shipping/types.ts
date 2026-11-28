/**
 * Carrier interface. PostNord's API, the manual "book it in the portal" mode
 * and the local simulator all look the same to the order pipeline.
 */

export type BookInput = {
  orderNumber: number;
  /** Counts up on each attempt, so a rebooking gets a fresh message id. */
  attempt: number;
  /** Service key from the shipping method, e.g. "home_small". */
  service: string;
  weightGrams: number;
  receiver: {
    name: string;
    address1: string;
    address2: string | null;
    postalCode: string;
    city: string;
    countryCode: string;
    email: string;
    phone: string | null;
  };
  sender: {
    name: string;
    address1: string;
    postalCode: string;
    city: string;
    countryCode: string;
    phone: string;
    email: string;
  };
};

export type BookResult = {
  trackingNumber: string;
  trackingUrl: string;
  labelPdf: Buffer;
  labelFormat: string;
  serviceCode: string;
  /** Trimmed carrier response, kept for support cases (never the label bytes). */
  raw: unknown;
};

export type TrackState =
  | "registered" // carrier knows about it, parcel not handed in yet
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "problem"; // returned, refused, stopped — needs a human

export type TrackResult = {
  state: TrackState;
  code: string;
  text: string;
  at: Date | null;
};

export interface Carrier {
  readonly id: string;
  book(input: BookInput): Promise<BookResult>;
  track?(trackingNumber: string): Promise<TrackResult | null>;
}

/** The carrier said no (bad address, unknown service). Nothing was booked. */
export class CarrierRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CarrierRejectedError";
  }
}

/** Our setup is wrong (key, customer number, sender address). Nothing was booked. */
export class CarrierConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CarrierConfigError";
  }
}

/** The carrier is busy and did NOT process the request. Safe to try again later. */
export class CarrierBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CarrierBusyError";
  }
}

/**
 * We do not know whether the booking went through (timeout, connection lost
 * mid-request, server error). Retrying could buy a second label, so this is
 * never retried automatically.
 */
export class CarrierUnknownOutcomeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CarrierUnknownOutcomeError";
  }
}

export function trackingUrlFor(trackingNumber: string): string {
  return `https://tracking.postnord.com/se/?id=${encodeURIComponent(trackingNumber)}`;
}
