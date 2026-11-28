/**
 * Svaret varje admin-åtgärd ger tillbaka till formuläret som anropade den.
 * Ligger i en egen fil eftersom en "use server"-fil bara får exportera
 * asynkrona funktioner.
 */
export type ActionState = {
  ok: boolean;
  /** Visas grönt under knappen. */
  message?: string;
  /** Visas rött under knappen. */
  error?: string;
  /** Extra svar till klienten, t.ex. id på ett nyskapat utskick. */
  data?: unknown;
};

export const IDLE: ActionState = { ok: false };
