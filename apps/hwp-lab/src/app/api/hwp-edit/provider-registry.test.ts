import { describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@auto-hwp/ai-protocol";
import { createProviderRegistry } from "./provider-registry";

const input = {
  instruction: "edit",
  anchors: [],
  docContext: "",
  attachments: [],
  webSearch: false,
  history: [],
} as const;

function registryFixture() {
  const openRouterComplete = vi.fn(async (_request: { readonly key: string; readonly model: string; readonly messages: readonly unknown[]; readonly webSearch: boolean; readonly signal: AbortSignal }) => ({ content: '[{"intent":"SetParagraphText","section":0,"block":1,"text":"openrouter"}]', citations: [] }));
  const copilotInfer = vi.fn(async (_request: { readonly sessionId: string; readonly modelId: string; readonly prompt: string; readonly signal: AbortSignal }) => [{ intent: "SetParagraphText" as const, section: 0, block: 1, text: "copilot" }]);
  const codexExecute = vi.fn(async (_request: { readonly sessionId: string; readonly modelId: string; readonly prompt: string; readonly signal: AbortSignal }) => [{ intent: "SetParagraphText" as const, section: 0, block: 1, text: "codex" }]);
  const registry = createProviderRegistry({
    openRouter: {
      keyFor: () => "session-key",
      requireModel: async (_sessionId, _key, modelId) => ({ id: modelId, inputModalities: ["text"] }),
      complete: openRouterComplete,
    },
    copilot: {
      connected: () => true,
      catalog: async () => [{ provider: "copilot" as const, id: "copilot-model", label: "Copilot", contextWindow: 1, capabilities: { vision: false as const, webSearch: false as const } }],
      infer: copilotInfer,
    },
    codex: {
      connected: async () => true,
      catalog: async () => [{ provider: "codex" as const, id: "codex-model", label: "Codex", contextWindow: 1, capabilities: { vision: false as const, webSearch: false as const } }],
      execute: codexExecute,
    },
  });
  return { registry, openRouterComplete, copilotInfer, codexExecute };
}

describe("selected editor provider registry", () => {
  it.each([
    ["openrouter", "openrouter-model", "openrouter"],
    ["copilot", "copilot-model", "copilot"],
    ["codex", "codex-model", "codex"],
  ] as const)("runs the explicit %s model without a legacy fallback", async (provider, modelId, expected) => {
    const fixture = registryFixture();

    const result = await fixture.registry.complete("opaque-session", { version: 1, provider, modelId }, input, new AbortController().signal);

    expect(result.provider).toBe(expected);
    expect(result.intents).toEqual([{ intent: "SetParagraphText", section: 0, block: 1, text: expected }]);
    expect(fixture.openRouterComplete.mock.calls.length + fixture.copilotInfer.mock.calls.length + fixture.codexExecute.mock.calls.length).toBe(1);
  });

  it("rejects unsupported Copilot capabilities before inference", async () => {
    const fixture = registryFixture();

    await expect(
      fixture.registry.complete("opaque-session", { version: 1, provider: "copilot", modelId: "copilot-model" }, { ...input, webSearch: true }, new AbortController().signal),
    ).rejects.toMatchObject({ code: "unsupported_capability" });

    expect(fixture.copilotInfer).not.toHaveBeenCalled();
  });

  it.each(["copilot", "codex"] as const)("rejects %s image input before provider invocation", async (provider) => {
    const fixture = registryFixture();

    await expect(
      fixture.registry.complete(
        "opaque-session",
        { version: 1, provider, modelId: `${provider}-model` },
        { ...input, attachments: [{ id: "image", kind: "image", name: "image.png", mime: "image/png", dataUrl: "data:image/png;base64,AA==" }] },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: "unsupported_capability" });

    expect(fixture.copilotInfer).not.toHaveBeenCalled();
    expect(fixture.codexExecute).not.toHaveBeenCalled();
  });

  it("returns a disconnected selected provider error without trying another provider", async () => {
    const fixture = registryFixture();
    const disconnected = createProviderRegistry({
      openRouter: { keyFor: () => undefined, requireModel: async (_sessionId, _key, modelId) => ({ id: modelId, inputModalities: ["text"] }), complete: fixture.openRouterComplete },
      copilot: { connected: () => true, catalog: async () => [], infer: fixture.copilotInfer },
      codex: { connected: async () => true, catalog: async () => [], execute: fixture.codexExecute },
    });

    await expect(disconnected.complete("opaque-session", { version: 1, provider: "openrouter", modelId: "openrouter-model" }, input, new AbortController().signal)).rejects.toMatchObject({ code: "provider_disconnected" });

    expect(fixture.openRouterComplete).not.toHaveBeenCalled();
    expect(fixture.copilotInfer).not.toHaveBeenCalled();
    expect(fixture.codexExecute).not.toHaveBeenCalled();
  });

  it("rejects a stale explicit model instead of routing elsewhere", async () => {
    const fixture = registryFixture();

    await expect(
      fixture.registry.complete("opaque-session", { version: 1, provider: "codex", modelId: "withdrawn" }, input, new AbortController().signal),
    ).rejects.toMatchObject({ code: "model_unavailable" });

    expect(fixture.openRouterComplete).not.toHaveBeenCalled();
    expect(fixture.copilotInfer).not.toHaveBeenCalled();
    expect(fixture.codexExecute).not.toHaveBeenCalled();
  });

  it("carries an explicit OpenRouter model through the ky-backed stream to terminal intents", async () => {
    let messageRoles: string[] = [];
    const agentStream = vi.fn(async (request: { readonly body: Readonly<Record<string, unknown>> }) => {
      const messages = request.body["messages"];
      messageRoles = Array.isArray(messages)
        ? messages.flatMap((message) => typeof message === "object" && message !== null && "role" in message && typeof message.role === "string" ? [message.role] : [])
        : [];
      return new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"[{\\"intent\\":\\"SetParagraphText\\",\\"section\\":0,\\"block\\":1,\\"text\\":\\"streamed\\"}]"}}]}\n\n'));
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"finish_reason":"stop"}]}\n\n'));
        controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
        controller.close();
      },
      });
    });
    const registry = createProviderRegistry({
      openRouter: {
        keyFor: () => "session-key",
        requireModel: async (_sessionId, _key, modelId) => ({ id: modelId, inputModalities: ["text"] }),
        complete: async () => ({ content: "[]", citations: [] }),
        agentStream,
      },
      copilot: { connected: () => true, catalog: async () => [], infer: async () => [] },
      codex: { connected: async () => true, catalog: async () => [], execute: async () => [] },
    });
    const controller = new AbortController();
    const captured: AgentEvent[] = [];

    await registry.stream("opaque-session", { version: 1, provider: "openrouter", modelId: "openrouter-model" }, { ...input, history: [{ role: "user", text: "prior" }] }, (event) => captured.push(event), controller.signal);

    expect(agentStream).toHaveBeenCalledWith(expect.objectContaining({ key: "session-key", signal: controller.signal, body: expect.objectContaining({ model: "openrouter-model" }) }));
    expect(messageRoles).toEqual(["system", "user", "user"]);
    expect(captured.at(-1)).toEqual({ type: "intents", intents: [{ intent: "SetParagraphText", section: 0, block: 1, text: "streamed" }] });
  });

  it.each([
    ["openrouter", "openrouter-model"],
    ["copilot", "copilot-model"],
    ["codex", "codex-model"],
  ] as const)("passes prior conversation context to explicit %s adapters in JSON and NDJSON modes", async (provider, modelId) => {
    const fixture = registryFixture();
    const withHistory = { ...input, history: [{ role: "user" as const, text: "history-turn-id-1" }] };
    const selection = { version: 1, provider, modelId } as const;
    const events: AgentEvent[] = [];

    await fixture.registry.complete("opaque-session", selection, withHistory, new AbortController().signal);

    if (provider === "openrouter") {
      const messages = fixture.openRouterComplete.mock.calls[0]?.[0].messages;
      expect(messages).toEqual(expect.arrayContaining([expect.objectContaining({ role: "user", content: "history-turn-id-1" })]));
      return;
    }
    await fixture.registry.stream("opaque-session", selection, withHistory, (event) => events.push(event), new AbortController().signal);
    const prompts = provider === "copilot"
      ? fixture.copilotInfer.mock.calls.map(([request]) => request.prompt)
      : fixture.codexExecute.mock.calls.map(([request]) => request.prompt);
    expect(prompts).toHaveLength(2);
    expect(prompts).toEqual(expect.arrayContaining([expect.stringContaining("history-turn-id-1")]));
    expect(events.at(-1)).toEqual(expect.objectContaining({ type: "intents" }));
  });
});
