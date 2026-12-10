"use client";

/**
 * Admins ram: sidomeny på bred skärm, en kompakt rad med utfällbar meny i
 * mobilen. Siffrorna i menyn är "saker som väntar på dig" — de är till för
 * att man ska se var dagens arbete finns utan att öppna varje sida.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { cls } from "./ui";

export type ShellCounts = {
  pack: number;
  attention: number;
  messages: number;
  reviews: number;
  deadJobs: number;
} | null;

type Item = { href: string; label: string; count?: number; alert?: boolean };

function groups(counts: ShellCounts): { title: string; items: Item[] }[] {
  return [
    {
      title: "Dagligt",
      items: [
        { href: "/admin", label: "Översikt", count: counts?.attention, alert: true },
        { href: "/admin/packa", label: "Packa & skicka", count: counts?.pack },
        { href: "/admin/ordrar", label: "Ordrar" },
        { href: "/admin/lager", label: "Lager" },
        { href: "/admin/ekonomi", label: "Ekonomi" },
      ],
    },
    {
      title: "Kunder",
      items: [
        { href: "/admin/kunder", label: "Kunder" },
        { href: "/admin/klubb", label: "Klubb & prenumeranter" },
        { href: "/admin/utskick", label: "Utskick" },
        { href: "/admin/rabatter", label: "Rabattkoder" },
        { href: "/admin/recensioner", label: "Omdömen", count: counts?.reviews },
        { href: "/admin/meddelanden", label: "Meddelanden", count: counts?.messages },
      ],
    },
    {
      title: "System",
      items: [
        { href: "/admin/handelser", label: "Händelser", count: counts?.deadJobs, alert: true },
        { href: "/admin/installningar", label: "Inställningar" },
      ],
    },
  ];
}

function isActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Nav({
  counts,
  pathname,
  onNavigate,
}: {
  counts: ShellCounts;
  pathname: string;
  onNavigate?: () => void;
}) {
  return (
    <nav className="flex flex-col gap-5" aria-label="Admin">
      {groups(counts).map((group) => (
        <div key={group.title}>
          <div className="mb-1.5 px-3 text-[0.65rem] font-medium uppercase tracking-[0.18em] text-ice-50/35">
            {group.title}
          </div>
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cls(
                      "flex items-center justify-between gap-3 rounded-md px-3 py-2 text-sm transition",
                      active
                        ? "bg-ice/10 font-medium text-ice"
                        : "text-ice-50/70 hover:bg-white/5 hover:text-ice-50",
                    )}
                  >
                    <span>{item.label}</span>
                    {item.count ? (
                      <span
                        className={cls(
                          "min-w-[1.4rem] rounded-full px-1.5 py-0.5 text-center text-[0.7rem] font-semibold tabular-nums",
                          item.alert ? "bg-ember/20 text-ember" : "bg-ice/15 text-ice",
                        )}
                      >
                        {item.count}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function LogoutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        await fetch("/api/admin/login", { method: "DELETE" }).catch(() => undefined);
        router.push("/admin/login");
        router.refresh();
      }}
      className="rounded-md px-3 py-2 text-left text-sm text-ice-50/50 transition hover:bg-white/5 hover:text-ice-50 disabled:opacity-50"
    >
      {pending ? "Loggar ut…" : "Logga ut"}
    </button>
  );
}

export function AdminShell({
  counts,
  children,
  banner,
}: {
  counts: ShellCounts;
  children: ReactNode;
  /** Varningsrad överst på alla sidor, t.ex. "testläge". */
  banner?: ReactNode;
}) {
  const pathname = usePathname() ?? "/admin";
  const [open, setOpen] = useState(false);

  // Stäng mobilmenyn när man landat på en ny sida.
  useEffect(() => setOpen(false), [pathname]);

  const waiting = counts ? counts.pack + counts.attention + counts.messages + counts.reviews : 0;

  return (
    <div className="min-h-screen bg-ink text-ice-50 lg:flex">
      {/* Bred skärm: fast sidomeny */}
      <aside className="hidden w-60 flex-none flex-col border-r border-white/10 bg-ink-900/40 lg:flex">
        <div className="sticky top-0 flex h-screen flex-col gap-6 overflow-y-auto p-4">
          <Link href="/admin" className="px-3 pt-2">
            <span className="font-display text-xl tracking-[0.2em] text-ice-50">IC3</span>
            <span className="ml-2 text-xs text-ice-50/40">admin</span>
          </Link>
          <Nav counts={counts} pathname={pathname} />
          <div className="mt-auto flex flex-col gap-0.5 border-t border-white/10 pt-3">
            <a
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md px-3 py-2 text-sm text-ice-50/50 transition hover:bg-white/5 hover:text-ice-50"
            >
              Öppna butiken ↗
            </a>
            <LogoutButton />
          </div>
        </div>
      </aside>

      {/* Mobil: rad överst + utfällbar meny */}
      <div className="sticky top-0 z-40 border-b border-white/10 bg-ink/95 backdrop-blur lg:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <Link href="/admin" className="flex items-baseline gap-2">
            <span className="font-display text-lg tracking-[0.2em] text-ice-50">IC3</span>
            <span className="text-xs text-ice-50/40">admin</span>
          </Link>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="admin-mobile-nav"
            className="flex items-center gap-2 rounded-md border border-white/15 px-3 py-1.5 text-sm text-ice-50/90"
          >
            {open ? "Stäng" : "Meny"}
            {!open && waiting ? (
              <span className="rounded-full bg-ice/15 px-1.5 text-[0.7rem] font-semibold text-ice">
                {waiting}
              </span>
            ) : null}
          </button>
        </div>
        {open ? (
          <div id="admin-mobile-nav" className="max-h-[75vh] overflow-y-auto border-t border-white/10 p-3">
            <Nav counts={counts} pathname={pathname} onNavigate={() => setOpen(false)} />
            <div className="mt-4 flex flex-col gap-0.5 border-t border-white/10 pt-3">
              <a
                href="/"
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-md px-3 py-2 text-sm text-ice-50/50"
              >
                Öppna butiken ↗
              </a>
              <LogoutButton />
            </div>
          </div>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        {banner}
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
