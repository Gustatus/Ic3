/**
 * CSV som Excel på svenska öppnar rätt: semikolon mellan fälten, decimalkomma,
 * UTF-8 med BOM (annars blir å, ä, ö skräptecken).
 */
import "server-only";

type Cell = string | number | null | undefined;

function cell(value: Cell): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  // Ett fält som börjar med = + - @ tolkas som formel av Excel. Namn och
  // adresser kommer från kunder, så sådana fält neutraliseras.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[";\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  const lines = [header, ...rows].map((r) => r.map(cell).join(";"));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** 34800 → "348,00" */
export function csvMoney(ore: number): string {
  return (ore / 100).toFixed(2).replace(".", ",");
}

const day = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const dayTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function csvDate(d: Date | null | undefined): string {
  return d ? day.format(d) : "";
}

export function csvDateTime(d: Date | null | undefined): string {
  return d ? dayTime.format(d) : "";
}

/** Dagens datum i svensk tid som ÅÅÅÅ-MM-DD. */
export function todayStockholm(): string {
  return day.format(new Date());
}

export function csvResponse(filename: string, body: string): Response {
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
