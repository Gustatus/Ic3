"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState } from "react";

import { cx } from "@/lib/format";

/**
 * The chat button in the corner of the storefront.
 *
 * Only this small button is part of the page. The chat itself (panel,
 * streaming, storage) is a separate chunk that is fetched when the visitor
 * first reaches for the button — so the chat costs nothing for the many who
 * never open it.
 */
const ChatPanel = dynamic(() => import("./chat-panel").then((m) => m.ChatPanel), {
  ssr: false,
});

export function ChatWidget({ contactEmail }: { contactEmail: string }) {
  const [open, setOpen] = useState(false);
  // Once requested, the panel stays mounted so the conversation survives closing.
  const [wanted, setWanted] = useState(false);
  const launcherRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    // Hand focus back to where the visitor was.
    launcherRef.current?.focus();
  }, []);

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        aria-label={open ? "Stäng chatten" : "Öppna chatten med IC3-assistenten"}
        aria-expanded={open}
        aria-controls="ic3-chat-panel"
        onPointerEnter={() => setWanted(true)}
        onFocus={() => setWanted(true)}
        onClick={() => {
          setWanted(true);
          setOpen((v) => !v);
        }}
        // Sits above a fixed buy bar when the product page shows one (the page
        // sets --ic3-bottom-inset), and clear of the phone's home indicator.
        style={{
          bottom: "calc(1rem + env(safe-area-inset-bottom) + var(--ic3-bottom-inset, 0px))",
        }}
        className={cx(
          "fixed right-4 z-[45] flex h-14 w-14 items-center justify-center rounded-full bg-ice text-ink shadow-ice transition-colors hover:bg-ice-200 sm:right-6",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ice",
          // On phones the open chat covers the corner and has its own close button.
          open && "max-sm:hidden",
        )}
      >
        {open ? (
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12" />
            <path d="M18 6L6 18" />
          </svg>
        ) : (
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20.5l1.7-5A8.5 8.5 0 1 1 21 11.5z" />
          </svg>
        )}
      </button>
      {wanted ? <ChatPanel open={open} onClose={close} contactEmail={contactEmail} /> : null}
    </>
  );
}
