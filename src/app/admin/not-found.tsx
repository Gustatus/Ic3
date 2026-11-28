import Link from "next/link";

import { btnPrimary } from "@/components/admin/ui";

export default function AdminNotFound() {
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <h1 className="text-2xl font-semibold text-ice-50">Hittades inte</h1>
      <p className="mt-2 text-sm leading-relaxed text-ice-50/55">
        Det du letar efter finns inte — ordern, kunden eller utskicket kan ha tagits bort, eller så
        är länken fel.
      </p>
      <Link href="/admin" className={`${btnPrimary} mt-6`}>
        Till översikten
      </Link>
    </div>
  );
}
