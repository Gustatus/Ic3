"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "@/lib/format";
import type { ProductImage } from "@/lib/types";

type TurntableProps = {
  images: ProductImage[];
  /** Alt label prefix */
  name: string;
};

/** Pixels of horizontal drag per frame, before clamping to the box width. */
const MIN_STEP = 70;
const MAX_STEP = 160;
/** Movement before a press counts as a drag, so taps and scrolls don't turn it. */
const DRAG_THRESHOLD = 6;
const AUTOPLAY_MS = 2200;

/**
 * Angle viewer: drag sideways (or use the arrow keys) to step through the
 * product's angle shots. Every frame is mounted at once and cross-faded, so
 * a step never waits for a download. One frame per fixed distance keeps a
 * fast flick from spinning through everything.
 */
export function Turntable({ images, name }: TurntableProps) {
  const count = images.length;
  const [index, setIndex] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);
  const [dragging, setDragging] = useState(false);
  const indexRef = useRef(0);
  const drag = useRef<{ x: number; index: number; active: boolean; id: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const show = useCallback(
    (next: number) => {
      const wrapped = ((next % count) + count) % count;
      if (wrapped === indexRef.current) return;
      indexRef.current = wrapped;
      setIndex(wrapped);
    },
    [count],
  );

  // Gentle autoplay until the first interaction, never with reduced motion.
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced && count > 1) setAutoPlay(true);
  }, [count]);

  useEffect(() => {
    if (!autoPlay || dragging || count < 2) return;
    const id = window.setInterval(() => show(indexRef.current + 1), AUTOPLAY_MS);
    return () => window.clearInterval(id);
  }, [autoPlay, dragging, count, show]);

  const stepPx = () => {
    const width = containerRef.current?.clientWidth ?? 400;
    return Math.min(MAX_STEP, Math.max(MIN_STEP, width / Math.max(count, 1)));
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || count < 2) return;
    drag.current = { x: event.clientX, index: indexRef.current, active: false, id: event.pointerId };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const delta = event.clientX - d.x;
    if (!d.active) {
      if (Math.abs(delta) < DRAG_THRESHOLD) return;
      d.active = true;
      setDragging(true);
      setAutoPlay(false);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    // Drag left for the next angle, right for the previous, like swiping. A
    // drag stops at the first and last angle: the shots are not a continuous
    // turn, so wrapping round would jump from the front to a close-up.
    const target = d.index - Math.round(delta / stepPx());
    show(Math.min(count - 1, Math.max(0, target)));
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    drag.current = null;
    setDragging(false);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    setAutoPlay(false);
    show(indexRef.current + (event.key === "ArrowRight" ? 1 : -1));
  };

  if (!count) return null;

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={containerRef}
        role="group"
        aria-roledescription="bildvisare"
        aria-label={`${name}: dra i sidled eller använd piltangenterna för att byta vinkel`}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onDragStart={(e) => e.preventDefault()}
        style={{ touchAction: "pan-y" }}
        className={cx(
          "relative aspect-square w-full select-none overflow-hidden rounded-sm bg-white outline-none focus-visible:ring-2 focus-visible:ring-ice",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
      >
        {images.map((img, i) => (
          <Image
            key={img.url + i}
            src={img.url}
            alt={i === index ? img.altText ?? name : ""}
            aria-hidden={i !== index}
            fill
            sizes="(min-width: 1024px) 50vw, 100vw"
            priority={i === 0}
            loading={i === 0 ? undefined : "eager"}
            draggable={false}
            className={cx(
              "pointer-events-none object-cover transition-opacity duration-300 ease-out",
              i === index ? "opacity-100" : "opacity-0",
            )}
          />
        ))}
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <span className="rounded-full border border-white/10 bg-ink/70 px-4 py-1.5 font-display text-[0.65rem] uppercase tracking-[0.3em] text-ice-50/85 backdrop-blur">
            Dra för att vrida · {index + 1}/{count}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          {images.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Visa vinkel ${i + 1}`}
              aria-current={i === index}
              onClick={() => {
                setAutoPlay(false);
                show(i);
              }}
              className={cx(
                "h-1.5 w-6 rounded-full transition",
                i === index ? "bg-ice" : "bg-white/10 hover:bg-white/30",
              )}
            />
          ))}
        </div>
        {count > 1 && (
          <button
            type="button"
            onClick={() => setAutoPlay((v) => !v)}
            className="text-xs uppercase tracking-[0.25em] text-ice-50/60 hover:text-ice"
          >
            {autoPlay ? "Pausa visning" : "Spela visning"}
          </button>
        )}
      </div>
    </div>
  );
}
