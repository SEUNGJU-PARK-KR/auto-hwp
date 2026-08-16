import { type AgentEvent, type Citation, type Intent } from "@auto-hwp/ai-protocol";
import { ModelRuntimeError } from "../../../lib/models/runtime/errors";
import type { Selection } from "../../../lib/models/runtime/schemas";
import { parseExactIntents } from "./exact-intent";
import { runOpenRouterAgent } from "./agent-orchestration";
import { buildAgentMessages, buildCompletionMessages } from "./prompt-construction";
import type { ParsedEditRequest } from "./request-validation";

type OpenRouterCatalogModel = { readonly id: string; readonly inputModalities: readonly string[] };
type OpenRouterCompletion = { readonly content: string; readonly citations: readonly Citation[] };
type OpenRouterDependencies = {
  readonly keyFor: (sessionId: string) => string | undefined;
  readonly requireModel: (sessionId: string, key: string, modelId: string, options?: { readonly signal?: AbortSignal }) => Promise<OpenRouterCatalogModel>;
  readonly complete: (request: { readonly key: string; readonly model: string; readonly messages: readonly unknown[]; readonly webSearch: boolean; readonly signal: AbortSignal }) => Promise<OpenRouterCompletion>;
  readonly agentStream?: (request: { readonly key: string; readonly body: Readonly<Record<string, unknown>>; readonly signal: AbortSignal }) => Promise<ReadableStream<Uint8Array>>;
};
type CopilotModel = { readonly id: string; readonly capabilities?: { readonly vision: boolean; readonly webSearch: boolean } };
type CopilotDependencies = {
  readonly connected: (sessionId: string) => boolean;
  readonly catalog: (sessionId: string) => Promise<readonly CopilotModel[]>;
  readonly infer: (input: { readonly sessionId: string; readonly modelId: string; readonly prompt: string; readonly signal: AbortSignal }) => Promise<readonly Intent[]>;
};
type CodexDependencies = {
  readonly connected: (sessionId: string, signal: AbortSignal) => Promise<boolean>;
  readonly catalog: (sessionId: string, signal: AbortSignal) => Promise<readonly CopilotModel[]>;
  readonly execute: (input: { readonly sessionId: string; readonly modelId: string; readonly prompt: string; readonly signal: AbortSignal }) => Promise<readonly Intent[]>;
};

export type SelectedCompletion = { readonly provider: Selection["provider"]; readonly intents: readonly Intent[]; readonly citations: readonly Citation[] };
export type ProviderRegistry = {
  validate(sessionId: string, selection: Selection, signal: AbortSignal): Promise<void>;
  complete(sessionId: string, selection: Selection, input: ParsedEditRequest, signal: AbortSignal): Promise<SelectedCompletion>;
  stream(sessionId: string, selection: Selection, input: ParsedEditRequest, emit: (event: AgentEvent) => void, signal: AbortSignal): Promise<void>;
};

declare global {
  var autoHwpProviderRegistry: ProviderRegistry | undefined;
}

function prompt(input: ParsedEditRequest): string {
  return buildCompletionMessages(input.instruction, input.anchors, input.docContext, input.attachments, input.history)
    .map((message) => `${message.role}: ${typeof message.content === "string" ? message.content : JSON.stringify(message.content)}`)
    .join("\n\n");
}

function hasImage(input: ParsedEditRequest): boolean {
  return input.attachments.some((attachment) => attachment.kind === "image" && typeof attachment.dataUrl === "string" && attachment.dataUrl.length > 0);
}

function assertCapability(input: ParsedEditRequest, capabilities: { readonly vision: boolean; readonly webSearch: boolean }): void {
  if ((hasImage(input) && !capabilities.vision) || (input.webSearch && !capabilities.webSearch)) throw new ModelRuntimeError("unsupported_capability");
}

function requireModel(models: readonly CopilotModel[], modelId: string): CopilotModel {
  const model = models.find((candidate) => candidate.id === modelId);
  if (model === undefined) throw new ModelRuntimeError("model_unavailable");
  return model;
}

export function createProviderRegistry(dependencies: { readonly openRouter: OpenRouterDependencies; readonly copilot: CopilotDependencies; readonly codex: CodexDependencies }): ProviderRegistry {
  async function validate(sessionId: string, selection: Selection, signal: AbortSignal): Promise<void> {
    switch (selection.provider) {
      case "openrouter": {
        const key = dependencies.openRouter.keyFor(sessionId);
        if (key === undefined) throw new ModelRuntimeError("provider_disconnected");
        await dependencies.openRouter.requireModel(sessionId, key, selection.modelId, { signal });
        return;
      }
      case "copilot":
        if (!dependencies.copilot.connected(sessionId)) throw new ModelRuntimeError("provider_disconnected");
        requireModel(await dependencies.copilot.catalog(sessionId), selection.modelId);
        return;
      case "codex":
        if (!(await dependencies.codex.connected(sessionId, signal))) throw new ModelRuntimeError("provider_disconnected");
        requireModel(await dependencies.codex.catalog(sessionId, signal), selection.modelId);
        return;
    }
  }

  return {
    validate,
    async complete(sessionId, selection, input, signal) {
      switch (selection.provider) {
        case "openrouter": {
          const key = dependencies.openRouter.keyFor(sessionId);
          if (key === undefined) throw new ModelRuntimeError("provider_disconnected");
          const model = await dependencies.openRouter.requireModel(sessionId, key, selection.modelId, { signal });
          assertCapability(input, { vision: model.inputModalities.includes("image"), webSearch: true });
          const result = await dependencies.openRouter.complete({
            key,
            model: model.id,
            messages: buildCompletionMessages(input.instruction, input.anchors, input.docContext, input.attachments, input.history),
            webSearch: input.webSearch,
            signal,
          });
          return { provider: "openrouter", intents: parseExactIntents(result.content), citations: result.citations };
        }
        case "copilot": {
          if (!dependencies.copilot.connected(sessionId)) throw new ModelRuntimeError("provider_disconnected");
          const model = requireModel(await dependencies.copilot.catalog(sessionId), selection.modelId);
          assertCapability(input, model.capabilities ?? { vision: false, webSearch: false });
          return { provider: "copilot", intents: await dependencies.copilot.infer({ sessionId, modelId: model.id, prompt: prompt(input), signal }), citations: [] };
        }
        case "codex": {
          if (!(await dependencies.codex.connected(sessionId, signal))) throw new ModelRuntimeError("provider_disconnected");
          const model = requireModel(await dependencies.codex.catalog(sessionId, signal), selection.modelId);
          assertCapability(input, model.capabilities ?? { vision: false, webSearch: false });
          return { provider: "codex", intents: await dependencies.codex.execute({ sessionId, modelId: model.id, prompt: prompt(input), signal }), citations: [] };
        }
      }
    },
    async stream(sessionId, selection, input, emit, signal) {
      switch (selection.provider) {
        case "openrouter": {
          const key = dependencies.openRouter.keyFor(sessionId);
          if (key === undefined) throw new ModelRuntimeError("provider_disconnected");
          const model = await dependencies.openRouter.requireModel(sessionId, key, selection.modelId, { signal });
          assertCapability(input, { vision: model.inputModalities.includes("image"), webSearch: true });
          await runOpenRouterAgent(key, buildAgentMessages(input.instruction, input.anchors, input.docContext, input.attachments, input.history), emit, signal, model.id, dependencies.openRouter.agentStream, dependencies.openRouter.complete);
          return;
        }
        case "copilot":
        case "codex": {
          emit({ type: "status", phase: "thinking" });
          const result = await this.complete(sessionId, selection, input, signal);
          emit({ type: "status", phase: "composing" });
          emit({ type: "intents", intents: [...result.intents] });
          return;
        }
      }
    },
  };
}
