/**
 * Local stand-in for a carrier. Produces a clearly marked dummy label and a
 * TEST tracking number so the whole order flow can be exercised without
 * PostNord. Never selectable in production (see index.ts).
 */
import "server-only";

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

import {
  CarrierRejectedError,
  type BookInput,
  type BookResult,
  type Carrier,
  type TrackResult,
} from "./types";

const MM = 72 / 25.4;

/** Characters outside WinAnsi would make pdf-lib throw — keep the label printable. */
const safe = (s: string) => s.replace(/[^\x20-\x7EåäöÅÄÖéÉüÜ]/g, "?");

export async function renderTestLabel(input: BookInput, tracking: string): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([105 * MM, 148 * MM]);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const { height, width } = page.getSize();
  let y = height - 28;
  const line = (text: string, size = 10, font = regular) => {
    page.drawText(safe(text), { x: 16, y, size, font, color: rgb(0, 0, 0) });
    y -= size + 6;
  };
  line("TESTFRAKTSEDEL", 16, bold);
  line("EJ GILTIG - far inte postas", 10, bold);
  y -= 8;
  line("Till:", 8);
  line(input.receiver.name, 13, bold);
  line(input.receiver.address1, 12);
  if (input.receiver.address2) line(input.receiver.address2, 12);
  line(`${input.receiver.postalCode} ${input.receiver.city}`, 12);
  y -= 10;
  line(`Order #${input.orderNumber}  -  ${input.weightGrams} g`, 9);
  line(`Tjanst: ${input.service}`, 9);
  y -= 6;
  line(tracking, 14, bold);
  page.drawRectangle({
    x: 8,
    y: 8,
    width: width - 16,
    height: height - 16,
    borderColor: rgb(0, 0, 0),
    borderWidth: 1,
  });
  return Buffer.from(await pdf.save());
}

async function book(input: BookInput): Promise<BookResult> {
  // Lets a test exercise the "carrier rejected the address" path.
  if (/AVVISA/i.test(input.receiver.address1)) {
    throw new CarrierRejectedError("Simulerat fel: adressen kunde inte valideras.");
  }
  const tracking = `TEST${String(input.orderNumber).padStart(7, "0")}${input.attempt}SE`;
  return {
    trackingNumber: tracking,
    trackingUrl: `https://tracking.postnord.com/se/?id=${tracking}`,
    labelPdf: await renderTestLabel(input, tracking),
    labelFormat: "pdf",
    serviceCode: "TEST",
    raw: { simulated: true },
  };
}

async function track(): Promise<TrackResult | null> {
  return null;
}

export const simulatedCarrier: Carrier = { id: "simulated", book, track };
