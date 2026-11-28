import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { AdminLoginForm } from "@/components/admin/login-form";
import { Notice } from "@/components/admin/ui";
import { isAdminAuthEnabled } from "@/lib/admin-session";
import { isAdmin } from "@/server/admin/auth";

export const metadata: Metadata = { title: "Logga in" };
export const dynamic = "force-dynamic";

/**
 * Den enda adminsidan utan requireAdmin() — det är hit man skickas när man
 * inte är inloggad. Den visar ingen data.
 */
export default function AdminLoginPage({
  searchParams,
}: {
  searchParams: { next?: string };
}) {
  if (isAdmin()) redirect("/admin");
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 px-5 py-16">
      {!isAdminAuthEnabled ? (
        <div className="w-full max-w-sm">
          <Notice tone="danger" title="Lösenord saknas">
            Sätt <code className="text-ice">ADMIN_PASSWORD</code> (minst 12 tecken) och helst{" "}
            <code className="text-ice">ADMIN_SESSION_SECRET</code> (minst 32 tecken) i Vercel →
            projektet ic3 → Settings → Environment Variables, och deploya om. Innan dess går det
            inte att logga in.
          </Notice>
        </div>
      ) : null}
      <AdminLoginForm next={searchParams.next} />
    </div>
  );
}
