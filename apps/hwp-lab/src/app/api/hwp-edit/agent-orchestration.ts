import { AGENT_TOOL_WEB_SEARCH, agentToolSchemas, type AgentEvent, type Citation } from "@auto-hwp/ai-protocol";
import { z } from "zod";
import { parseExactIntents } from "./exact-intent";
import { OPENROUTER_MODEL, OPENROUTER_URL, parseOpenRouterCompletion } from "./legacy-providers";
import type { ProviderMessage } from "./prompt-construction";
import { ProviderError, providerErrorForStatus } from "./provider-errors";

const MAX_ITERATIONS = 5;
const MAX_SEARCHES = 3;
const toolCallDeltaSchema = z
  .object({
    index: z.number().int().min(0).optional(),
    id: z.string().optional(),
    function: z.object({ name: z.string().optional(), arguments: z.string().optional() }).optional(),
  })
  .passthrough();
const streamChunkSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            delta: z
              .object({
                content: z.string().optional(),
                reasoning: z.string().optional(),
                tool_calls: z.array(toolCallDeltaSchema).optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();
const toolArgumentsSchema = z.record(z.string(), z.unknown());

type AccumulatedToolCall = { id: string; name: string; arguments: string };
type StreamTurn = {
  readonly content: string;
  readonly toolCalls: readonly AccumulatedToolCall[];
  readonly rawToolCalls: readonly unknown[];
};
type AgentStreamRequest = (request: { readonly key: string; readonly body: Readonly<Record<string, unknown>>; readonly signal: AbortSignal }) => Promise<ReadableStream<Uint8Array>>;
type CompletionRequest = (request: { readonly key: string; readonly model: string; readonly messages: readonly unknown[]; readonly webSearch: boolean; readonly signal: AbortSignal }) => Promise<{ readonly content: string; readonly citations: readonly Citation[] }>;

const headers = (apiKey: string): Record<string, string> => ({
  Authorization: `Bearer ${apiKey}`,
  "Content-Type": "application/json",
  "HTTP-Referer": "https://github.com/kwakseongjae/auto-hwp",
  "X-Title": "auto-hwp",
});

async function streamOpenRouterTurn(
  apiKey: string,
  body: Readonly<Record<string, unknown>>,
  onDelta: (text: string) => void,
  signal: AbortSignal,
  agentStream?: AgentStreamRequest,
): Promise<StreamTurn> {
  const stream = agentStream === undefined
    ? await fetch(OPENROUTER_URL, { method: "POST", headers: headers(apiKey), body: JSON.stringify({ ...body, stream: true }), signal }).then(async (response) => {
        if (!response.ok) throw providerErrorForStatus(response.status);
        if (response.body === null) throw new ProviderError("provider_unavailable");
        return response.body;
      })
    : await agentStream({ key: apiKey, body, signal });
  const reader = stream.getReader();
  const cancelReader = (): void => {
    void reader.cancel();
  };
  if (signal.aborted) cancelReader();
  else signal.addEventListener("abort", cancelReader, { once: true });
  const decoder = new TextDecoder();
  const accumulated = new Map<number, AccumulatedToolCall>();
  let buffer = "";
  let content = "";
  const consumeLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let candidate: unknown;
    try {
      candidate = JSON.parse(data);
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
    const parsed = streamChunkSchema.safeParse(candidate);
    if (!parsed.success) return;
    const delta = parsed.data.choices?.[0]?.delta;
    if (!delta) return;
    if (delta.content) {
      content += delta.content;
      onDelta(delta.content);
    }
    if (delta.reasoning) onDelta(delta.reasoning);
    for (const toolCall of delta.tool_calls ?? []) {
      const toolIndex = toolCall.index ?? 0;
      const current = accumulated.get(toolIndex) ?? { id: "", name: "", arguments: "" };
      if (toolCall.id) current.id = toolCall.id;
      if (toolCall.function?.name) current.name = toolCall.function.name;
      if (toolCall.function?.arguments) current.arguments += toolCall.function.arguments;
      accumulated.set(toolIndex, current);
    }
  };

  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        consumeLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
  } finally {
    signal.removeEventListener("abort", cancelReader);
  }
  if (buffer) consumeLine(buffer);
  const toolCalls = [...accumulated.values()].filter((toolCall) => toolCall.name.length > 0);
  return {
    content,
    toolCalls,
    rawToolCalls: toolCalls.map((toolCall) => ({
      id: toolCall.id,
      type: "function",
      function: { name: toolCall.name, arguments: toolCall.arguments },
    })),
  };
}

async function executeWebSearch(apiKey: string, model: string, query: string, signal: AbortSignal, complete?: CompletionRequest): Promise<{ readonly content: string; readonly citations: readonly Citation[] }> {
  if (complete !== undefined) {
    return complete({
      key: apiKey,
      model,
      webSearch: true,
      signal,
      messages: [
        { role: "system", content: "You are a web-search assistant. Search the web and answer the query with a concise, factual plain-text summary. Cite sources." },
        { role: "user", content: query },
      ],
    });
  }
  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: headers(apiKey),
    signal,
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      plugins: [{ id: "web" }],
      messages: [
        { role: "system", content: "You are a web-search assistant. Search the web and answer the query with a concise, factual plain-text summary. Cite sources." },
        { role: "user", content: query },
      ],
    }),
  });
  if (!response.ok) return { content: `(web_search 실패: ${response.status})`, citations: [] };
  return parseOpenRouterCompletion(response);
}

function parseToolArguments(raw: string): Readonly<Record<string, unknown>> {
  if (!raw) return {};
  try {
    const parsed = toolArgumentsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function runOpenRouterAgent(
  apiKey: string,
  messages: ProviderMessage[],
  emit: (event: AgentEvent) => void,
  signal: AbortSignal,
  model = OPENROUTER_MODEL,
  agentStream?: AgentStreamRequest,
  complete?: CompletionRequest,
): Promise<void> {
  const tools = agentToolSchemas();
  let searchCount = 0;
  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    emit({ type: "status", phase: iteration === 0 ? "thinking" : "composing" });
    const forceFinal = iteration === MAX_ITERATIONS - 1 || searchCount >= MAX_SEARCHES;
    const turn = await streamOpenRouterTurn(
      apiKey,
      { model, max_tokens: 4096, messages, tools, tool_choice: forceFinal ? "none" : "auto" },
      (delta) => emit({ type: "thinking_delta", text: delta }),
      signal,
      agentStream,
    );
    if (turn.toolCalls.length === 0) {
      const intents = parseExactIntents(turn.content, (reason) => console.warn(`[hwp-edit] ${reason}`));
      if (intents.length > 0 || forceFinal) {
        emit({ type: "intents", intents });
        return;
      }
      messages.push({ role: "assistant", content: turn.content });
      messages.push({ role: "user", content: "이제 적용할 편집을 JSON 배열(Intent[])로만 출력하세요. 다른 텍스트·마크다운 없이. 변경할 게 없으면 정확히 []." });
      continue;
    }

    messages.push({ role: "assistant", content: turn.content, tool_calls: turn.rawToolCalls });
    for (const toolCall of turn.toolCalls) {
      const args = parseToolArguments(toolCall.arguments);
      if (toolCall.name === AGENT_TOOL_WEB_SEARCH) {
        searchCount++;
        const query = typeof args.query === "string" ? args.query : "";
        emit({ type: "status", phase: "searching" });
        emit({ type: "tool_call", tool: "web_search", args: { query } });
        const result = await executeWebSearch(apiKey, model, query, signal, complete);
        emit({ type: "tool_result", tool: "web_search", citations: [...result.citations] });
        messages.push({ role: "tool", tool_call_id: toolCall.id, name: "web_search", content: result.content });
      } else {
        messages.push({ role: "tool", tool_call_id: toolCall.id, name: toolCall.name, content: "" });
      }
    }
  }
  emit({ type: "intents", intents: [] });
}
