/**
 * Pure logic — no database, no network. Money maths, address checks, and the
 * exact messages sent to PostNord and Mollie.
 */
import { describe, expect, it } from "vitest";

import { esc } from "@/server/email/layout";
import { clubWelcome, orderConfirmation, orderShipped } from "@/server/email/templates";
import { isConnectionError, withDbRetry } from "@/server/db/retry";
import { backoffMs } from "@/server/jobs/queue";
import { formatOre, parseKronor, vatFromGross } from "@/server/money";
import { computeTotals } from "@/server/orders/create";
import { allocateDiscount, discountAmount, discountLabel } from "@/server/orders/discount-math";
import { buildPayment } from "@/server/payments/mollie";
import { DEFAULT_SETTINGS, settingsGaps } from "@/server/settings";
import { parseStockholm } from "@/server/stockholm-time";
import {
  normalizePhone,
  normalizePostalCode,
  validateAddress,
} from "@/server/shipping/address";
import { buildBooking, parseBooking, parseTracking } from "@/server/shipping/postnord";
import {
  CarrierConfigError,
  CarrierRejectedError,
  CarrierUnknownOutcomeError,
  type BookInput,
} from "@/server/shipping/types";

describe("money", () => {
  it("extracts 25 % VAT from a VAT-inclusive price", () => {
    expect(vatFromGross(29900, 2500)).toBe(5980);
    expect(vatFromGross(4900, 2500)).toBe(980);
    expect(vatFromGross(29900, 0)).toBe(0);
  });

  it("totals a basket: 299 + 49 = 348, of which 69,60 VAT", () => {
    const t = computeTotals(
      [{ unitPriceOre: 29900, quantity: 1, vatRateBp: 2500 }],
      4900,
      { freeShippingThresholdOre: null, vatRegistered: true },
    );
    expect(t).toEqual({
      subtotalOre: 29900,
      discountOre: 0,
      shippingOre: 4900,
      totalOre: 34800,
      vatOre: 6960,
    });
  });

  it("shows no VAT when the company is not VAT-registered", () => {
    const t = computeTotals(
      [{ unitPriceOre: 29900, quantity: 2, vatRateBp: 2500 }],
      4900,
      { freeShippingThresholdOre: null, vatRegistered: false },
    );
    expect(t.vatOre).toBe(0);
    expect(t.totalOre).toBe(64700);
  });

  it("applies a free-shipping threshold only when one is set", () => {
    const items = [{ unitPriceOre: 29900, quantity: 3, vatRateBp: 2500 }];
    expect(
      computeTotals(items, 4900, { freeShippingThresholdOre: 79900, vatRegistered: true })
        .shippingOre,
    ).toBe(0);
    expect(
      computeTotals(items, 4900, { freeShippingThresholdOre: null, vatRegistered: true })
        .shippingOre,
    ).toBe(4900);
  });

  it("formats and parses kronor", () => {
    expect(formatOre(34800)).toBe("348 kr");
    expect(formatOre(6960)).toBe("69,60 kr");
    expect(parseKronor("299")).toBe(29900);
    expect(parseKronor("299,50 kr")).toBe(29950);
    expect(parseKronor("abc")).toBeNull();
  });
});

describe("address checks", () => {
  const ok = {
    firstName: "Anna",
    lastName: "Test",
    address1: "Storgatan 12",
    postalCode: "591 94",
    city: "Motala",
    phone: "0701234567",
    email: "anna@example.com",
  };

  it("normalises postal codes and phone numbers", () => {
    expect(normalizePostalCode("59194")).toBe("591 94");
    expect(normalizePostalCode("SE-591 94")).toBe("591 94");
    expect(normalizePostalCode("1234")).toBeNull();
    expect(normalizePostalCode("01234")).toBeNull();
    expect(normalizePhone("070-123 45 67")).toBe("+46701234567");
    expect(normalizePhone("+46 70 123 45 67")).toBe("+46701234567");
    expect(normalizePhone("0046701234567")).toBe("+46701234567");
    expect(normalizePhone("12")).toBeNull();
  });

  it("accepts a normal address", () => {
    expect(validateAddress(ok)).toEqual([]);
  });

  it("flags the kind of address that could not be delivered in August 2026", () => {
    const issues = validateAddress({ ...ok, address1: "Hällbyvårborg" });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: "missing_house_number", soft: true });
    expect(
      validateAddress({ ...ok, address1: "Hällbyvårborg" }, { allowNoHouseNumber: true }),
    ).toEqual([]);
  });

  it("requires name, street, city, valid postal code, phone and e-mail", () => {
    const issues = validateAddress({
      firstName: "",
      lastName: "",
      address1: "",
      postalCode: "x",
      city: "",
      phone: "x",
      email: "x",
    });
    expect(issues.map((i) => i.field).sort()).toEqual(
      ["address1", "city", "email", "firstName", "lastName", "phone", "postalCode"].sort(),
    );
  });
});

const bookInput: BookInput = {
  orderNumber: 1100,
  attempt: 1,
  service: "home_small",
  weightGrams: 700,
  receiver: {
    name: "Anna Test",
    address1: "Storgatan 12",
    address2: null,
    postalCode: "591 94",
    city: "Motala",
    countryCode: "SE",
    email: "anna@example.com",
    phone: "+46701234567",
  },
  sender: {
    name: "Ferdin Sweden AB",
    address1: "Exempelvägen 1",
    postalCode: "191 45",
    city: "Sollentuna",
    countryCode: "SE",
    phone: "+46700000000",
    email: "shop@example.com",
  },
};

describe("PostNord booking message", () => {
  // Shape follows PostNord's published "Varubrev (86)" example and the
  // required fields in the Booking API specification 3.5.29.1.
  it("matches the documented structure for Home Small Prio (service 86)", () => {
    const body = buildBooking(
      bookInput,
      { customerNumber: "1111111111", applicationId: null },
      new Date("2026-11-28T10:00:00Z"),
    ) as any;

    expect(body.messageDate).toBe("2026-11-28T10:00:00.000Z");
    expect(body.updateIndicator).toBe("Original");
    expect(body.application.name).toBeTruthy();
    expect(body.messageId.length).toBeLessThanOrEqual(14);

    const s = body.shipment[0];
    expect(s.service).toEqual({ basicServiceCode: "86", additionalServiceCode: [] });
    expect(s.totalGrossWeight).toEqual({ value: 0.7, unit: "KGM" });
    expect(s.parties.consignor.issuerCode).toBe("Z12");
    expect(s.parties.consignor.partyIdentification).toEqual({
      partyId: "1111111111",
      partyIdType: "160",
    });
    expect(s.parties.consignor.party.address.postalCode).toBe("19145");
    expect(s.parties.consignee.party.address).toEqual({
      streets: ["Storgatan 12"],
      postalCode: "59194",
      city: "Motala",
      countryCode: "SE",
    });
    // Services 11 and 86 require SMS and/or e-mail for the consignee.
    expect(s.parties.consignee.party.contact).toMatchObject({
      emailAddress: "anna@example.com",
      smsNo: "+46701234567",
    });
    expect(s.goodsItem[0].packageTypeCode).toBe("PC");
    expect(s.goodsItem[0].items[0].itemIdentification).toEqual({
      itemId: "0",
      itemIdType: "S10",
    });
  });

  it("refuses to build without a sender address or with an unknown service", () => {
    expect(() =>
      buildBooking(
        { ...bookInput, sender: { ...bookInput.sender, address1: "" } },
        { customerNumber: "1", applicationId: null },
      ),
    ).toThrow(CarrierConfigError);
    expect(() =>
      buildBooking({ ...bookInput, service: "nope" }, { customerNumber: "1", applicationId: null }),
    ).toThrow(CarrierConfigError);
  });

  it("reads tracking number and label from a response of the documented shape", () => {
    const pdf = Buffer.from("%PDF-1.4 test").toString("base64");
    const result = parseBooking(
      {
        bookingResponse: {
          bookingId: "B1",
          idInformation: [
            {
              status: "OK",
              ids: [{ idType: "itemId", value: "UO123456789SE", printId: "p1" }],
              urls: [{ type: "TRACKING", url: "https://tracking.postnord.com/se/?id=UO123456789SE" }],
            },
          ],
        },
        labelPrintout: [
          { printout: { labelFormat: "PDF", encoding: "base64", data: pdf, type: "LABEL" } },
        ],
      },
      "86",
    );
    expect(result.trackingNumber).toBe("UO123456789SE");
    expect(result.trackingUrl).toContain("UO123456789SE");
    expect(result.labelPdf.toString()).toBe("%PDF-1.4 test");
  });

  it("treats a FAIL status as a rejection with PostNord's own explanation", () => {
    expect(() =>
      parseBooking(
        {
          bookingResponse: {
            idInformation: [
              {
                status: "FAIL",
                errorResponse: {
                  compositeFault: {
                    faults: [{ faultCode: "X1", explanationText: "Invalid postal code" }],
                  },
                },
              },
            ],
          },
        },
        "86",
      ),
    ).toThrow(/Invalid postal code/);
    expect(() =>
      parseBooking({ bookingResponse: { idInformation: [{ status: "FAIL" }] } }, "86"),
    ).toThrow(CarrierRejectedError);
  });

  it("never treats an OK answer without a label as retryable", () => {
    expect(() =>
      parseBooking(
        {
          bookingResponse: {
            idInformation: [{ status: "OK", ids: [{ idType: "itemId", value: "UO1SE" }] }],
          },
        },
        "86",
      ),
    ).toThrow(CarrierUnknownOutcomeError);
  });

  it("maps tracking statuses to the shop's own states", () => {
    const wrap = (status: string) => ({
      TrackingInformationResponse: {
        shipments: [
          {
            status,
            items: [
              {
                events: [
                  { eventTime: "2026-11-27T08:00:00", eventDescription: "Äldre" },
                  { eventTime: "2026-11-28T09:00:00", eventDescription: "Senaste" },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(parseTracking(wrap("INFORMED"))?.state).toBe("registered");
    expect(parseTracking(wrap("EN_ROUTE"))?.state).toBe("in_transit");
    expect(parseTracking(wrap("DELIVERED"))?.state).toBe("delivered");
    expect(parseTracking(wrap("RETURNED"))?.state).toBe("problem");
    expect(parseTracking(wrap("EN_ROUTE"))?.text).toBe("Senaste");
    expect(parseTracking({})).toBeNull();
  });
});

const order = {
  id: "11111111-1111-4111-8111-111111111111",
  number: 1100,
  publicToken: "tok",
  email: "anna@example.com",
  phone: "+46701234567",
  shipFirstName: "Anna",
  shipLastName: "Test",
  shipAddress1: "Storgatan 12",
  shipAddress2: null,
  shipPostalCode: "591 94",
  shipCity: "Motala",
  shipCountry: "SE",
  shippingLabel: "PostNord — hem till brevlådan",
  subtotalOre: 29900,
  shippingOre: 4900,
  totalOre: 34800,
  vatOre: 6960,
  currency: "SEK",
  paymentMethod: "swish",
} as any;
const items = [
  {
    title: "DROP 01 – Face-Off Cap",
    variantTitle: "One size",
    sku: "IC3-DROP01-CAP",
    quantity: 1,
    unitPriceOre: 29900,
    lineTotalOre: 29900,
    vatRateBp: 2500,
  },
] as any;

describe("Mollie payment request", () => {
  const input = {
    order,
    items,
    method: "swish",
    returnUrl: "https://ic3sweden.se/order/tok",
    cancelUrl: "https://ic3sweden.se/kassa?avbruten=1",
    webhookUrl: "https://ic3sweden.se/api/webhooks/payments/mollie",
  };

  it("sends the amount as a two-decimal SEK string and carries our order id", () => {
    const body = buildPayment(input) as any;
    expect(body.amount).toEqual({ currency: "SEK", value: "348.00" });
    expect(body.metadata.orderId).toBe(order.id);
    expect(body.method).toBe("swish");
    expect(body.locale).toBe("sv_SE");
    expect(body.webhookUrl).toBe(input.webhookUrl);
  });

  it("includes order lines that add up to the amount exactly (Klarna requires it)", () => {
    const body = buildPayment(input) as any;
    const sum = body.lines.reduce((s: number, l: any) => s + Number(l.totalAmount.value), 0);
    expect(sum.toFixed(2)).toBe(body.amount.value);
    expect(body.lines.map((l: any) => l.type)).toEqual(["physical", "shipping_fee"]);
    expect(body.lines[0].vatAmount.value).toBe("59.80");
    expect(body.billingAddress).toMatchObject({
      givenName: "Anna",
      familyName: "Test",
      postalCode: "59194",
      country: "SE",
      email: "anna@example.com",
    });
  });

  it("leaves the webhook out on localhost (Mollie rejects unreachable URLs)", () => {
    const body = buildPayment({
      ...input,
      webhookUrl: "http://localhost:3000/api/webhooks/payments/mollie",
    }) as any;
    expect(body.webhookUrl).toBeUndefined();
  });

  it("ignores a payment method it does not know", () => {
    expect((buildPayment({ ...input, method: "bitcoin" }) as any).method).toBeUndefined();
  });
});

describe("discount codes — the arithmetic", () => {
  const cap = [{ unitPriceOre: 29900, quantity: 1, vatRateBp: 2500 }];
  const cfg = { freeShippingThresholdOre: null, vatRegistered: true };

  it("takes a percentage off the goods only, never off shipping", () => {
    const t = computeTotals(cap, 4900, cfg, { kind: "percent", percent: 20 });
    expect(t).toEqual({
      subtotalOre: 29900,
      discountOre: 5980,
      shippingOre: 4900,
      totalOre: 28820,
      // 59,80 on the cap − 11,96 on the discount + 9,80 on shipping
      vatOre: 5980 - 1196 + 980,
    });
  });

  it("never takes more than the goods are worth", () => {
    expect(discountAmount({ kind: "fixed", amountOre: 99900 }, 29900)).toBe(29900);
    expect(discountAmount({ kind: "percent", percent: 250 }, 29900)).toBe(29900);
    expect(discountAmount({ kind: "free_shipping" }, 29900)).toBe(0);
    expect(discountAmount(null, 29900)).toBe(0);
  });

  it("makes shipping free with a free-shipping code and touches nothing else", () => {
    const t = computeTotals(cap, 4900, cfg, { kind: "free_shipping" });
    expect(t).toMatchObject({ discountOre: 0, shippingOre: 0, totalOre: 29900, vatOre: 5980 });
  });

  it("measures the free-shipping threshold after the discount", () => {
    const threshold = { freeShippingThresholdOre: 29900, vatRegistered: true };
    expect(computeTotals(cap, 4900, threshold).shippingOre).toBe(0);
    // 299 − 50 = 249 kr of goods no longer reaches the 299 kr threshold.
    expect(
      computeTotals(cap, 4900, threshold, { kind: "fixed", amountOre: 5000 }).shippingOre,
    ).toBe(4900);
  });

  it("splits a discount over VAT rates so the parts add up to the öre", () => {
    const parts = allocateDiscount(
      [
        { lineTotalOre: 29900, vatRateBp: 2500 },
        { lineTotalOre: 9900, vatRateBp: 1200 },
        { lineTotalOre: 3300, vatRateBp: 600 },
      ],
      10001,
    );
    expect(parts.reduce((s, p) => s + p.amountOre, 0)).toBe(10001);
    expect(parts.map((p) => p.vatRateBp)).toEqual([2500, 1200, 600]);
    expect(allocateDiscount([{ lineTotalOre: 29900, vatRateBp: 2500 }], 0)).toEqual([]);
  });

  it("labels a rule the way a customer reads it", () => {
    expect(discountLabel({ kind: "percent", percent: 20 })).toBe("−20 %");
    expect(discountLabel({ kind: "fixed", amountOre: 5000 })).toBe("−50 kr");
    expect(discountLabel({ kind: "free_shipping" })).toBe("Fri frakt");
  });
});

describe("dates typed in admin are Swedish time, wherever the server runs", () => {
  it("reads winter time as UTC+1 and summer time as UTC+2", () => {
    expect(parseStockholm("2026-12-24T18:00")?.toISOString()).toBe("2026-12-24T17:00:00.000Z");
    expect(parseStockholm("2026-07-01T18:00")?.toISOString()).toBe("2026-07-01T16:00:00.000Z");
  });

  it("takes a bare date as the whole day", () => {
    expect(parseStockholm("2026-12-24")?.toISOString()).toBe("2026-12-23T23:00:00.000Z");
    expect(parseStockholm("2026-12-24", true)?.toISOString()).toBe("2026-12-24T22:59:59.000Z");
  });

  it("refuses dates that do not exist", () => {
    expect(parseStockholm("2026-02-31")).toBeNull();
    expect(parseStockholm("2026-12-24T25:00")).toBeNull();
    expect(parseStockholm("i morgon")).toBeNull();
  });
});

describe("Mollie payment request with a discount", () => {
  const base = {
    items,
    method: "klarna",
    returnUrl: "https://ic3sweden.se/order/tok",
    cancelUrl: "https://ic3sweden.se/kassa?avbruten=1",
    webhookUrl: "https://ic3sweden.se/api/webhooks/payments/mollie",
  };
  const discounted = {
    ...order,
    discountCode: "VINTER20",
    discountOre: 5980,
    totalOre: 28820,
    vatOre: 5764,
  };

  it("adds one negative discount line and still sums to the amount", () => {
    const body = buildPayment({ ...base, order: discounted }) as any;
    expect(body.amount.value).toBe("288.20");
    expect(body.lines.map((l: any) => l.type)).toEqual(["physical", "discount", "shipping_fee"]);
    const line = body.lines[1];
    expect(line.totalAmount.value).toBe("-59.80");
    expect(line.unitPrice.value).toBe("-59.80");
    expect(line.vatAmount.value).toBe("-11.96");
    expect(line.description).toBe("Rabatt – VINTER20");
    const sum = body.lines.reduce((s: number, l: any) => s + Number(l.totalAmount.value), 0);
    expect(sum.toFixed(2)).toBe(body.amount.value);
    // The VAT on the lines is the VAT on the order.
    const vat = body.lines.reduce((s: number, l: any) => s + Number(l.vatAmount.value), 0);
    expect(Math.round(vat * 100)).toBe(discounted.vatOre);
  });

  it("sends exactly the same request as before when there is no discount", () => {
    const plain = buildPayment({ ...base, order }) as any;
    const explicitZero = buildPayment({
      ...base,
      order: { ...order, discountCode: null, discountOre: 0 },
    }) as any;
    expect(explicitZero).toEqual(plain);
    expect(plain.lines.map((l: any) => l.type)).toEqual(["physical", "shipping_fee"]);
  });
});

describe("e-mail", () => {
  it("escapes customer-supplied text so it cannot become HTML", () => {
    expect(esc(`<img src=x onerror="alert(1)">`)).toBe(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
    );
    const mail = orderConfirmation(
      { settings: DEFAULT_SETTINGS, siteUrl: "https://ic3sweden.se" },
      { ...order, shipFirstName: "<script>x</script>" },
      items,
      null,
    );
    expect(mail.html).not.toContain("<script>x</script>");
    expect(mail.html).toContain("&lt;script&gt;");
  });

  it("puts order number, total and VAT in the confirmation", () => {
    const mail = orderConfirmation(
      { settings: DEFAULT_SETTINGS, siteUrl: "https://ic3sweden.se" },
      order,
      items,
      null,
    );
    expect(mail.subject).toBe("Tack för din order #1100 — IC3SWEDEN");
    expect(mail.html).toContain("348 kr");
    expect(mail.html).toContain("69,60 kr");
    expect(mail.html).toContain("https://ic3sweden.se/order/tok");
    expect(mail.text).toContain("Totalt: 348 kr");
  });

  it("gives each customer mail exactly one header photo, from the live photo set", () => {
    const ctx = { settings: DEFAULT_SETTINGS, siteUrl: "https://ic3sweden.se" };
    const mails = [
      orderConfirmation(ctx, order, items, null),
      orderShipped(ctx, order, null),
      clubWelcome(ctx, "https://ic3sweden.se/klubb/avregistrera?t=x"),
    ];
    for (const mail of mails) {
      const headers = mail.html.match(/https:\/\/ic3sweden\.se\/images\/ic3-modell\/mejl-hero-[a-z]+\.jpg/g) ?? [];
      expect(headers).toHaveLength(1);
      expect(mail.html).not.toContain("/images/email/order-hero");
    }
  });

  it("shows product photos in the confirmation as small optimized thumbnails", () => {
    const mail = orderConfirmation(
      { settings: DEFAULT_SETTINGS, siteUrl: "https://ic3sweden.se" },
      order,
      items.map((i) => ({ ...i, imageUrl: "/images/limited-drop/KepsD3.jpeg" })),
      null,
    );
    expect(mail.html).toContain(
      "https://ic3sweden.se/_next/image?url=%2Fimages%2Flimited-drop%2FKepsD3.jpeg&amp;w=128&amp;q=75",
    );
  });
});

describe("settings and retries", () => {
  it("lists what is still missing before receipts and labels are complete", () => {
    const gaps = settingsGaps(DEFAULT_SETTINGS);
    expect(gaps.some((g) => g.includes("Organisationsnummer"))).toBe(true);
    expect(gaps.some((g) => g.includes("Avsändaradress"))).toBe(true);
  });

  it("waits longer between each retry", () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(2)).toBe(5 * 60_000);
    expect(backoffMs(99)).toBe(720 * 60_000);
  });
});

describe("database retry", () => {
  it("recognises a lost connection, also when Drizzle wraps it", () => {
    const wrapped = Object.assign(new Error("Failed query: insert into orders"), {
      cause: Object.assign(new Error("write CONNECT_TIMEOUT"), { code: "CONNECT_TIMEOUT" }),
    });
    expect(isConnectionError(wrapped)).toBe(true);
    expect(isConnectionError(Object.assign(new Error("x"), { code: "57P01" }))).toBe(true);
    expect(isConnectionError(Object.assign(new Error("dup"), { code: "23505" }))).toBe(false);
    expect(isConnectionError(new Error("plain"))).toBe(false);
  });

  it("retries once after a lost connection, never after a data error", async () => {
    let calls = 0;
    const flaky = async () => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("gone"), { code: "CONNECTION_CLOSED" });
      return "ok";
    };
    await expect(withDbRetry(flaky, { delayMs: 0 })).resolves.toBe("ok");
    expect(calls).toBe(2);

    let dataCalls = 0;
    const bad = async () => {
      dataCalls++;
      throw Object.assign(new Error("dup"), { code: "23505" });
    };
    await expect(withDbRetry(bad, { delayMs: 0 })).rejects.toThrow("dup");
    expect(dataCalls).toBe(1);
  });
});
