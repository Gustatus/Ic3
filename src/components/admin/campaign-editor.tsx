"use client";

/**
 * Skriv, förhandsgranska, testa och skicka ett utskick.
 *
 * Ordningen är avsiktlig och syns i gränssnittet: spara → skicka test till
 * er själva → skicka på riktigt. Skicka-knappen är låst så länge det finns
 * osparade ändringar, så att det som går ut är exakt det som testades.
 */
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  deleteCampaignAction,
  previewCampaignAction,
  saveCampaignAction,
  sendCampaignAction,
  sendCampaignTestAction,
} from "@/server/admin/actions";

import { ActionForm, SubmitButton } from "./action-form";
import { AUDIENCE_LABEL } from "./labels";
import { Card, Field, HtmlPreview, inputCls, Notice } from "./ui";

export type CampaignFields = {
  subject: string;
  preheader: string;
  heading: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  audience: "club" | "subscribers" | "buyers";
};

type Props = {
  id: string | null;
  initial: CampaignFields;
  /** Mottagare per målgrupp just nu. */
  counts: Record<CampaignFields["audience"], number>;
  notifyEmail: string;
  emailConfigured: boolean;
};

const KEYS: (keyof CampaignFields)[] = [
  "subject",
  "preheader",
  "heading",
  "body",
  "ctaLabel",
  "ctaUrl",
  "audience",
];

function same(a: CampaignFields, b: CampaignFields): boolean {
  return KEYS.every((k) => a[k] === b[k]);
}

export function CampaignEditor({ id, initial, counts, notifyEmail, emailConfigured }: Props) {
  const router = useRouter();
  const [fields, setFields] = useState<CampaignFields>(initial);
  const [saved, setSaved] = useState<CampaignFields>(initial);
  const [html, setHtml] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const seq = useRef(0);

  const dirty = !same(fields, saved);
  const recipients = counts[fields.audience];
  const set = <K extends keyof CampaignFields>(key: K, value: CampaignFields[K]) =>
    setFields((prev) => ({ ...prev, [key]: value }));

  // Förhandsvisningen ritas om en kort stund efter att man slutat skriva.
  const previewKey = useMemo(
    () => KEYS.filter((k) => k !== "audience").map((k) => fields[k]).join("\u0001"),
    [fields],
  );
  useEffect(() => {
    const mine = ++seq.current;
    const timer = window.setTimeout(async () => {
      const fd = new FormData();
      for (const k of KEYS) fd.set(k, fields[k]);
      try {
        const res = await previewCampaignAction({ ok: false }, fd);
        if (mine !== seq.current) return; // ett nyare anrop har redan gått iväg
        const data = res.data as { html?: string } | undefined;
        if (res.ok && data?.html) {
          setHtml(data.html);
          setPreviewError(null);
        } else {
          setPreviewError(res.error ?? "Förhandsvisningen kunde inte ritas.");
        }
      } catch {
        if (mine === seq.current) setPreviewError("Förhandsvisningen kunde inte ritas.");
      }
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Card title="Innehåll">
          <ActionForm
            action={saveCampaignAction}
            hidden={{ campaignId: id ?? "" }}
            onDone={(state) => {
              if (!state.ok) return;
              setSaved(fields);
              const newId = (state.data as { id?: string } | undefined)?.id;
              if (!id && newId) router.replace(`/admin/utskick/${newId}`);
              else router.refresh();
            }}
          >
            <div className="flex flex-col gap-3">
              <Field label="Ämnesrad" hint="Det första mottagaren ser. Kort och konkret.">
                <input
                  name="subject"
                  required
                  maxLength={150}
                  value={fields.subject}
                  onChange={(e) => set("subject", e.target.value)}
                  placeholder="24 timmar före alla andra: DROP 02"
                  className={inputCls}
                />
              </Field>
              <Field label="Förhandsgranskningstext" hint="Raden som syns bredvid ämnet i inkorgen.">
                <input
                  name="preheader"
                  maxLength={200}
                  value={fields.preheader}
                  onChange={(e) => set("preheader", e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Rubrik i mejlet">
                <input
                  name="heading"
                  maxLength={120}
                  value={fields.heading}
                  onChange={(e) => set("heading", e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Brödtext" hint="Vanlig text. En tom rad ger ett nytt stycke.">
                <textarea
                  name="body"
                  required
                  rows={9}
                  maxLength={10000}
                  value={fields.body}
                  onChange={(e) => set("body", e.target.value)}
                  className={inputCls}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                <Field label="Knapptext">
                  <input
                    name="ctaLabel"
                    maxLength={40}
                    value={fields.ctaLabel}
                    onChange={(e) => set("ctaLabel", e.target.value)}
                    placeholder="Köp nu"
                    className={inputCls}
                  />
                </Field>
                <Field label="Knappens länk">
                  <input
                    name="ctaUrl"
                    type="url"
                    maxLength={500}
                    value={fields.ctaUrl}
                    onChange={(e) => set("ctaUrl", e.target.value)}
                    placeholder="https://ic3sweden.se/products/…"
                    className={inputCls}
                  />
                </Field>
              </div>
              <Field label="Skickas till">
                <select
                  name="audience"
                  value={fields.audience}
                  onChange={(e) => set("audience", e.target.value as CampaignFields["audience"])}
                  className={inputCls}
                >
                  {(Object.keys(AUDIENCE_LABEL) as CampaignFields["audience"][]).map((a) => (
                    <option key={a} value={a}>
                      {AUDIENCE_LABEL[a]} — {counts[a]} st
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <SubmitButton pendingLabel="Sparar…">Spara utkast</SubmitButton>
              {dirty ? (
                <span className="text-xs text-amber-300">Osparade ändringar</span>
              ) : id ? (
                <span className="text-xs text-ice-50/45">Sparat</span>
              ) : null}
            </div>
          </ActionForm>
        </Card>

        <Card
          title="1. Skicka ett test till er själva"
          description={`Går till ${notifyEmail}. Läs det i en riktig inkorg, i mobilen, och klicka på knappen.`}
        >
          {!emailConfigured ? (
            <div className="mb-3">
              <Notice tone="warn">
                Ingen mejltjänst är kopplad ännu. Testet sparas i mejlloggen under Händelser i
                stället för att skickas.
              </Notice>
            </div>
          ) : null}
          <ActionForm action={sendCampaignTestAction} hidden={{ campaignId: id ?? "" }}>
            <SubmitButton variant="ghost" pendingLabel="Skickar test…" disabled={!id || dirty}>
              Skicka test till oss
            </SubmitButton>
            {!id || dirty ? (
              <p className="mt-2 text-xs text-ice-50/45">Spara utkastet först.</p>
            ) : null}
          </ActionForm>
        </Card>

        <Card
          tone="accent"
          title={`2. Skicka till ${recipients} mottagare`}
          description={`${AUDIENCE_LABEL[fields.audience]}. Bara de som har aktivt samtycke får mejlet, och alla får en avregistreringslänk.`}
        >
          <ActionForm
            action={sendCampaignAction}
            hidden={{ campaignId: id ?? "" }}
            onDone={(state) => {
              if (state.ok) router.refresh();
            }}
          >
            <label className="flex items-start gap-2 text-sm leading-relaxed text-ice-50/85">
              <input type="checkbox" name="confirm" required className="mt-1 accent-[#99dffb]" />
              <span>
                Jag har läst testmejlet och vill skicka det här utskicket till {recipients}{" "}
                {recipients === 1 ? "person" : "personer"} nu. Ett skickat utskick går inte att
                ångra eller ändra.
              </span>
            </label>
            <div className="mt-3">
              <SubmitButton pendingLabel="Köar utskicket…" disabled={!id || dirty || recipients === 0}>
                Skicka utskicket
              </SubmitButton>
            </div>
            {recipients === 0 ? (
              <p className="mt-2 text-xs text-amber-300">
                Den valda målgruppen är tom — det finns ingen att skicka till.
              </p>
            ) : !id || dirty ? (
              <p className="mt-2 text-xs text-ice-50/45">Spara utkastet först.</p>
            ) : null}
          </ActionForm>
        </Card>

        {id ? (
          <ActionForm
            action={deleteCampaignAction}
            hidden={{ campaignId: id }}
            confirm="Ta bort utkastet? Det går inte att få tillbaka."
            onDone={(state) => {
              if (state.ok) router.replace("/admin/utskick");
            }}
          >
            <SubmitButton variant="danger" pendingLabel="Tar bort…">
              Ta bort utkastet
            </SubmitButton>
          </ActionForm>
        ) : null}
      </div>

      <div>
        <div className="xl:sticky xl:top-6">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold text-ice-50">Så här ser mejlet ut</h2>
            <span className="truncate text-xs text-ice-50/45">Ämne: {fields.subject || "—"}</span>
          </div>
          {previewError ? (
            <Notice tone="danger">{previewError}</Notice>
          ) : html ? (
            <HtmlPreview html={html} title="Förhandsvisning av utskicket" height={720} />
          ) : (
            <div className="flex h-64 items-center justify-center rounded-lg border border-white/10 text-sm text-ice-50/40">
              Ritar förhandsvisning…
            </div>
          )}
          <p className="mt-2 text-xs leading-relaxed text-ice-50/40">
            Förhandsvisningen uppdateras medan du skriver. Avregistreringslänken i sidfoten blir
            personlig för varje mottagare.
          </p>
        </div>
      </div>
    </div>
  );
}
