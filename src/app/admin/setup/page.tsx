import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Card, PageHeader } from "@/components/admin/ui";
import { requireAdmin } from "@/server/admin/auth";
import { isDbConfigured } from "@/server/db/client";

export const metadata: Metadata = { title: "Uppsättning" };

/** Hit skickas varje adminsida så länge butikens databas inte är kopplad. */
export default async function AdminSetupPage() {
  await requireAdmin("page", { allowNoDb: true });
  if (isDbConfigured) redirect("/admin");

  return (
    <>
      <PageHeader
        title="Databasen är inte kopplad ännu"
        description="Admin läser ordrar, lager och kunder ur butikens egen databas. Den finns inte i den här miljön, så det finns inget att visa — och inget har gått förlorat."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Så kopplar du den">
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ice-50/80">
            <li>
              Skapa en Postgres-databas (t.ex. Neon via Vercel → Storage) för projektet{" "}
              <strong className="text-ice-50">ic3</strong>.
            </li>
            <li>
              Lägg anslutningssträngen som miljövariabeln{" "}
              <code className="text-ice">DATABASE_URL</code> (den poolade adressen) i Vercel →
              Settings → Environment Variables.
            </li>
            <li>
              Kör migreringarna en gång: <code className="text-ice">npm run db:migrate</code> och{" "}
              <code className="text-ice">npm run db:seed</code>.
            </li>
            <li>Deploya om. Ladda sedan om den här sidan.</li>
          </ol>
        </Card>
        <Card title="Under tiden">
          <p className="text-sm leading-relaxed text-ice-50/80">
            Så länge <code className="text-ice">NEXT_PUBLIC_SHOP_BACKEND</code> inte är satt till{" "}
            <code className="text-ice">own</code> säljer butiken precis som förut via Shopify.
            Ordrar och kunder hanteras då i Shopify-admin.
          </p>
        </Card>
      </div>
    </>
  );
}
