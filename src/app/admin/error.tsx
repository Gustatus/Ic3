"use client";

import { useEffect } from "react";

import { btnGhost, btnPrimary } from "@/components/admin/ui";

/**
 * Felruta för admin. Visar att något gick snett utan att blanka hela sidan,
 * och ger en väg vidare. Detaljerna hamnar i serverloggen (Vercel → Logs).
 */
export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[admin]", error);
  }, [error]);

  return (
    <div className="mx-auto max-w-lg py-16">
      <div className="rounded-xl border border-ember/40 bg-ember/[0.06] p-6">
        <h1 className="text-lg font-semibold text-ember">Sidan kunde inte visas</h1>
        <p className="mt-2 text-sm leading-relaxed text-ice-50/75">
          Något gick fel när sidan hämtades — oftast att databasen inte svarade just då. Inget har
          ändrats eller gått förlorat. Försök igen; händer det flera gånger, kontrollera
          databaskopplingen i Vercel.
        </p>
        {error.digest ? (
          <p className="mt-3 font-mono text-xs text-ice-50/40">Felkod: {error.digest}</p>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={reset} className={btnPrimary}>
            Försök igen
          </button>
          <a href="/admin" className={btnGhost}>
            Till översikten
          </a>
        </div>
      </div>
    </div>
  );
}
