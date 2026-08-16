import { validateRequest, type Anchor, type Attachment, type ChatTurn } from "@auto-hwp/ai-protocol";
import { z } from "zod";

const MEMORY_TURNS = 6;
const MEMORY_TURN_MAX_LENGTH = 800;
const chatTurnSchema = z
  .object({ role: z.enum(["user", "assistant"]), text: z.string().min(1) })
  .passthrough();
const requestOptionsSchema = z
  .object({ webSearch: z.boolean().optional(), history: z.array(z.unknown()).optional() })
  .passthrough();

export type ParsedEditRequest = {
  readonly instruction: string;
  readonly anchors: readonly Anchor[];
  readonly docContext: string;
  readonly attachments: readonly Attachment[];
  readonly webSearch: boolean;
  readonly history: readonly ChatTurn[];
};

export type RequestParseResult =
  | { readonly ok: true; readonly value: ParsedEditRequest }
  | { readonly ok: false; readonly error: string };

export function parseEditRequest(body: unknown): RequestParseResult {
  const checked = validateRequest(body);
  if (!checked.ok) return checked;
  const options = requestOptionsSchema.safeParse(body);
  const history: ChatTurn[] = [];
  if (options.success) {
    for (const candidate of options.data.history ?? []) {
      const parsed = chatTurnSchema.safeParse(candidate);
      if (parsed.success) history.push({ role: parsed.data.role, text: parsed.data.text.slice(0, MEMORY_TURN_MAX_LENGTH) });
    }
  }
  return {
    ok: true,
    value: {
      instruction: checked.value.instruction,
      anchors: checked.value.anchors,
      docContext: checked.value.docContext,
      attachments: checked.value.attachments ?? [],
      webSearch: options.success ? (options.data.webSearch ?? false) : false,
      history: history.slice(-MEMORY_TURNS),
    },
  };
}
