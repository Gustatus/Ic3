/**
 * PostNord Booking API (v3) and Track & Trace (v7).
 *
 * Written from PostNord's published specification as read on 2026-11-28:
 *   - Booking: developer.postnord.com → "Booking APIs" 3.5.29.1
 *     POST /rest/shipment/v3/edi/labels/pdf
 *   - Request shape: the "Varubrev (86)" example in guide.developer.postnord.com
 *   - Service codes: developer.postnord.com/edi/serviceCode
 *   - Tracking: "shipment-v7-trackandtrace-findbyidentifier-public"
 *
 * STATUS: not yet run against PostNord. It needs an API key that PostNord
 * issues to the account holder, and PostNord states that label output for
 * letter services must be approved by them before go-live. Until a sandbox
 * booking has succeeded, treat this file as unproven. The first sandbox call
 * settles two open points: whether service 86 returns a PDF from this
 * endpoint, and whether labelType=small (75×105 mm) is honoured for it.
 *
 * PostNord documents no idempotency for bookings — the "booking" marker in
 * book.ts is what prevents a double booking, not anything in here.
 */
import "server-only";

import {
  CarrierBusyError,
  CarrierConfigError,
  CarrierRejectedError,
  CarrierUnknownOutcomeError,
  trackingUrlFor,
  type BookInput,
  type BookResult,
  type Carrier,
  type TrackResult,
  type TrackState,
} from "./types";

const SANDBOX = "https://atapi2.postnord.com";
const PRODUCTION = "https://api2.postnord.com";

/** Service key (from the shipping method) → PostNord basicServiceCode. */
export const POSTNORD_SERVICES: Record<string, { code: string; name: string }> = {
  // Formerly "Varubrev 1:a klass". Max 3 kg, traceable, delivered to the mailbox.
  home_small: { code: "86", name: "PostNord Home Small Prio" },
  // Formerly "Varubrev Ekonomi".
  home_small_economy: { code: "11", name: "PostNord Home Small" },
};

export type PostnordConfig = {
  apiKey: string;
  customerNumber: string;
  /** Issued by PostNord for production use; optional in the sandbox. */
  applicationId: number | null;
  /** Name PostNord registered with the applicationId; defaults to "IC3SWEDEN". */
  applicationName: string;
  baseUrl: string;
  labelType: "standard" | "small";
  paperSize: "A4" | "A5" | "A6" | "LABEL";
};

export function postnordConfig(): PostnordConfig | null {
  const apiKey = process.env.POSTNORD_API_KEY?.trim();
  const customerNumber = process.env.POSTNORD_CUSTOMER_NUMBER?.replace(/\s/g, "");
  if (!apiKey || !customerNumber) return null;
  const appId = Number(process.env.POSTNORD_APPLICATION_ID);
  // Sandbox unless production is asked for by name — a half-finished setup
  // must never create real, billable shipments.
  const production = process.env.POSTNORD_ENV === "production";
  const labelType = process.env.POSTNORD_LABEL_TYPE === "small" ? "small" : "standard";
  const paper = process.env.POSTNORD_PAPER_SIZE;
  return {
    apiKey,
    customerNumber,
    applicationId: Number.isInteger(appId) && appId > 0 ? appId : null,
    applicationName: process.env.POSTNORD_APPLICATION_NAME?.trim() || "IC3SWEDEN",
    baseUrl: process.env.POSTNORD_API_BASE ?? (production ? PRODUCTION : SANDBOX),
    labelType,
    paperSize:
      paper === "A4" || paper === "A5" || paper === "A6" || paper === "LABEL" ? paper : "LABEL",
  };
}

export function isPostnordConfigured(): boolean {
  return postnordConfig() !== null;
}

export function isPostnordProduction(): boolean {
  return postnordConfig()?.baseUrl === PRODUCTION;
}

const kg = (grams: number) => Math.max(Math.round(grams) / 1000, 0.01);
const digits = (s: string) => s.replace(/\D/g, "");

/** Builds the booking message. Pure — unit-tested against PostNord's example. */
export function buildBooking(
  input: BookInput,
  cfg: Pick<PostnordConfig, "customerNumber" | "applicationId"> &
    Partial<Pick<PostnordConfig, "applicationName">>,
  now: Date = new Date(),
): Record<string, unknown> {
  const service = POSTNORD_SERVICES[input.service];
  if (!service) {
    throw new CarrierConfigError(`Okänd PostNord-tjänst "${input.service}".`);
  }
  if (!input.sender.address1 || !input.sender.postalCode || !input.sender.city) {
    throw new CarrierConfigError(
      "Avsändaradress saknas. Fyll i den under Inställningar i admin.",
    );
  }
  const weight = { value: kg(input.weightGrams), unit: "KGM" };
  const streets = [input.receiver.address1, input.receiver.address2].filter(
    (s): s is string => Boolean(s && s.trim()),
  );
  return {
    messageDate: now.toISOString(),
    messageFunction: "Instruction",
    // The guide caps this at 14 characters.
    messageId: `IC3-${input.orderNumber}-${input.attempt}`.slice(0, 14),
    application: {
      ...(cfg.applicationId ? { applicationId: cfg.applicationId } : {}),
      name: cfg.applicationName ?? "IC3SWEDEN",
      version: "1.0",
    },
    updateIndicator: "Original",
    shipment: [
      {
        shipmentIdentification: { shipmentId: "0" },
        dateAndTimes: { loadingDate: now.toISOString() },
        service: { basicServiceCode: service.code, additionalServiceCode: [] },
        freeText: [],
        numberOfPackages: { value: 1 },
        totalGrossWeight: weight,
        parties: {
          consignor: {
            issuerCode: "Z12", // PostNord Sweden
            partyIdentification: {
              partyId: cfg.customerNumber,
              partyIdType: "160", // customer number
            },
            party: {
              nameIdentification: { name: input.sender.name },
              address: {
                streets: [input.sender.address1],
                postalCode: digits(input.sender.postalCode),
                city: input.sender.city,
                countryCode: input.sender.countryCode,
              },
            },
          },
          consignee: {
            party: {
              nameIdentification: { name: input.receiver.name },
              address: {
                streets,
                postalCode: digits(input.receiver.postalCode),
                city: input.receiver.city,
                countryCode: input.receiver.countryCode,
              },
              // Services 11 and 86 require SMS and/or e-mail for the consignee.
              contact: {
                contactName: input.receiver.name,
                emailAddress: input.receiver.email,
                ...(input.receiver.phone ? { smsNo: input.receiver.phone } : {}),
              },
            },
          },
        },
        goodsItem: [
          {
            packageTypeCode: "PC",
            items: [
              {
                itemIdentification: { itemId: "0", itemIdType: "S10" },
                grossWeight: weight,
                references: [
                  { referenceNo: String(input.orderNumber), referenceType: "CU" },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

type Fault = { faultCode?: string; explanationText?: string };
type BookingResponse = {
  bookingResponse?: {
    bookingId?: string;
    idInformation?: {
      status?: string;
      ids?: { idType?: string; value?: string; printId?: string }[];
      urls?: { type?: string; url?: string }[];
      errorResponse?: { message?: string; compositeFault?: { faults?: Fault[] } };
    }[];
  };
  labelPrintout?: {
    printout?: { labelFormat?: string; encoding?: string; data?: string; type?: string };
  }[];
  message?: string;
  compositeFault?: { faults?: Fault[] };
};

function faultText(body: BookingResponse | null, fallback: string): string {
  const faults = [
    ...(body?.compositeFault?.faults ?? []),
    ...(body?.bookingResponse?.idInformation?.flatMap(
      (i) => i.errorResponse?.compositeFault?.faults ?? [],
    ) ?? []),
  ];
  const text = faults
    .map((f) => [f.faultCode, f.explanationText].filter(Boolean).join(": "))
    .filter(Boolean)
    .join(" · ");
  return text || body?.message || fallback;
}

/** Reads a booking response. Pure — unit-tested with a documented-shape fixture. */
export function parseBooking(
  body: BookingResponse,
  serviceCode: string,
): BookResult {
  const info = body.bookingResponse?.idInformation?.[0];
  if (!info || info.status === "FAIL") {
    throw new CarrierRejectedError(faultText(body, "PostNord avvisade bokningen."));
  }
  const trackingNumber = info.ids?.find((i) => i.idType === "itemId")?.value ?? info.ids?.[0]?.value;
  const printout = body.labelPrintout?.find((l) => l.printout?.data)?.printout;
  if (!trackingNumber || !printout?.data) {
    // Booked, but the response is not what the spec describes. A human must
    // look — retrying would book again.
    throw new CarrierUnknownOutcomeError(
      "PostNord svarade utan kolli-id eller etikett. Kontrollera i PostNord Portal om en fraktsedel skapades.",
    );
  }
  const url = info.urls?.find((u) => u.type === "TRACKING")?.url;
  return {
    trackingNumber,
    trackingUrl: url || trackingUrlFor(trackingNumber),
    labelPdf: Buffer.from(printout.data, "base64"),
    labelFormat: (printout.labelFormat ?? "PDF").toLowerCase(),
    serviceCode,
    raw: {
      bookingId: body.bookingResponse?.bookingId,
      ids: info.ids,
      urls: info.urls,
    },
  };
}

const BOOK_TIMEOUT_MS = 20_000;

async function book(input: BookInput): Promise<BookResult> {
  const cfg = postnordConfig();
  if (!cfg) throw new CarrierConfigError("PostNord-API:t är inte konfigurerat.");
  const service = POSTNORD_SERVICES[input.service];
  const payload = buildBooking(input, cfg);

  const url = new URL("/rest/shipment/v3/edi/labels/pdf", cfg.baseUrl);
  url.searchParams.set("apikey", cfg.apiKey);
  url.searchParams.set("paperSize", cfg.paperSize);
  url.searchParams.set("labelType", cfg.labelType);
  url.searchParams.set("rotate", "0");
  url.searchParams.set("multiPDF", "false");
  url.searchParams.set("processOffline", "false");
  url.searchParams.set("storeLabel", "false");

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(BOOK_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    // The request may or may not have reached PostNord.
    throw new CarrierUnknownOutcomeError(
      `Ingen kontakt med PostNord (${err instanceof Error ? err.message : "okänt fel"}). Kontrollera i PostNord Portal om en fraktsedel skapades.`,
    );
  }

  const text = await res.text();
  let body: BookingResponse | null = null;
  try {
    body = JSON.parse(text) as BookingResponse;
  } catch {
    body = null;
  }

  if (res.status === 401 || res.status === 403) {
    throw new CarrierConfigError(
      `PostNord nekade åtkomst (${res.status}). Kontrollera API-nyckel och att kundnumret är aktiverat för Booking API.`,
    );
  }
  if (res.status === 429) {
    throw new CarrierBusyError("PostNord begränsar anropen just nu (429).");
  }
  if (res.status >= 400 && res.status < 500) {
    throw new CarrierRejectedError(
      faultText(body, `PostNord avvisade bokningen (${res.status}).`),
    );
  }
  if (!res.ok || !body) {
    throw new CarrierUnknownOutcomeError(
      `PostNord svarade ${res.status}. Kontrollera i PostNord Portal om en fraktsedel skapades.`,
    );
  }
  return parseBooking(body, service.code);
}

type TrackResponse = {
  TrackingInformationResponse?: {
    shipments?: {
      status?: string;
      statusText?: { header?: string; body?: string };
      deliveryDate?: string;
      items?: {
        status?: string;
        events?: { eventTime?: string; eventCode?: string; eventDescription?: string }[];
      }[];
    }[];
  };
};

const TRACK_STATES: Record<string, TrackState> = {
  CREATED: "registered",
  INFORMED: "registered",
  EN_ROUTE: "in_transit",
  DELAYED: "in_transit",
  EXPECTED_DELAY: "in_transit",
  OTHER: "in_transit",
  AVAILABLE_FOR_DELIVERY: "out_for_delivery",
  AVAILABLE_FOR_DELIVERY_PAR_LOC: "out_for_delivery",
  DELIVERED: "delivered",
  DELIVERY_IMPOSSIBLE: "problem",
  DELIVERY_REFUSED: "problem",
  RETURNED: "problem",
  STOPPED: "problem",
};

/** Reads a tracking response. Pure — unit-tested. */
export function parseTracking(body: TrackResponse): TrackResult | null {
  const shipment = body.TrackingInformationResponse?.shipments?.[0];
  if (!shipment?.status) return null;
  const events = shipment.items?.[0]?.events ?? [];
  const latest = events
    .filter((e) => e.eventTime)
    .sort((a, b) => (a.eventTime! < b.eventTime! ? 1 : -1))[0];
  const state = TRACK_STATES[shipment.status];
  if (!state) return null;
  return {
    state,
    code: shipment.status,
    text: latest?.eventDescription ?? shipment.statusText?.header ?? shipment.status,
    at: latest?.eventTime ? new Date(latest.eventTime) : null,
  };
}

async function track(trackingNumber: string): Promise<TrackResult | null> {
  const cfg = postnordConfig();
  if (!cfg) return null;
  const url = new URL(
    `/rest/shipment/v7/trackandtrace/id/${encodeURIComponent(trackingNumber)}/public`,
    cfg.baseUrl,
  );
  url.searchParams.set("apikey", cfg.apiKey);
  url.searchParams.set("locale", "sv");
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`PostNord spårning svarade ${res.status}`);
  return parseTracking((await res.json()) as TrackResponse);
}

export const postnordCarrier: Carrier = { id: "postnord", book, track };
