"use client";

/**
 * Formulär som anropar en admin-åtgärd (server action) och visar svaret
 * direkt under knappen — grönt när det gick, rött med orsaken när det inte
 * gick. Alla knappar i admin som ändrar något går genom den här filen.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useFormState, useFormStatus } from "react-dom";

import type { ActionState } from "@/server/admin/action-types";

import { btnDanger, btnGhost, btnPrimary, cls } from "./ui";

const IDLE: ActionState = { ok: false };

export type AdminAction = (prev: ActionState, formData: FormData) => Promise<ActionState>;

export function SubmitButton({
  children,
  pendingLabel = "Arbetar…",
  variant = "primary",
  className,
  name,
  value,
  disabled,
}: {
  children: ReactNode;
  pendingLabel?: string;
  variant?: "primary" | "ghost" | "danger";
  className?: string;
  name?: string;
  value?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  const base = variant === "primary" ? btnPrimary : variant === "danger" ? btnDanger : btnGhost;
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending || disabled}
      className={cls(base, className)}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

export function ActionMessage({ state }: { state: ActionState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-sm leading-relaxed text-ember">
        {state.error}
      </p>
    );
  }
  if (state.message) {
    return (
      <p role="status" className="text-sm leading-relaxed text-ice">
        {state.message}
      </p>
    );
  }
  return null;
}

export function ActionForm({
  action,
  children,
  className,
  hidden,
  confirm,
  resetOnSuccess,
  onDone,
  messageClassName,
}: {
  action: AdminAction;
  children: ReactNode;
  className?: string;
  /** Dolda fält, t.ex. { orderId }. */
  hidden?: Record<string, string>;
  /** Fråga som måste besvaras med OK innan något skickas. */
  confirm?: string;
  resetOnSuccess?: boolean;
  onDone?: (state: ActionState) => void;
  messageClassName?: string;
}) {
  const [state, formAction] = useFormState(action, IDLE);
  const ref = useRef<HTMLFormElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (state === IDLE) return;
    if (state.ok && resetOnSuccess) ref.current?.reset();
    done.current?.(state);
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={ref}
      action={formAction}
      className={className}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {hidden
        ? Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))
        : null}
      {children}
      {state.error || state.message ? (
        <div className={cls("mt-2", messageClassName)}>
          <ActionMessage state={state} />
        </div>
      ) : null}
    </form>
  );
}

/** En enda knapp som gör en sak — "Markera skickad", "Försök igen". */
export function ActionButton({
  action,
  hidden,
  children,
  pendingLabel,
  variant = "ghost",
  confirm,
  className,
}: {
  action: AdminAction;
  hidden?: Record<string, string>;
  children: ReactNode;
  pendingLabel?: string;
  variant?: "primary" | "ghost" | "danger";
  confirm?: string;
  className?: string;
}) {
  return (
    <ActionForm action={action} hidden={hidden} confirm={confirm} className={className}>
      <SubmitButton variant={variant} pendingLabel={pendingLabel}>
        {children}
      </SubmitButton>
    </ActionForm>
  );
}
