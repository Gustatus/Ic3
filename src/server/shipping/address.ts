/**
 * Address checks at checkout.
 *
 * A label is booked automatically the moment an order is paid, so nobody
 * looks at the address first. Order #1036 (August 2026) had no house number
 * and could not be delivered to a mailbox — that kind of address has to be
 * caught while the customer is still on the page and can fix it.
 *
 * Pure functions, no I/O.
 */

export type AddressInput = {
  firstName: string;
  lastName: string;
  address1: string;
  address2?: string | null;
  postalCode: string;
  city: string;
  phone: string;
  email: string;
};

export type AddressIssue = {
  field: keyof AddressInput;
  code:
    | "required"
    | "too_long"
    | "invalid_postal_code"
    | "invalid_phone"
    | "invalid_email"
    | "missing_house_number";
  message: string;
  /** Soft issues can be overridden by the customer ("my address has no number"). */
  soft?: boolean;
};

/** "12345" / "123 45" → "123 45". Null when it is not a Swedish postal code. */
export function normalizePostalCode(input: string): string | null {
  const digits = input.replace(/\s|-/g, "").replace(/^SE/i, "");
  if (!/^\d{5}$/.test(digits)) return null;
  // Swedish postal codes run 10x xx – 98x xx.
  if (Number(digits.slice(0, 2)) < 10) return null;
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

/**
 * Swedish numbers to E.164 (+46701234567). The carrier sends its delivery
 * SMS to this number, so a number we cannot parse is worth stopping on.
 */
export function normalizePhone(input: string): string | null {
  let s = input.replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  if (s.startsWith("0")) s = `+46${s.slice(1)}`;
  else if (/^46\d{7,}$/.test(s)) s = `+${s}`;
  if (!/^\+\d{8,15}$/.test(s)) return null;
  if (s.startsWith("+46") && !/^\+46[1-9]\d{6,9}$/.test(s)) return null;
  return s;
}

export function normalizeEmail(input: string): string | null {
  const s = input.trim().toLowerCase();
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return null;
  return s;
}

const MAX = { name: 60, address: 80, city: 60 };

export function validateAddress(
  a: AddressInput,
  opts: { allowNoHouseNumber?: boolean } = {},
): AddressIssue[] {
  const issues: AddressIssue[] = [];
  const req = (field: keyof AddressInput, label: string, max: number) => {
    const v = (a[field] ?? "").toString().trim();
    if (!v) issues.push({ field, code: "required", message: `${label} saknas.` });
    else if (v.length > max)
      issues.push({ field, code: "too_long", message: `${label} är för långt.` });
  };
  req("firstName", "Förnamn", MAX.name);
  req("lastName", "Efternamn", MAX.name);
  req("address1", "Gatuadress", MAX.address);
  req("city", "Ort", MAX.city);

  if (!normalizePostalCode(a.postalCode ?? ""))
    issues.push({
      field: "postalCode",
      code: "invalid_postal_code",
      message: "Postnumret ska vara fem siffror, t.ex. 123 45.",
    });
  if (!normalizePhone(a.phone ?? ""))
    issues.push({
      field: "phone",
      code: "invalid_phone",
      message: "Ange ett mobilnummer, t.ex. 070-123 45 67 — PostNord aviserar via sms.",
    });
  if (!normalizeEmail(a.email ?? ""))
    issues.push({
      field: "email",
      code: "invalid_email",
      message: "Kontrollera e-postadressen.",
    });

  const street = (a.address1 ?? "").trim();
  const hasNumber = /\d/.test(street) || /\d/.test(a.address2 ?? "");
  if (street && !hasNumber && !opts.allowNoHouseNumber)
    issues.push({
      field: "address1",
      code: "missing_house_number",
      message:
        "Adressen saknar husnummer. Lägg till det, eller bekräfta att adressen stämmer utan nummer.",
      soft: true,
    });
  return issues;
}
