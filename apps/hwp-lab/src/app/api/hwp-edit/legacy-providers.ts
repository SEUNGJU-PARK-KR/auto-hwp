import { buildSystemPrompt, buildUserMessage, extractCitations, type Anchor, type Attachment, type Citation, type Intent } from "@auto-hwp/ai-protocol";
import { z } from "zod";
import { parseExactIntents } from "./exact-intent";
import { buildCompletionMessages } from "./prompt-construction";
import { providerErrorForStatus, ProviderError } from "./provider-errors";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
export const OPENROUTER_MODEL = process.env.AUTO_HWP_OPENROUTER_MODEL || "x-ai/grok-4.5";
const OPENROUTER_VISION_MODEL = process.env.AUTO_HWP_OPENROUTER_VISION_MODEL || OPENROUTER_MODEL;

const completionSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            message: z
              .object({ content: z.string().nullish(), annotations: z.unknown().optional() })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export type CompletionResult = {
  readonly intents: Intent[];
  readonly citations: Citation[];
};

export async function anthropicIntents(
  apiKey: string,
  instruction: string,
  anchors: readonly Anchor[],
  docContext: string,
  attachments: readonly Attachment[],
): Promise<Intent[]> {
  const AnthropicModule = await import("@anthropic-ai/sdk");
  const client = new AnthropicModule.default({ apiKey });
  const message = await client.messages.create({
    model: "claude-opus-4-8",
    max_tokens: 4096,
    thinking: { type: "adaptive" },
    system: buildSystemPrompt(),
    messages: [{ role: "user", content: buildUserMessage({ instruction, anchors: [...anchors], docContext, attachments: [...attachments] }) }],
  });
  const output = message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  return parseExactIntents(output, (reason) => console.warn(`[hwp-edit] ${reason}`));
}

export async function openRouterIntents(
  apiKey: string,
  instruction: string,
  anchors: readonly Anchor[],
  docContext: string,
  webSearch: boolean,
  attachments: readonly Attachment[],
): Promise<CompletionResult> {
  const hasImage = attachments.some((attachment) => attachment.kind === "image" && typeof attachment.dataUrl === "string" && attachment.dataUrl.length > 0);
  const body: Record<string, unknown> = {
    model: hasImage ? OPENROUTER_VISION_MODEL : OPENROUTER_MODEL,
    max_tokens: 4096,
    messages: buildCompletionMessages(instruction, anchors, docContext, attachments),
  };
  if (webSearch) body.plugins = [{ id: "web" }];
  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://github.com/kwakseongjae/auto-hwp",
      "X-Title": "auto-hwp",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw providerErrorForStatus(response.status);
  const parsed = completionSchema.safeParse(await response.json());
  if (!parsed.success) throw new ProviderError("provider_unavailable");
  const message = parsed.data.choices?.[0]?.message;
  return {
    intents: parseExactIntents(message?.content ?? "", (reason) => console.warn(`[hwp-edit] ${reason}`)),
    citations: extractCitations(message?.annotations),
  };
}

export async function parseOpenRouterCompletion(response: Response): Promise<{ readonly content: string; readonly citations: Citation[] }> {
  if (!response.ok) throw providerErrorForStatus(response.status);
  const parsed = completionSchema.safeParse(await response.json());
  if (!parsed.success) throw new ProviderError("provider_unavailable");
  const message = parsed.data.choices?.[0]?.message;
  return { content: message?.content ?? "", citations: extractCitations(message?.annotations) };
}
