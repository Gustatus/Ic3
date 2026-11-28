import type { Metadata } from "next";

import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { ShopifyImportCard } from "@/components/admin/import-card";
import {
  Badge,
  Card,
  Field,
  inputCls,
  Notice,
  PageHeader,
  TableWrap,
  Td,
  Th,
} from "@/components/admin/ui";
import { hasDedicatedSessionSecret } from "@/lib/admin-session";
import { isOwnBackend } from "@/lib/backend";
import { saveSettingsAction } from "@/server/admin/actions";
import { requireAdmin } from "@/server/admin/auth";
import { isEmailConfigured } from "@/server/email/send";
import { paymentProviderId } from "@/server/payments";
import { isMollieTestMode } from "@/server/payments/mollie";
import { getSettings, settingsGaps } from "@/server/settings";
import { shippingMode } from "@/server/shipping";
import { isPostnordProduction } from "@/server/shipping/postnord";

export const metadata: Metadata = { title: "Inställningar" };

const kr = (ore: number) => (ore / 100).toFixed(2).replace(".", ",").replace(/,00$/, "");

/** Bara OM en variabel är satt — aldrig vad den innehåller. */
const has = (name: string) => Boolean(process.env[name]?.trim());

type EnvRow = { name: string; set: boolean; state?: string; purpose: string; without: string };

export default async function AdminSettingsPage() {
  await requireAdmin();
  const s = await getSettings();
  const gaps = settingsGaps(s);
  const provider = paymentProviderId();
  const shipping = shippingMode();

  const env: EnvRow[] = [
    {
      name: "NEXT_PUBLIC_SHOP_BACKEND",
      set: isOwnBackend,
      state: isOwnBackend ? "own" : "inte own",
      purpose: "Slår på den egna butiken (värde: own).",
      without: "Sajten säljer via Shopify som förut. Ändras den krävs en ny deploy.",
    },
    {
      name: "DATABASE_URL",
      set: has("DATABASE_URL"),
      purpose: "Butikens databas — ordrar, lager, kunder.",
      without: "Varken kassa eller admin fungerar.",
    },
    {
      name: "MOLLIE_API_KEY",
      set: has("MOLLIE_API_KEY"),
      state:
        provider === "mollie" ? (isMollieTestMode() ? "testnyckel" : "skarp nyckel") : undefined,
      purpose: "Betalningar: kort, Swish och Klarna.",
      without: "Kassan är stängd — ingen kan betala.",
    },
    {
      name: "RESEND_API_KEY",
      set: has("RESEND_API_KEY"),
      purpose: "Skickar orderbekräftelser, spårningsmejl och utskick.",
      without: "Inga mejl går ut. De sparas bara i mejlloggen.",
    },
    {
      name: "EMAIL_FROM",
      set: has("EMAIL_FROM"),
      purpose: "Avsändaren på mejlen, t.ex. IC3SWEDEN <order@ic3sweden.se>. Domänen måste vara verifierad hos Resend.",
      without: "Inga mejl går ut.",
    },
    {
      name: "POSTNORD_API_KEY",
      set: has("POSTNORD_API_KEY"),
      purpose: "Bokar fraktsedlar automatiskt och hämtar spårning.",
      without: "Manuellt läge: fraktsedlar bokas i PostNord Portal och spårningsnumret skrivs in här.",
    },
    {
      name: "POSTNORD_CUSTOMER_NUMBER",
      set: has("POSTNORD_CUSTOMER_NUMBER"),
      purpose: "Kundnumret hos PostNord som frakten faktureras på.",
      without: "Automatisk bokning är avstängd.",
    },
    {
      name: "POSTNORD_ENV",
      set: process.env.POSTNORD_ENV === "production",
      state: process.env.POSTNORD_ENV === "production" ? "production" : "testmiljö",
      purpose: "Sätts till production först när PostNord godkänt uppsättningen.",
      without: "Bokningar går till PostNords testmiljö — fraktsedlarna är inte giltiga.",
    },
    {
      name: "CRON_SECRET",
      set: has("CRON_SECRET"),
      purpose: "Låser den schemalagda körningen så att bara Vercel kan starta den.",
      without: "Ingen schemalagd körning: reserverat lager släpps inte och misslyckade steg försöks inte om.",
    },
    {
      name: "ADMIN_SESSION_SECRET",
      set: hasDedicatedSessionSecret,
      purpose: "Egen nyckel (minst 32 tecken) som signerar inloggningen till admin.",
      without: "Nyckeln härleds ur lösenordet. Fungerar, men en separat nyckel är säkrare.",
    },
  ];

  const shopifyConfigured =
    has("SHOPIFY_STORE_DOMAIN") && has("SHOPIFY_ADMIN_CLIENT_ID") && has("SHOPIFY_ADMIN_CLIENT_SECRET");

  return (
    <>
      <PageHeader
        title="Inställningar"
        description="Det ni kan ändra utan en utvecklare: företagsuppgifter på kvitton, avsändare på fraktsedlar, fraktpris. Nycklar och lösenord ligger inte här utan i Vercel."
      />

      {gaps.length ? (
        <div className="mb-5">
          <Notice tone="warn" title="Saknas fortfarande">
            <ul className="list-disc space-y-0.5 pl-5">
              {gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}

      <ActionForm action={saveSettingsAction}>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            title="Företaget"
            description="Visas i sidfoten på alla mejl och på kvittot. Lagen kräver organisationsnummer och postadress vid distansförsäljning."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Juridiskt namn" className="sm:col-span-2">
                <input name="company_legalName" defaultValue={s.company.legalName} className={inputCls} />
              </Field>
              <Field label="Organisationsnummer">
                <input name="company_orgNumber" defaultValue={s.company.orgNumber} placeholder="556xxx-xxxx" className={inputCls} />
              </Field>
              <Field label="Momsregistreringsnummer">
                <input name="company_vatNumber" defaultValue={s.company.vatNumber} placeholder="SE556xxxxxxx01" className={inputCls} />
              </Field>
              <Field label="Postadress" className="sm:col-span-2">
                <input name="company_address1" defaultValue={s.company.address1} className={inputCls} />
              </Field>
              <Field label="Postnummer">
                <input name="company_postalCode" defaultValue={s.company.postalCode} className={inputCls} />
              </Field>
              <Field label="Ort">
                <input name="company_city" defaultValue={s.company.city} className={inputCls} />
              </Field>
              <Field label="E-post till kunder">
                <input name="company_email" type="email" required defaultValue={s.company.email} className={inputCls} />
              </Field>
              <Field label="Telefon (valfritt)">
                <input name="company_phone" defaultValue={s.company.phone} className={inputCls} />
              </Field>
            </div>
          </Card>

          <Card
            title="Avsändare på fraktsedlar"
            description="Skrivs på varje paket och är dit PostNord returnerar det som inte går att dela ut."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Namn" className="sm:col-span-2">
                <input name="sender_name" defaultValue={s.sender.name} className={inputCls} />
              </Field>
              <Field label="Gatuadress" className="sm:col-span-2">
                <input name="sender_address1" defaultValue={s.sender.address1} className={inputCls} />
              </Field>
              <Field label="Postnummer">
                <input name="sender_postalCode" defaultValue={s.sender.postalCode} className={inputCls} />
              </Field>
              <Field label="Ort">
                <input name="sender_city" defaultValue={s.sender.city} className={inputCls} />
              </Field>
              <Field label="Mobil">
                <input name="sender_phone" defaultValue={s.sender.phone} className={inputCls} />
              </Field>
              <Field label="E-post">
                <input name="sender_email" type="email" required defaultValue={s.sender.email} className={inputCls} />
              </Field>
            </div>
          </Card>

          <Card title="Frakt" description="Priset kunden betalar i kassan, inklusive moms.">
            <div className="flex flex-col gap-4">
              {s.shippingMethods.map((m, i) => (
                <div key={m.code} className="rounded-lg border border-white/10 p-3">
                  <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
                    <Field label="Namn i kassan">
                      <input name={`sm_${i}_label`} required defaultValue={m.label} className={inputCls} />
                    </Field>
                    <Field label="Pris (kr)">
                      <input
                        name={`sm_${i}_price`}
                        required
                        inputMode="decimal"
                        defaultValue={kr(m.priceOre)}
                        className={inputCls}
                      />
                    </Field>
                  </div>
                  <Field label="Beskrivning" className="mt-3">
                    <input name={`sm_${i}_description`} defaultValue={m.description} className={inputCls} />
                  </Field>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm text-ice-50/80">
                      <input
                        type="checkbox"
                        name={`sm_${i}_active`}
                        defaultChecked={m.active}
                        className="accent-[#99dffb]"
                      />
                      Visas i kassan
                    </label>
                    <span className="font-mono text-[0.7rem] text-ice-50/35">
                      {m.code} · {m.carrier}/{m.service}
                    </span>
                  </div>
                </div>
              ))}
              <Field
                label="Fri frakt från (kr)"
                hint="Lämna tomt för att alltid ta betalt för frakten."
              >
                <input
                  name="freeShippingThreshold"
                  inputMode="decimal"
                  defaultValue={
                    s.freeShippingThresholdOre !== null ? kr(s.freeShippingThresholdOre) : ""
                  }
                  className={inputCls}
                />
              </Field>
              <Field
                label="Emballagevikt (gram)"
                hint="Läggs ovanpå varornas vikt när fraktsedeln bokas. 0 om varans vikt redan inkluderar kartongen."
              >
                <input
                  name="packagingWeightGrams"
                  type="number"
                  min={0}
                  step={1}
                  required
                  defaultValue={s.packagingWeightGrams}
                  className={inputCls}
                />
              </Field>
            </div>
          </Card>

          <div className="flex flex-col gap-4">
            <Card title="Moms">
              <label className="flex items-start gap-2 text-sm leading-relaxed text-ice-50/85">
                <input
                  type="checkbox"
                  name="vatRegistered"
                  defaultChecked={s.vatRegistered}
                  className="mt-1 accent-[#99dffb]"
                />
                <span>
                  Företaget är momsregistrerat och redovisar moms
                  <span className="mt-0.5 block text-xs text-ice-50/50">
                    Påslaget: kvitton visar ”varav moms” (25 % ingår i priset). Avslaget: ingen
                    momsrad någonstans.
                  </span>
                </span>
              </label>
              <div className="mt-3">
                <Notice tone="warn">
                  Det här måste stämma med företagets faktiska registrering hos Skatteverket. Systemet
                  kan inte kontrollera det — en människa behöver bekräfta det innan butiken öppnar.
                </Notice>
              </div>
            </Card>

            <Card title="Larm och automatik">
              <div className="flex flex-col gap-3">
                <Field
                  label="Larmadress"
                  hint="Hit går ”ny order”, ”fraktsedel saknas”, lågt lager och kontaktformuläret."
                >
                  <input name="notifyEmail" type="email" required defaultValue={s.notifyEmail} className={inputCls} />
                </Field>
                <Field
                  label="Reservation i kassan (minuter)"
                  hint="Så länge hålls varan åt en kund som inte betalat klart."
                >
                  <input
                    name="reservationMinutes"
                    type="number"
                    min={10}
                    max={240}
                    step={1}
                    required
                    defaultValue={s.reservationMinutes}
                    className={inputCls}
                  />
                </Field>
                <Field
                  label="Be om omdöme (dagar efter leverans)"
                  hint="0 skickar förfrågan direkt när paketet är levererat."
                >
                  <input
                    name="reviewRequestDelayDays"
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    required
                    defaultValue={s.reviewRequestDelayDays}
                    className={inputCls}
                  />
                </Field>
              </div>
            </Card>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <SubmitButton pendingLabel="Sparar…">Spara inställningar</SubmitButton>
          <span className="text-xs text-ice-50/45">
            Ändrat fraktpris gäller nya köp direkt.
          </span>
        </div>
      </ActionForm>

      <div className="mt-8 flex flex-col gap-4">
        <Card
          title="Kopplingar"
          description="Sätts som miljövariabler i Vercel → projektet ic3 → Settings → Environment Variables. Här visas bara om de finns, aldrig vad de innehåller."
        >
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <Badge tone={isOwnBackend ? "ok" : "warn"}>
              Butik: {isOwnBackend ? "egen" : "Shopify"}
            </Badge>
            <Badge tone={provider === "mollie" && !isMollieTestMode() ? "ok" : provider === "none" ? "danger" : "warn"}>
              Betalning:{" "}
              {provider === "mollie"
                ? isMollieTestMode()
                  ? "Mollie test"
                  : "Mollie skarpt"
                : provider === "dev"
                  ? "simulerad"
                  : "saknas"}
            </Badge>
            <Badge tone={shipping === "postnord" && isPostnordProduction() ? "ok" : "warn"}>
              Frakt:{" "}
              {shipping === "postnord"
                ? isPostnordProduction()
                  ? "PostNord automatiskt"
                  : "PostNord testmiljö"
                : shipping === "simulated"
                  ? "simulerad"
                  : "manuellt"}
            </Badge>
            <Badge tone={isEmailConfigured() ? "ok" : "danger"}>
              E-post: {isEmailConfigured() ? "skickas" : "skickas inte"}
            </Badge>
          </div>
          <TableWrap minWidth="44rem">
            <thead>
              <tr>
                <Th>Variabel</Th>
                <Th>Läge</Th>
                <Th>Vad den gör</Th>
                <Th>Utan den</Th>
              </tr>
            </thead>
            <tbody>
              {env.map((row) => (
                <tr key={row.name}>
                  <Td mono>{row.name}</Td>
                  <Td>
                    <Badge tone={row.set ? "ok" : "warn"}>
                      {row.state ?? (row.set ? "Satt" : "Saknas")}
                    </Badge>
                  </Td>
                  <Td muted>{row.purpose}</Td>
                  <Td muted>{row.without}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Card>

        <Card
          id="import"
          title="Importera från Shopify"
          description="Flyttar över kunder (med klubbmedlemskap och samtycke som det står idag — ingen som avregistrerat sig prenumereras om) och orderhistorik. Lagersaldot jämförs men skrivs aldrig över."
        >
          <ShopifyImportCard configured={shopifyConfigured} />
        </Card>
      </div>
    </>
  );
}
