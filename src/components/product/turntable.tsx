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

  const step = (dir: 1 | -1) => {
    setAutoPlay(false);
    show(indexRef.current + dir);
  };

  if (!count) return null;

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={containerRef}
        role="group"
        aria-roledescription="bildvisare"
        aria-label={`${name}: dra i sidled, använd pilarna eller piltangenterna för att byta vinkel`}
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
        {count > 1 &&
          ([-1, 1] as const).map((dir) => (
            <button
              key={dir}
              type="button"
              aria-label={dir < 0 ? "Föregående vinkel" : "Nästa vinkel"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => step(dir)}
              className={cx(
                "group absolute top-1/2 z-10 flex h-14 w-14 -translate-y-1/2 items-center justify-center",
                dir < 0 ? "left-1 sm:left-2" : "right-1 sm:right-2",
              )}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-ink/30 text-white shadow-[0_4px_18px_rgba(0,0,0,0.18)] backdrop-blur-md transition duration-200 group-hover:bg-ink/55 group-active:scale-90 group-focus-visible:ring-2 group-focus-visible:ring-ice">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d={dir < 0 ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"}
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
            </button>
          ))}
        <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
          <span className="rounded-full border border-white/10 bg-ink/70 px-4 py-1.5 font-display text-[0.65rem] uppercase tracking-[0.3em] text-ice-50/85 backdrop-blur">
            {index + 1}/{count}
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="-ml-1.5 flex items-center">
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
              className="group px-1.5 py-3"
            >
              <span
                className={cx(
                  "block h-1.5 w-7 rounded-full transition",
                  i === index ? "bg-ice" : "bg-white/15 group-hover:bg-white/35",
                )}
              />
            </button>
          ))}
        </div>
        {count > 1 && (
          <button
            type="button"
            onClick={() => setAutoPlay((v) => !v)}
            className="whitespace-nowrap text-xs uppercase tracking-[0.25em] text-ice-50/60 hover:text-ice"
          >
            {autoPlay ? "Pausa visning" : "Spela visning"}
          </button>
        )}
      </div>
    </div>
  );
}
