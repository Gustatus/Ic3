/**
 * Chat assistant configuration.
 *
 * The assistant is off until ANTHROPIC_API_KEY is set — the layout then does
 * not even render the widget. CHAT_ENABLED=false switches it off without
 * removing the key.
 */
import "server-only";

/** The owner can pick another model with CHAT_MODEL (e.g. claude-haiku-5-5). */
export const DEFAULT_CHAT_MODEL = "claude-opus-5-5";

export function isChatConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim()) && process.env.CHAT_ENABLED !== "false";
}

export function chatModel(): string {
  return process.env.CHAT_MODEL?.trim() || DEFAULT_CHAT_MODEL;
}

export type ChatEffort = "low" | "medium" | "high";

/**
 * A support chat is short question → short answer. "low" is the level
 * Anthropic's guidance recommends for chat; it keeps replies fast and cheap.
 */
export function chatEffort(): ChatEffort {
  const v = process.env.CHAT_EFFORT;
  return v === "medium" || v === "high" ? v : "low";
}

/**
 * Models that accept the server-side refusal fallback (if the model declines
 * a request for policy reasons, the API re-runs it on a fallback model inside
 * the same call). The Haiku line has no server-side fallback.
 */
export function supportsFallbacks(model: string): boolean {
  return /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/.test(model);
}

/** `output_config.effort` is rejected by a few older models. */
export function supportsEffort(model: string): boolean {
  return !/(haiku-4-5|sonnet-4-5|claude-3)/.test(model);
}
