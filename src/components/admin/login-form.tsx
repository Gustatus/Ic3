"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { btnPrimary, inputCls, labelCls } from "./ui";

export function AdminLoginForm({ next }: { next?: string }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(json?.error ?? "Inloggningen misslyckades.");
      }
      setPassword("");
      // Bara interna adminadresser — aldrig en adress utifrån.
      const target = next && /^\/admin(\/|$)/.test(next) ? next : "/admin";
      router.push(target);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Något gick fel.");
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="w-full max-w-sm rounded-xl border border-white/10 bg-white/[0.03] p-7"
    >
      <div className="flex items-baseline gap-2">
        <span className="font-display text-2xl tracking-[0.2em] text-ice-50">IC3</span>
        <span className="text-sm text-ice-50/40">admin</span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-ice-50/55">
        Ordrar, lager, kunder och utskick. Bara för oss som driver butiken.
      </p>
      <label htmlFor="admin-password" className={`${labelCls} mt-6`}>
        Lösenord
      </label>
      <input
        id="admin-password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        disabled={pending}
        className={inputCls}
      />
      {error ? (
        <p role="alert" className="mt-3 text-sm leading-relaxed text-ember">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className={`${btnPrimary} mt-5 w-full`}>
        {pending ? "Loggar in…" : "Logga in"}
      </button>
    </form>
  );
}
