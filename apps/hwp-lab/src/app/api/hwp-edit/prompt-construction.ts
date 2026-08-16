import {
  buildAgentSystemPrompt,
  buildSystemPrompt,
  buildUserMessage,
  buildUserMessageParts,
  type Anchor,
  type Attachment,
  type ChatTurn,
} from "@auto-hwp/ai-protocol";

export type ProviderMessage = {
  readonly role: string;
  readonly content: unknown;
  readonly tool_calls?: unknown;
  readonly tool_call_id?: string;
  readonly name?: string;
};

function userContent(
  instruction: string,
  anchors: readonly Anchor[],
  docContext: string,
  attachments: readonly Attachment[],
): ReturnType<typeof buildUserMessage> | ReturnType<typeof buildUserMessageParts> {
  const input = { instruction, anchors: [...anchors], docContext, attachments: [...attachments] };
  const hasImage = attachments.some((attachment) => attachment.kind === "image" && typeof attachment.dataUrl === "string" && attachment.dataUrl.length > 0);
  return hasImage ? buildUserMessageParts(input) : buildUserMessage(input);
}

export function buildCompletionMessages(
  instruction: string,
  anchors: readonly Anchor[],
  docContext: string,
  attachments: readonly Attachment[],
  history: readonly ChatTurn[] = [],
): readonly ProviderMessage[] {
  return [
    { role: "system", content: buildSystemPrompt() },
    ...history.map((turn) => ({ role: turn.role, content: turn.text })),
    { role: "user", content: userContent(instruction, anchors, docContext, attachments) },
  ];
}

export function buildAgentMessages(
  instruction: string,
  anchors: readonly Anchor[],
  docContext: string,
  attachments: readonly Attachment[],
  history: readonly ChatTurn[],
): ProviderMessage[] {
  return [
    { role: "system", content: buildAgentSystemPrompt() },
    ...history.map((turn) => ({ role: turn.role, content: turn.text })),
    { role: "user", content: userContent(instruction, anchors, docContext, attachments) },
  ];
}
