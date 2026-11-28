import Anthropic, {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  PermissionDeniedError,
  RateLimitError,
} from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { z } from "zod";

import { clientKey, rateLimit } from "@/lib/rate-limit";
import { siteConfig } from "@/lib/site";
import {
  chatEffort,
  chatModel,
  isChatConfigured,
  supportsEffort,
  supportsFallbacks,
} from "@/server/chat/config";
import { getChatSystemPrompt } from "@/server/chat/knowledge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The storefront's chat assistant.
 *
 * One streaming model call per question — no tools, no access to orders or
 * customers. Everything the assistant may say about the shop is in the system
 * prompt (src/server/chat/knowledge.ts). Nothing is stored: the conversation
 * lives in the visitor's browser tab and is sent along with each question.
 *
 * The response is plain text, streamed as it is written. One control
 * character is used: a form feed (\f) means "discard what you have shown so
 * far" — sent if the answer has to be replaced (a fallback model takes over
 * mid-answer, or the answer is cut off by an error).
 */

const MAX_MESSAGES = 16;
const MAX_CHARS_PER_MESSAGE = 1200;
const MAX_TOTAL_CHARS = 8000;
/** Room for the model's thinking plus a short answer — never the limiting factor. */
const MAX_TOKENS = 4000;
const RESET = "\f";

const bodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(20_000),
      }),
    )
    .min(1)
    .max(200),
});

type ChatMessage = { role: "user" | "assistant"; content: string };

/** Control characters out (keeps newlines and tabs) — \f is ours. */
function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
}

/**
 * Trims the conversation to what is sent to the model: the latest messages,
 * starting with a user turn, within the size limits. Returns null when the
 * request is not a question we can answer.
 */
function prepare(input: ChatMessage[]): { messages: ChatMessage[] } | { error: string } {
  const cleaned = input
    .map((m) => ({ role: m.role, content: clean(m.content) }))
    .filter((m) => m.content.length > 0);
  const last = cleaned[cleaned.length - 1];
  if (!last || last.role !== "user") {
    return { error: "Skriv en fråga så svarar vi." };
  }
  if (last.content.length > MAX_CHARS_PER_MESSAGE) {
    return { error: `Meddelandet är för långt (max ${MAX_CHARS_PER_MESSAGE} tecken).` };
  }
  let kept = cleaned
    .slice(-MAX_MESSAGES)
    .map((m) => ({ ...m, content: m.content.slice(0, MAX_CHARS_PER_MESSAGE) }));
  // Oldest turns go first when the conversation is too long.
  while (kept.length > 1 && kept.reduce((n, m) => n + m.content.length, 0) > MAX_TOTAL_CHARS) {
    kept = kept.slice(1);
  }
  // The API requires the conversation to open with a user turn.
  while (kept.length && kept[0].role !== "user") kept = kept.slice(1);
  if (!kept.length) return { error: "Skriv en fråga så svarar vi." };
  return { messages: kept };
}

const contact = siteConfig.email;
const FALLBACK_TEXT = `Chatten svarar inte just nu. Skriv till ${contact} så hjälper vi dig.`;
const BUSY_TEXT = `Det är många som skriver just nu. Försök igen om en liten stund, eller skriv till ${contact}.`;
const REFUSAL_TEXT = `Det kan jag inte hjälpa till med här. Gäller det IC3 eller en order når du oss på ${contact}.`;

function error(message: string, status: number, headers: Record<string, string> = {}) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store", ...headers } },
  );
}

export async function POST(req: Request) {
  if (!isChatConfigured()) {
    return error(`Chatten är inte igång just nu. Skriv till ${contact} så hjälper vi dig.`, 503);
  }
  // Two windows: a burst limit and an hourly ceiling per visitor.
  for (const [scope, limit, windowMs] of [
    ["chat-min", 10, 60_000],
    ["chat-hour", 60, 3_600_000],
  ] as const) {
    const result = rateLimit(clientKey(req, scope), limit, windowMs);
    if (!result.allowed) {
      return error("Nu gick det lite fort. Vänta en stund och försök igen.", 429, {
        "Retry-After": String(result.retryAfter),
      });
    }
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return error("Ogiltig begäran.", 400);
  const prepared = prepare(parsed.data.messages);
  if ("error" in prepared) return error(prepared.error, 400);

  const model = chatModel();
  let system: string;
  try {
    system = await getChatSystemPrompt();
  } catch (err) {
    console.error("[chat] kunde inte bygga kunskapsunderlaget", err);
    return error(FALLBACK_TEXT, 503);
  }

  const client = new Anthropic();
  const upstream = client.beta.messages.stream(
    {
      model,
      max_tokens: MAX_TOKENS,
      // The whole system prompt is identical between requests, so it is
      // served from the prompt cache after the first one.
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: prepared.messages,
      ...(supportsEffort(model) ? { output_config: { effort: chatEffort() } } : {}),
      // If the model declines a harmless question for policy reasons, the
      // API retries it on its default fallback model inside the same call.
      ...(supportsFallbacks(model)
        ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
        : {}),
    },
    // Visitor closed the chat or left the page → stop generating (and paying).
    { signal: req.signal },
  );

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let sent = 0;
      const send = (text: string) => {
        if (!text) return;
        sent += text.length;
        controller.enqueue(encoder.encode(text));
      };
      /** Replace whatever has been shown with one complete sentence. */
      const replaceWith = (text: string) => {
        controller.enqueue(encoder.encode(`${sent > 0 ? RESET : ""}${text}`));
        sent = text.length;
      };

      try {
        for await (const event of upstream) {
          if (event.type === "content_block_start" && event.content_block.type === "fallback") {
            // Another model takes over from here: drop the unfinished answer.
            if (sent > 0) {
              controller.enqueue(encoder.encode(RESET));
              sent = 0;
            }
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            send(event.delta.text);
          }
        }
        const final = await upstream.finalMessage();
        if (final.stop_reason === "refusal") {
          // Partial output from a declined request is not an answer.
          replaceWith(REFUSAL_TEXT);
        } else if (sent === 0) {
          console.warn(`[chat] tomt svar (stop_reason=${final.stop_reason})`);
          replaceWith(FALLBACK_TEXT);
        } else if (final.stop_reason === "max_tokens") {
          console.warn("[chat] svaret klipptes av max_tokens");
        }
        const u = final.usage;
        console.info(
          `[chat] ${final.model} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} out=${u.output_tokens} stop=${final.stop_reason}`,
        );
      } catch (err) {
        if (err instanceof APIUserAbortError || req.signal.aborted) {
          // The visitor left. Nothing to say and nobody to say it to.
        } else if (err instanceof RateLimitError) {
          console.warn("[chat] Anthropic begränsar anropen (429)");
          replaceWith(BUSY_TEXT);
        } else if (err instanceof AuthenticationError || err instanceof PermissionDeniedError) {
          console.error("[chat] API-nyckeln avvisades — kontrollera ANTHROPIC_API_KEY", err.status);
          replaceWith(FALLBACK_TEXT);
        } else if (err instanceof APIConnectionError) {
          console.error("[chat] ingen kontakt med Anthropic", err.message);
          replaceWith(FALLBACK_TEXT);
        } else if (err instanceof APIError) {
          console.error(`[chat] Anthropic svarade ${err.status}`, err.message);
          replaceWith(FALLBACK_TEXT);
        } else {
          console.error("[chat] oväntat fel", err);
          replaceWith(FALLBACK_TEXT);
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by a disconnect.
        }
      }
    },
    cancel() {
      upstream.abort();
    },
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
