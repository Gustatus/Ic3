"use client";

/**
 * The forms under "Mitt konto". Each one calls a server action and shows the
 * answer under its button.
 */
import { useFormState, useFormStatus } from "react-dom";

import type { ActionState } from "@/server/admin/action-types";

type Action = (prev: ActionState, fd: FormData) => Promise<ActionState>;

const IDLE: ActionState = { ok: false };

const inputCls =
  "mt-2 w-full rounded-lg border border-white/10 bg-white/5 px-4 py-3 text-base text-ice-50 transition-colors placeholder:text-ice-50/30 focus:border-ice focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice";
const labelCls = "block text-xs uppercase tracking-[0.2em] text-ice-50/60";

function Submit({
  children,
  pending: pendingLabel,
  className = "btn btn-primary",
}: {
  children: React.ReactNode;
  pending: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={`${className} disabled:cursor-not-allowed disabled:opacity-50`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

function Message({ state }: { state: ActionState }) {
  return (
    <div aria-live="polite" className="min-h-[1.5rem]">
      {state.error ? (
        <p role="alert" className="text-sm leading-relaxed text-ember">
          {state.error}
        </p>
      ) : state.message ? (
        <p role="status" className="text-sm leading-relaxed text-ice">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

export function LoginForm({ action }: { action: Action }) {
  const [state, formAction] = useFormState(action, IDLE);
  return (
    <form action={formAction} className="mt-8 grid gap-4" aria-label="Logga in">
      <div>
        <label htmlFor="konto-email" className={labelCls}>
          E-post
        </label>
        <input
          id="konto-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          placeholder="din@mail.se"
          className={inputCls}
        />
        <p className="mt-2 text-sm text-ice-50/50">
          Samma adress som du handlade eller gick med i klubben med.
        </p>
      </div>
      <Message state={state} />
      <Submit pending="Skickar…" className="btn btn-primary w-full">
        Mejla mig en inloggningslänk
      </Submit>
    </form>
  );
}

export function ProfileForm({
  action,
  firstName,
  lastName,
  phone,
}: {
  action: Action;
  firstName: string;
  lastName: string;
  phone: string;
}) {
  const [state, formAction] = useFormState(action, IDLE);
  return (
    <form action={formAction} className="grid gap-4" aria-label="Dina uppgifter">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="konto-first" className={labelCls}>
            Förnamn
          </label>
          <input
            id="konto-first"
            name="firstName"
            defaultValue={firstName}
            autoComplete="given-name"
            maxLength={80}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="konto-last" className={labelCls}>
            Efternamn
          </label>
          <input
            id="konto-last"
            name="lastName"
            defaultValue={lastName}
            autoComplete="family-name"
            maxLength={80}
            className={inputCls}
          />
        </div>
      </div>
      <div>
        <label htmlFor="konto-phone" className={labelCls}>
          Mobilnummer
        </label>
        <input
          id="konto-phone"
          name="phone"
          type="tel"
          defaultValue={phone}
          autoComplete="tel"
          inputMode="tel"
          placeholder="070-123 45 67"
          className={inputCls}
        />
      </div>
      <Message state={state} />
      <div>
        <Submit pending="Sparar…">Spara</Submit>
      </div>
    </form>
  );
}

export function ClubForm({ action, member }: { action: Action; member: boolean }) {
  const [state, formAction] = useFormState(action, IDLE);
  return (
    <form action={formAction} className="grid gap-3" aria-label="IC3 Klubb">
      <input type="hidden" name="member" value={member ? "false" : "true"} />
      <Message state={state} />
      <div>
        <Submit
          pending="Sparar…"
          className={
            member
              ? "rounded-lg border border-white/15 px-5 py-3 font-display text-sm uppercase tracking-[0.2em] text-ice-50/80 transition-colors hover:border-ember hover:text-ember focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
              : "btn btn-primary"
          }
        >
          {member ? "Lämna klubben" : "Gå med i IC3 Klubb"}
        </Submit>
      </div>
    </form>
  );
}
