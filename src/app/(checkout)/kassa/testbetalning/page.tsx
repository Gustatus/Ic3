import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { TestPayment } from "@/components/checkout/test-payment";
import { isOwnBackend } from "@/lib/backend";
import { paymentProviderId } from "@/server/payments";

export const metadata: Metadata = {
  title: "Testbetalning",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

type PageProps = {
  searchParams: { ref?: string; token?: string };
};

/**
 * Only exists while the shop runs on the payment simulator. With a real
 * provider (or in production) this address is a 404.
 */
export default function TestPaymentPage({ searchParams }: PageProps) {
  if (!isOwnBackend || paymentProviderId() !== "dev") notFound();
  const ref = searchParams.ref ?? "";
  const token = searchParams.token ?? "";
  if (!/^dev_[A-Za-z0-9_-]{8,120}$/.test(ref) || !/^[A-Za-z0-9_-]{16,80}$/.test(token)) {
    notFound();
  }

  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-4 py-12">
      <div className="rounded-2xl border border-ember/40 bg-ember/[0.06] p-8">
        <span className="inline-block rounded-full bg-ember px-3 py-1 font-display text-xs uppercase tracking-[0.25em] text-ink">
          Testläge
        </span>
        <h1 className="mt-5 display-heading text-4xl text-ice-50">Testbetalning</h1>
        <p className="mt-4 text-sm leading-relaxed text-ice-50/75">
          Det här är en simulerad betalsida. Inga pengar dras och ingen riktig
          betalleverantör är inkopplad — välj hur betalningen ska sluta, så
          behandlar butiken ordern precis som vid ett riktigt köp.
        </p>
        <TestPayment paymentRef={ref} token={token} />
      </div>
    </div>
  );
}
