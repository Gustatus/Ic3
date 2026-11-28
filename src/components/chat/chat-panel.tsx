"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { cx } from "@/lib/format";

import { linkify } from "./linkify";

type Role = "user" | "assistant";
type Message = {
  id: string;
  role: Role;
  content: string;
  /** Assistant message still being written. */
  pending?: boolean;
  /** The request failed — shown with a "try again" button, never sent back. */
  failed?: boolean;
};

const STORAGE_KEY = "ic3.chat.v1";
const MAX_LENGTH = 1200;
const GENERIC_ERROR = "Chatten svarar inte just nu. Försök igen om en stund.";
/** The server sends this to say "discard what has been shown so far". */
const RESET = "\f";

const QUICK_QUESTIONS = [
  { label: "Frakt & leverans", question: "Hur fungerar frakt och leverans?" },
  { label: "Retur & ångerrätt", question: "Hur gör jag om jag vill returnera?" },
  { label: "Storlek", question: "Vilken storlek är kepsen?" },
  { label: "IC3 Klubb", question: "Vad är IC3 Klubb?" },
];

const focusRing =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice";

let counter = 0;
const newId = () => `${Date.now().toString(36)}-${(counter += 1)}`;

function loadStored(): Message[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is { role: Role; content: string } =>
          !!m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.length > 0,
      )
      .slice(-30)
      .map((m) => ({ id: newId(), role: m.role, content: m.content }));
  } catch {
    return [];
  }
}

type Props = {
  open: boolean;
  onClose: () => void;
  contactEmail: string;
};

export function ChatPanel({ open, onClose, contactEmail }: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [restored, setRestored] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  // Follow new text only while the visitor is at the bottom — never yank the
  // view away from something they scrolled up to read.
  const stickRef = useRef(true);

  useEffect(() => {
    setMessages(loadStored());
    setRestored(true);
  }, []);

  // Keep the conversation for this tab only. Unfinished and failed messages
  // are not worth restoring.
  useEffect(() => {
    if (!restored) return;
    try {
      const keep = messages
        .filter((m) => !m.pending && !m.failed)
        .slice(-30)
        .map(({ role, content }) => ({ role, content }));
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(keep));
    } catch {
      // Storage full or blocked — the chat still works for this page view.
    }
  }, [messages, restored]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = useCallback(
    async (raw: string, base?: Message[]) => {
      const text = raw.trim().slice(0, MAX_LENGTH);
      if (!text || sending) return;
      const history = [
        ...(base ?? messages).filter((m) => !m.pending && !m.failed),
        { id: newId(), role: "user" as const, content: text },
      ];
      const replyId = newId();
      setMessages([...history, { id: replyId, role: "assistant", content: "", pending: true }]);
      setInput("");
      setSending(true);
      stickRef.current = true;

      const controller = new AbortController();
      abortRef.current = controller;
      const setReply = (patch: Partial<Message>) =>
        setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, ...patch } : m)));

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: history.map(({ role, content }) => ({ role, content })),
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const json = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(json?.error ?? GENERIC_ERROR);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let answer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          answer += decoder.decode(value, { stream: true });
          const cut = answer.lastIndexOf(RESET);
          if (cut >= 0) answer = answer.slice(cut + 1);
          setReply({ content: answer });
        }
        answer += decoder.decode();
        if (!answer.trim()) throw new Error(GENERIC_ERROR);
        setReply({ content: answer.trim(), pending: false });
      } catch (err) {
        if (controller.signal.aborted) {
          // Cleared or closed mid-answer: drop the half-written reply.
          setMessages((prev) => prev.filter((m) => m.id !== replyId));
        } else {
          setReply({
            content: err instanceof Error && err.message ? err.message : GENERIC_ERROR,
            pending: false,
            failed: true,
          });
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setSending(false);
      }
    },
    [messages, sending],
  );

  /** Ask the last question again, without the failed attempt in the history. */
  const retry = useCallback(() => {
    const failedAt = messages.findIndex((m) => m.failed);
    if (failedAt < 1) return;
    const question = messages[failedAt - 1];
    if (question.role !== "user") return;
    void send(question.content, messages.slice(0, failedAt - 1));
  }, [messages, send]);

  const clear = useCallback(() => {
    abortRef.current?.abort();
    setMessages([]);
    setInput("");
    inputRef.current?.focus();
  }, []);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    void send(input);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter makes a new line. Not while an IME is composing.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input);
    }
  }

  const empty = messages.length === 0;
  const rows = Math.min(Math.max(input.split("\n").length, 1), 4);

  return (
    <>
      {/* Phones: dim the page behind the sheet; a tap outside closes it. */}
      <div
        hidden={!open}
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-[65] bg-ink/60 sm:hidden"
      />
      <div
        id="ic3-chat-panel"
        role="dialog"
        aria-label="Chatt med IC3-assistenten"
        hidden={!open}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
        className={cx(
          "fixed inset-x-0 bottom-0 z-[70] flex h-[85dvh] flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-ink shadow-2xl shadow-black/60",
          "sm:inset-x-auto sm:right-6 sm:h-[min(38rem,calc(100dvh-8rem))] sm:w-[380px] sm:rounded-2xl",
          "sm:bottom-[calc(5.5rem_+_env(safe-area-inset-bottom)_+_var(--ic3-bottom-inset,0px))]",
          // `hidden` must win over the flex display above.
          !open && "!hidden",
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <p className="font-display text-lg uppercase leading-none tracking-[0.16em] text-ice-50">
              IC3-assistenten
            </p>
            <p className="mt-1 text-[0.7rem] leading-none text-ice-50/55">
              AI — kan ha fel
            </p>
          </div>
          <div className="flex items-center gap-1">
            {!empty ? (
              <button
                type="button"
                onClick={clear}
                className={cx(
                  "min-h-[44px] rounded-full px-3 text-[0.7rem] uppercase tracking-[0.2em] text-ice-50/55 transition-colors hover:text-ice",
                  focusRing,
                )}
              >
                Rensa
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Stäng chatten"
              className={cx(
                "flex h-11 w-11 items-center justify-center rounded-full text-ice-50/70 transition-colors hover:text-ice",
                focusRing,
              )}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M6 6l12 12" />
                <path d="M18 6L6 18" />
              </svg>
            </button>
          </div>
        </header>

        <div
          ref={scrollRef}
          role="log"
          aria-live="polite"
          aria-busy={sending}
          aria-label="Meddelanden"
          onScroll={(e) => {
            const el = e.currentTarget;
            stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="flex-1 overflow-y-auto overscroll-contain px-4 py-4"
        >
          {empty ? (
            <div>
              <p className="text-sm leading-relaxed text-ice-50/80">
                Hej. Fråga om frakt, retur, storlek eller klubben — jag svarar
                direkt.
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {QUICK_QUESTIONS.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    disabled={sending}
                    onClick={() => void send(q.question)}
                    className={cx(
                      "min-h-[44px] rounded-full border border-white/15 bg-white/5 px-4 text-sm text-ice-50 transition-colors hover:border-ice hover:text-ice disabled:opacity-50",
                      focusRing,
                    )}
                  >
                    {q.label}
                  </button>
                ))}
                {/* Order status needs the order itself — not something to ask an AI. */}
                <Link
                  href="/spara-order"
                  onClick={onClose}
                  className={cx(
                    "inline-flex min-h-[44px] items-center rounded-full border border-ice/40 bg-ice/10 px-4 text-sm text-ice transition-colors hover:bg-ice/20",
                    focusRing,
                  )}
                >
                  Spåra min order →
                </Link>
              </div>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {messages.map((m) => (
                <li
                  key={m.id}
                  className={cx("flex", m.role === "user" ? "justify-end" : "justify-start")}
                >
                  <div
                    className={cx(
                      "max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                      m.role === "user"
                        ? "rounded-br-md bg-ice text-ink"
                        : m.failed
                          ? "rounded-bl-md border border-ember/40 bg-ember/10 text-ice-50/90"
                          : "rounded-bl-md bg-white/[0.07] text-ice-50/90",
                    )}
                  >
                    <span className="sr-only">
                      {m.role === "user" ? "Du: " : "IC3-assistenten: "}
                    </span>
                    {m.pending && !m.content ? (
                      <span className="inline-flex items-center gap-1 py-1" aria-hidden="true">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="h-1.5 w-1.5 animate-pulse rounded-full bg-ice-50/60 motion-reduce:animate-none"
                            style={{ animationDelay: `${i * 160}ms` }}
                          />
                        ))}
                      </span>
                    ) : m.role === "assistant" && !m.failed ? (
                      linkify(m.content, contactEmail)
                    ) : (
                      m.content
                    )}
                    {m.pending && !m.content ? <span className="sr-only">Skriver…</span> : null}
                    {m.failed ? (
                      <button
                        type="button"
                        onClick={retry}
                        disabled={sending}
                        className={cx(
                          "mt-2 flex min-h-[44px] items-center text-[0.7rem] uppercase tracking-[0.2em] text-ember hover:text-ice disabled:opacity-50",
                          focusRing,
                        )}
                      >
                        Försök igen
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <form onSubmit={onSubmit} className="border-t border-white/10 px-4 pb-3 pt-3">
          <label htmlFor="ic3-chat-input" className="sr-only">
            Din fråga
          </label>
          <div className="flex items-end gap-2">
            <textarea
              id="ic3-chat-input"
              ref={inputRef}
              rows={rows}
              value={input}
              maxLength={MAX_LENGTH}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Skriv din fråga…"
              enterKeyHint="send"
              aria-describedby="ic3-chat-note"
              // 16 px text: iOS zooms the page on anything smaller.
              className={cx(
                "min-h-[44px] flex-1 resize-none rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-base leading-snug text-ice-50 placeholder:text-ice-50/35 focus:border-ice",
                focusRing,
              )}
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Skicka"
              className={cx(
                "flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-ice text-ink transition-colors hover:bg-ice-200 disabled:cursor-not-allowed disabled:opacity-40",
                focusRing,
              )}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12h14" />
                <path d="M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 text-[0.7rem] leading-snug text-ice-50/45">
            <p id="ic3-chat-note">Skriv inga personuppgifter här.</p>
            <Link
              href="/kontakt"
              onClick={onClose}
              className={cx(
                "flex min-h-[44px] flex-none items-center text-ice-50/65 underline decoration-white/20 underline-offset-2 hover:text-ice",
                focusRing,
              )}
            >
              Prata med en människa
            </Link>
          </div>
        </form>
      </div>
    </>
  );
}
