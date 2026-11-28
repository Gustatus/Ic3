import { cx } from "@/lib/format";
import type { ShopFulfillmentStatus } from "@/lib/types";

const STEPS = ["Betald", "Fraktsedel skapad", "Skickad", "Levererad"] as const;

const REACHED: Record<ShopFulfillmentStatus, number> = {
  unfulfilled: 0,
  label_created: 1,
  shipped: 2,
  delivered: 3,
  // A returned parcel did get as far as being shipped.
  returned: 2,
};

/** Where the order is, as four steps. Purely presentational. */
export function OrderProgress({ status }: { status: ShopFulfillmentStatus }) {
  const reached = REACHED[status];
  return (
    <ol
      aria-label="Orderns status"
      className="grid grid-cols-4 gap-2"
    >
      {STEPS.map((label, i) => {
        const done = i <= reached;
        const current = i === reached;
        return (
          <li key={label} aria-current={current ? "step" : undefined} className="min-w-0">
            <div
              className={cx(
                "h-1.5 rounded-full",
                done ? "bg-ice shadow-ice" : "bg-white/10",
              )}
            />
            <div className="mt-3 flex items-start gap-2">
              <span
                aria-hidden="true"
                className={cx(
                  "mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full text-[0.65rem] font-bold",
                  done ? "bg-ice text-ink" : "border border-white/15 text-ice-50/40",
                )}
              >
                {done ? "✓" : i + 1}
              </span>
              <span
                className={cx(
                  "font-display text-[0.7rem] uppercase leading-tight tracking-[0.14em] sm:text-xs",
                  done ? "text-ice-50" : "text-ice-50/40",
                )}
              >
                {label}
                <span className="sr-only">{done ? " — klart" : " — inte ännu"}</span>
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
