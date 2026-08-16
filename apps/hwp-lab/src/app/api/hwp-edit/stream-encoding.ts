import { serializeAgentEvent, type AgentEvent } from "@auto-hwp/ai-protocol";
import { runOpenRouterAgent } from "./agent-orchestration";
import { anthropicIntents } from "./legacy-providers";
import { mockIntents } from "./mock-provider";
import { buildAgentMessages } from "./prompt-construction";
import { publicProviderError } from "./provider-errors";
import type { SelectedProvider } from "./provider-selection";
import type { ProviderRegistry } from "./provider-registry";
import type { Selection } from "../../../lib/models/runtime/schemas";
import type { ParsedEditRequest } from "./request-validation";

async function runProvider(
  provider: SelectedProvider,
  input: ParsedEditRequest,
  emit: (event: AgentEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  switch (provider.id) {
    case "mock":
      emit({ type: "status", phase: "thinking" });
      emit({ type: "thinking_delta", text: "요청을 이해하고 편집을 구성합니다 (데모 모드 — 실제 이해 없음)." });
      emit({ type: "status", phase: "composing" });
      emit({ type: "intents", intents: mockIntents(input.instruction, input.anchors, input.docContext) });
      return;
    case "anthropic": {
      emit({ type: "status", phase: "thinking" });
      const intents = await anthropicIntents(provider.apiKey, input.instruction, input.anchors, input.docContext, input.attachments);
      emit({ type: "intents", intents });
      return;
    }
    case "openrouter": {
      const messages = buildAgentMessages(input.instruction, input.anchors, input.docContext, input.attachments, input.history);
      await runOpenRouterAgent(provider.apiKey, messages, emit, signal);
      return;
    }
  }
}

export function encodeAgentStream(
  provider: SelectedProvider,
  input: ParsedEditRequest,
  requestSignal: AbortSignal,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const cancellation = new AbortController();
  const abortFromRequest = (): void => cancellation.abort();
  if (requestSignal.aborted) abortFromRequest();
  else requestSignal.addEventListener("abort", abortFromRequest, { once: true });
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: AgentEvent): void => controller.enqueue(encoder.encode(serializeAgentEvent(event)));
      try {
        await runProvider(provider, input, emit, cancellation.signal);
      } catch (error) {
        if (cancellation.signal.aborted) return;
        const code = publicProviderError(error);
        console.error("[hwp-edit] agent stream failed:", code);
        emit({ type: "error", message: code });
      } finally {
        requestSignal.removeEventListener("abort", abortFromRequest);
        if (!cancellation.signal.aborted) controller.close();
      }
    },
    cancel() {
      cancellation.abort();
    },
  });
}

export function encodeSelectedAgentStream(
  registry: ProviderRegistry,
  sessionId: string,
  selection: Selection,
  input: ParsedEditRequest,
  requestSignal: AbortSignal,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const cancellation = new AbortController();
  const abortFromRequest = (): void => cancellation.abort();
  if (requestSignal.aborted) abortFromRequest();
  else requestSignal.addEventListener("abort", abortFromRequest, { once: true });
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: AgentEvent): void => controller.enqueue(encoder.encode(serializeAgentEvent(event)));
      try {
        await registry.stream(sessionId, selection, input, emit, cancellation.signal);
      } catch (error) {
        if (!cancellation.signal.aborted) emit({ type: "error", message: publicProviderError(error) });
      } finally {
        requestSignal.removeEventListener("abort", abortFromRequest);
        if (!cancellation.signal.aborted) controller.close();
      }
    },
    cancel() {
      cancellation.abort();
    },
  });
}
