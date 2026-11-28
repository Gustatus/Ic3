"use client";

import Image from "next/image";
import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";

import { trackEvent } from "@/components/analytics";
import { useCart } from "@/components/cart/cart-provider";
import { Turntable } from "@/components/product/turntable";
import { isOwnBackend } from "@/lib/backend";
import { formatMoney, cx } from "@/lib/format";
import { isReleased } from "@/lib/site";
import type { Product } from "@/lib/types";

type Props = {
  product: Product;
};

export function ProductView({ product }: Props) {
  const { addLine } = useCart();
  const options = product.options;
  const [selected, setSelected] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const opt of options) initial[opt.name] = opt.values[0];
    // align with first available variant if possible
    const firstAvailable = product.variants.find((v) => v.availableForSale);
    (firstAvailable ?? product.variants[0])?.selectedOptions.forEach((s) => {
      initial[s.name] = s.value;
    });
    return initial;
  });
  const [quantity, setQuantity] = useState(1);
  const [view, setView] = useState<"gallery" | "turntable">("turntable");
  const [addedPulse, setAddedPulse] = useState(false);

  // view_item — utan detta går det inte att se hur många som tittar på
  // produkten men inte köper, alltså var vi tappar folk.
  useEffect(() => {
    trackEvent("view_item", {
      currency: product.priceRange.minVariantPrice.currencyCode,
      value: Number(product.priceRange.minVariantPrice.amount),
      items: [{ item_id: product.handle, item_name: product.title }],
    });
  }, [product.handle, product.title, product.priceRange]);

  const currentVariant = useMemo(() => {
    return (
      product.variants.find((v) =>
        v.selectedOptions.every((s) => selected[s.name] === s.value),
      ) ?? product.variants[0]
    );
  }, [product.variants, selected]);

  const turntableImages = product.turntableImages ?? product.images;
  const galleryImages = product.images;
  const price = currentVariant?.price ?? product.priceRange.minVariantPrice;
  const preRelease = !isReleased();
  const soldOut = !currentVariant?.availableForSale;
  // Placeholder = produkten kommer från den lokala katalogen, inte Shopify.
  // Varianterna saknar riktiga id:n, så kassan får aldrig öppnas för dem.
  const placeholder = product.isPlaceholder === true;
  const buyDisabled = placeholder || preRelease || soldOut;
  // Sätts bara när lagret är lågt (se server/catalog.ts).
  const lowStock = currentVariant?.quantityAvailable;
  const maxQuantity = Math.min(lowStock ?? 10, 10);

  // Mobil: köpknappen ligger en bra bit ner på sidan. När den inte syns visas
  // en fast köprad längst ner, så att det alltid går att köpa med ett tryck.
  const buyRowRef = useRef<HTMLDivElement>(null);
  const [buyRowVisible, setBuyRowVisible] = useState(true);
  useEffect(() => {
    const el = buyRowRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setBuyRowVisible(entry.isIntersecting),
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const showStickyBuy = !buyDisabled && !buyRowVisible;
  // Andra fasta element (chattknappen) läser den här variabeln och flyttar sig
  // uppåt, så att de inte hamnar ovanpå köpraden.
  useEffect(() => {
    const root = document.documentElement;
    const mobile = window.matchMedia("(max-width: 767px)").matches;
    if (showStickyBuy && mobile) root.style.setProperty("--ic3-bottom-inset", "76px");
    else root.style.removeProperty("--ic3-bottom-inset");
    return () => {
      root.style.removeProperty("--ic3-bottom-inset");
    };
  }, [showStickyBuy]);
  useEffect(() => {
    setQuantity((q) => Math.min(q, maxQuantity));
  }, [maxQuantity]);

  function onAdd() {
    if (!currentVariant || buyDisabled) return;
    addLine({
      variantId: currentVariant.id,
      productHandle: product.handle,
      productId: product.id,
      title: product.title,
      variantTitle: currentVariant.title,
      quantity,
      price: currentVariant.price,
      image:
        currentVariant.image ??
        product.featuredImage ??
        product.images[0] ??
        null,
    });
    trackEvent("add_to_cart", {
      currency: currentVariant.price.currencyCode,
      value: Number(currentVariant.price.amount) * quantity,
      items: [
        {
          item_id: product.handle,
          item_name: product.title,
          item_variant: currentVariant.title,
          price: Number(currentVariant.price.amount),
          quantity,
        },
      ],
    });
    setAddedPulse(true);
    window.setTimeout(() => setAddedPulse(false), 1000);
  }

  return (
    <>
    <div className="grid gap-12 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
      <section className="flex flex-col gap-6">
        <div className="flex items-center gap-2">
          <ToggleButton
            active={view === "turntable"}
            onClick={() => setView("turntable")}
          >
            360° viewer
          </ToggleButton>
          <ToggleButton
            active={view === "gallery"}
            onClick={() => setView("gallery")}
          >
            Galleri
          </ToggleButton>
        </div>

        {view === "turntable" ? (
          <Turntable images={turntableImages} name={product.title} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {galleryImages.map((img, i) => (
              <div
                key={img.url + i}
                className="relative aspect-square overflow-hidden rounded-sm bg-white/5"
              >
                <Image
                  src={img.url}
                  alt={img.altText ?? product.title}
                  fill
                  sizes="(min-width: 1024px) 25vw, 50vw"
                  className="object-cover"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-8">
        <header>
          <span className="chip">
            {product.tags.includes("drop-01") ? "Drop 01" : "IC3 core"}
          </span>
          <h1 className="mt-5 display-heading text-4xl leading-tight text-ice-50 md:text-6xl">
            {product.title}
          </h1>
          <p className="mt-4 font-mono text-lg text-ice">
            {formatMoney(price)}
            <span className="ml-3 text-xs tracking-[0.25em] text-ice-50/50">
              inkl. moms
            </span>
          </p>
        </header>

        <p className="text-base leading-relaxed text-ice-50/80">
          {product.description}
        </p>

        {options.map((opt) => (
          <div key={opt.name} className="flex flex-col gap-3">
            <div className="flex items-center justify-between text-xs uppercase tracking-[0.3em] text-ice-50/70">
              <span>{opt.name === "Size" ? "Storlek" : opt.name}</span>
              <span>{selected[opt.name]}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {opt.values.map((value) => {
                const active = selected[opt.name] === value;
                const enabled = product.variants.some(
                  (v) =>
                    v.availableForSale &&
                    v.selectedOptions.every((s) =>
                      s.name === opt.name
                        ? s.value === value
                        : selected[s.name] === s.value,
                    ),
                );
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={!enabled}
                    onClick={() =>
                      setSelected((prev) => ({ ...prev, [opt.name]: value }))
                    }
                    className={cx(
                      "min-w-[3rem] rounded-sm border px-4 py-2 font-display text-sm uppercase tracking-[0.2em] transition",
                      active
                        ? "border-ice bg-ice text-ink"
                        : enabled
                          ? "border-white/10 bg-white/5 text-ice-50 hover:border-ice"
                          : "cursor-not-allowed border-white/5 bg-white/5 text-ice-50/30 line-through",
                    )}
                  >
                    {value}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        <div ref={buyRowRef} className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-0 rounded-full border border-white/10">
            <button
              type="button"
              aria-label="Minska antal"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="h-11 w-11 text-ice-50/80 hover:text-ice"
            >
              −
            </button>
            <span className="w-10 text-center font-mono text-ice-50">
              {quantity}
            </span>
            <button
              type="button"
              aria-label="Öka antal"
              onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))}
              disabled={quantity >= maxQuantity}
              className="h-11 w-11 text-ice-50/80 hover:text-ice disabled:opacity-30"
            >
              +
            </button>
          </div>
          <motion.button
            type="button"
            onClick={onAdd}
            disabled={buyDisabled}
            animate={addedPulse ? { scale: [1, 1.03, 1] } : { scale: 1 }}
            transition={{ duration: 0.4 }}
            className={cx("btn flex-1", buyDisabled ? "btn-ghost" : "btn-primary")}
          >
            {preRelease
              ? "Släpps 1 augusti"
              : placeholder
                ? // Egen butik: releasen är passerad, så "Släpps 1 augusti"
                  // vore fel. Platshållaren betyder att katalogen inte går
                  // att nå just nu.
                  isOwnBackend
                  ? "Inte tillgänglig just nu"
                  : "Släpps 1 augusti"
                : soldOut
                ? "Slut i lager"
                : addedPulse
                  ? "Tillagd ✓"
                  : "Lägg i varukorg"}
          </motion.button>
        </div>

        {!buyDisabled ? (
          <ul className="grid gap-2.5 text-sm text-ice-50/75">
            <li className="flex items-start gap-3">
              <Dot tone={lowStock ? "ember" : "ice"} />
              <span>
                {lowStock ? (
                  <>
                    <strong className="font-medium text-ice-50">
                      Bara {lowStock} kvar i lager
                    </strong>{" "}
                    — skickas inom 1–3 arbetsdagar.
                  </>
                ) : (
                  <>
                    <strong className="font-medium text-ice-50">I lager</strong> — skickas
                    inom 1–3 arbetsdagar.
                  </>
                )}
              </span>
            </li>
            <li className="flex items-start gap-3">
              <Dot />
              <span>Frakt 49 kr inom Sverige med PostNord. Spårbart, hem till brevlådan.</span>
            </li>
            <li className="flex items-start gap-3">
              <Dot />
              <span>14 dagars ångerrätt från att du fått varan.</span>
            </li>
            {isOwnBackend ? (
              <li className="flex items-start gap-3">
                <Dot />
                <span>Betala med Swish, kort eller Klarna.</span>
              </li>
            ) : null}
          </ul>
        ) : null}

        <div className="grid gap-6 border-t border-white/5 pt-8">
          <details className="group" open>
            <summary className="flex cursor-pointer items-center justify-between font-display text-sm uppercase tracking-[0.3em] text-ice-50/80 hover:text-ice">
              Material & passform
              <span className="ml-auto transition group-open:rotate-45">+</span>
            </summary>
            <p className="mt-4 text-sm leading-relaxed text-ice-50/70">
              Huvudmaterial i premiumkvalitet. Rengör kallt, vänd ut och in vid
              tvätt. Skapad för att mjukna med bärandet. Passform och storlek
              finns i storleksguiden nedan.
            </p>
          </details>
          <details className="group">
            <summary className="flex cursor-pointer items-center justify-between font-display text-sm uppercase tracking-[0.3em] text-ice-50/80 hover:text-ice">
              Frakt & retur
              <span className="ml-auto transition group-open:rotate-45">+</span>
            </summary>
            <p className="mt-4 text-sm leading-relaxed text-ice-50/70">
              Frakt 49 kr inom Sverige, oavsett ordervärde. Levereras med
              PostNord på 2–4 arbetsdagar. 14 dagars ångerrätt enligt svensk
              lag. Returfrakt bekostas av kunden.
            </p>
          </details>
          <details className="group">
            <summary className="flex cursor-pointer items-center justify-between font-display text-sm uppercase tracking-[0.3em] text-ice-50/80 hover:text-ice">
              Storlek & passform
              <span className="ml-auto transition group-open:rotate-45">+</span>
            </summary>
            <p className="mt-4 text-sm leading-relaxed text-ice-50/70">
              One size — justerbar passform bak gör att kepsen passar de
              flesta huvuden (ca 54–62 cm omkrets). Strukturerad 6-panel med
              curved brim.
            </p>
          </details>
        </div>
      </section>
    </div>

    {showStickyBuy ? (
      <div
        role="region"
        aria-label="Köp"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-ink/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur md:hidden"
      >
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-sm uppercase tracking-[0.12em] text-ice-50">
              {product.title}
            </p>
            <p className="font-mono text-sm text-ice">
              {formatMoney(price)}
              {lowStock ? (
                <span className="ml-2 font-body text-xs text-ember">
                  Bara {lowStock} kvar
                </span>
              ) : null}
            </p>
          </div>
          <button
            type="button"
            onClick={onAdd}
            className="btn btn-primary !px-5 !py-3 !text-sm"
          >
            {addedPulse ? "Tillagd ✓" : "Lägg i varukorg"}
          </button>
        </div>
      </div>
    ) : null}
    </>
  );
}

function Dot({ tone = "ice" }: { tone?: "ice" | "ember" }) {
  return (
    <span
      aria-hidden
      className={cx(
        "mt-[0.45rem] h-1.5 w-1.5 flex-none rounded-full",
        tone === "ember" ? "bg-ember" : "bg-ice",
      )}
    />
  );
}

function ToggleButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "rounded-full border px-4 py-1.5 font-display text-[0.65rem] uppercase tracking-[0.3em] transition",
        active
          ? "border-ice bg-ice text-ink"
          : "border-white/10 bg-white/5 text-ice-50/70 hover:border-ice/50",
      )}
    >
      {children}
    </button>
  );
}
