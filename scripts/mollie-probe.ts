/**
 * Probe: what does Mollie's TEST mode accept from this shop?
 *
 * Mollie's testing page says "At the moment, we only support EUR for testing
 * purposes", while this shop only ever charges SEK. This settles it with the
 * company's own test key, and shows which payment methods the account offers.
 *
 *   npm run mollie:probe
 *
 * Safe by construction: it refuses any key that is not a test key, stops if an
 * answer does not say mode "test", never prints the key, and sends no webhook
 * URL. It leaves a handful of unpaid TEST payments behind; they expire on
 * their own and never touch real money.
 */
import { buildPayment } from "../src/server/payments/mollie";
import type { CreatePaymentInput } from "../src/server/payments/types";

const BASE = "https://api.mollie.com/v2";
const key = process.env.MOLLIE_API_KEY?.trim() ?? "";
const WANTED = ["swish", "creditcard", "klarna"];

function stop(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

if (!key) {
  stop("No key: MOLLIE_API_KEY is empty in .env.local. Paste the test key after the = sign and save.");
}
if (key.startsWith("live_")) {
  stop("That is a LIVE key. This probe only runs on the test key (test_…). Nothing was sent.");
}
if (!key.startsWith("test_")) {
  stop("MOLLIE_API_KEY does not look like a Mollie test key — it should start with test_. Nothing was sent.");
}

/** Never let the key reach the terminal, even inside an echoed error. */
const say = (line = "") => console.log(line.split(key).join("test_•••"));

type Answer = { status: number; json: any };

async function mollie(method: "GET" | "POST", path: string, body?: unknown): Promise<Answer> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/hal+json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    stop(`No contact with Mollie: ${err instanceof Error ? err.message : String(err)}`);
  }
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 400) };
  }
  return { status: res.status, json };
}

/** Mollie's error body, without the documentation links. */
function errorOf(json: any): string {
  if (!json) return "(empty answer)";
  const { _links, ...rest } = json;
  void _links;
  return JSON.stringify(rest);
}

/** A rejected key answers 401, a malformed one 400 "Invalid Authorization header". */
function keyRejected(r: Answer): boolean {
  return r.status === 401 || (r.status === 400 && /authorization/i.test(String(r.json?.detail ?? "")));
}

/** Null when the call itself failed — not the same as "no methods". */
async function listMethods(label: string, path: string): Promise<any[] | null> {
  const r = await mollie("GET", path);
  if (keyRejected(r)) {
    stop(
      `Mollie rejected the key (HTTP ${r.status}: ${r.json?.detail ?? r.json?.title ?? "no detail"}). ` +
        "Check that the whole test key was pasted, with nothing before or after it. No payment was created.",
    );
  }
  if (r.status !== 200) {
    say(`  FAIL ${label} → HTTP ${r.status} ${errorOf(r.json)}`);
    return null;
  }
  return r.json?._embedded?.methods ?? [];
}

type Created = { label: string; id: string; url: string | null; currency: string };
const created: Created[] = [];
const outcome = new Map<string, { ok: boolean; detail: string }>();

async function attempt(label: string, body: Record<string, unknown>): Promise<void> {
  const r = await mollie("POST", "/payments", body);
  if (r.status === 201 && r.json?.id) {
    if (r.json.mode !== "test") stop(`Mollie answered mode "${r.json.mode}" — expected "test". Stopping.`);
    const p = r.json;
    created.push({
      label,
      id: p.id,
      url: p._links?.checkout?.href ?? null,
      currency: p.amount?.currency,
    });
    const detail = `${p.id}  status ${p.status}  ${p.amount?.value} ${p.amount?.currency}  method ${p.method ?? "(customer chooses)"}`;
    outcome.set(label, { ok: true, detail });
    say(`  OK   ${label.padEnd(34)} ${detail}`);
    return;
  }
  const detail = `HTTP ${r.status} ${errorOf(r.json)}`;
  outcome.set(label, { ok: false, detail });
  say(`  FAIL ${label.padEnd(34)} ${detail}`);
}

// The same shape the checkout sends: one cap + shipping, Swedish address.
// The phone number is from the range Sweden reserves for fiction.
const order = {
  id: "00000000-0000-4000-8000-000000000001",
  number: 9999,
  email: "probe@example.com",
  phone: "+46701740605",
  shipFirstName: "Test",
  shipLastName: "Testsson",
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
} as unknown as CreatePaymentInput["order"];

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
] as unknown as CreatePaymentInput["items"];

// localhost on purpose: this is what the local test purchase will send. The
// webhook URL is localhost too, so buildPayment leaves it out.
const input: CreatePaymentInput = {
  order,
  items,
  returnUrl: "http://localhost:3000/order/probe",
  cancelUrl: "http://localhost:3000/kassa?avbruten=1",
  webhookUrl: "http://localhost:3000/api/webhooks/payments/mollie",
};

const minimal = (currency: string) => ({
  amount: { currency, value: "348.00" },
  description: "IC3SWEDEN probe",
  redirectUrl: input.returnUrl,
});

async function main() {
  say("Mollie probe — test key found, nothing here moves real money.\n");

  say("1. Payment methods Mollie offers this account for 348.00 SEK (the call the checkout makes)");
  const sekMethods = await listMethods(
    "methods for SEK",
    "/methods?amount%5Bvalue%5D=348.00&amount%5Bcurrency%5D=SEK&locale=sv_SE&billingCountry=SE",
  );
  if (sekMethods && !sekMethods.length) say("  (none returned)");
  for (const m of sekMethods ?? []) say(`  ${String(m.id).padEnd(14)} ${m.status ?? "—"}`);

  say("\n2. The three the shop wants, in Mollie's full catalogue for SEK");
  const all = await listMethods(
    "all methods for SEK",
    "/methods/all?amount%5Bvalue%5D=348.00&amount%5Bcurrency%5D=SEK&locale=sv_SE",
  );
  for (const id of all ? WANTED : []) {
    const m = all?.find((x) => x.id === id);
    say(`  ${id.padEnd(14)} ${m ? (m.status ?? "listed, no status") : "not offered for SEK"}`);
  }

  say("\n3. Creating test payments");
  await attempt("checkout body, SEK, no method", buildPayment(input));
  for (const method of WANTED) {
    await attempt(`checkout body, SEK, ${method}`, buildPayment({ ...input, method }));
  }
  // The same order with a 20 % code: one negative "discount" line. Klarna
  // refuses a payment whose lines do not add up to the amount.
  const discounted = {
    ...order,
    discountCode: "PROBE20",
    discountOre: 5980,
    totalOre: 28820,
    vatOre: 5764,
  } as CreatePaymentInput["order"];
  for (const method of WANTED) {
    await attempt(
      `discounted body, SEK, ${method}`,
      buildPayment({ ...input, order: discounted, method }),
    );
  }
  await attempt("minimal body, SEK", minimal("SEK"));
  await attempt("minimal body, EUR", minimal("EUR"));

  const first = created.find((c) => c.currency === "SEK" && c.label.startsWith("checkout body"));
  if (first) {
    say("\n4. Reading one payment back (what the order page does when the customer returns)");
    const r = await mollie("GET", `/payments/${first.id}`);
    const p = r.json ?? {};
    const sameOrder = p.metadata?.orderId === order.id;
    say(
      `  HTTP ${r.status}  status ${p.status}  ${p.amount?.value} ${p.amount?.currency}  ` +
        `order id ${sameOrder ? "round-trips" : "MISSING"}  cancelable ${String(p.isCancelable)}`,
    );
  }

  const sekFull = outcome.get("checkout body, SEK, no method");
  const sekMin = outcome.get("minimal body, SEK");
  const eurMin = outcome.get("minimal body, EUR");
  say("\nVerdict");
  if (sekFull?.ok) {
    say("  SEK in test mode: ACCEPTED with the shop's real request.");
  } else if (sekMin?.ok) {
    say("  SEK in test mode: accepted for a bare payment, but the shop's request was REJECTED — a field in it is wrong (see the FAIL line).");
  } else if (eurMin?.ok) {
    say("  SEK in test mode: REJECTED, EUR accepted — the sandbox limit Mollie's testing page describes.");
  } else {
    say("  No payment could be created at all — the key or the website profile is the problem, not the currency.");
  }
  for (const method of WANTED) {
    const o = outcome.get(`checkout body, SEK, ${method}`);
    say(`  ${method.padEnd(11)} ${o?.ok ? "works in test mode" : "refused in test mode"}`);
  }
  for (const method of WANTED) {
    const o = outcome.get(`discounted body, SEK, ${method}`);
    say(`  ${method.padEnd(11)} ${o?.ok ? "accepts a discount line" : "REFUSES the discount line"}`);
  }
  if (first?.url) {
    say(`\nTest payment page for ${first.id} (pick an outcome there to see Mollie's test screen):`);
    say(`  ${first.url}`);
  }
}

main().catch((err) => stop(`Probe crashed: ${err instanceof Error ? err.stack : String(err)}`));
