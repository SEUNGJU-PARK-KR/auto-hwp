import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, Intent } from "@auto-hwp/ai-protocol";

const legacySeams = vi.hoisted(() => ({
  openRouter: vi.fn(),
  anthropic: vi.fn(),
  mock: vi.fn(),
}));

vi.mock("./legacy-providers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./legacy-providers")>();
  return { ...actual, openRouterIntents: legacySeams.openRouter, anthropicIntents: legacySeams.anthropic };
});

vi.mock("./mock-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./mock-provider")>();
  return { ...actual, mockIntents: legacySeams.mock };
});

import { getGlobalSessionStore } from "../../../lib/models/runtime/session";
import { ModelRuntimeError } from "../../../lib/models/runtime/errors";
import type { ProviderRegistry } from "./provider-registry";
import { createProviderRegistry } from "./provider-registry";
import { POST } from "./route";

type UnsupportedCopilotInput =
  | { readonly webSearch: true }
  | {
      readonly attachments: readonly [{ readonly id: "image"; readonly kind: "image"; readonly name: "image.png"; readonly mime: "image/png"; readonly dataUrl: "data:image/png;base64,AA==" }];
    };

function request(cookie: string, stream: boolean, history: readonly unknown[] = [], options: UnsupportedCopilotInput | undefined = undefined): Request {
  return new Request(`http://localhost/api/hwp-edit${stream ? "?stream=1" : ""}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ instruction: "edit", anchors: [], docContext: "", history, ...options }),
  });
}

async function events(response: Response): Promise<readonly AgentEvent[]> {
  return response
    .text()
    .then((text) => text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as AgentEvent));
}

describe("hwp-edit explicit session selection", () => {
  const previousOpenRouter = process.env.OPENROUTER_API_KEY;

  afterEach(() => {
    globalThis.autoHwpProviderRegistry = undefined;
    legacySeams.openRouter.mockClear();
    legacySeams.anthropic.mockClear();
    legacySeams.mock.mockClear();
    if (previousOpenRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousOpenRouter;
  });

  it.each(["openrouter", "copilot", "codex"] as const)("uses selected %s for JSON and NDJSON instead of an environment fallback", async (provider) => {
    process.env.OPENROUTER_API_KEY = "must-not-be-used";
    const session = getGlobalSessionStore().create(false);
    getGlobalSessionStore().setSelection(session.id, { version: 1, provider, modelId: `${provider}-model` });
    const intent: Intent = { intent: "SetParagraphText", section: 0, block: 1, text: provider };
    const complete = vi.fn(async () => ({ provider, intents: [intent], citations: [] }));
    const stream = vi.fn(async (_sessionId: string, _selection: unknown, _input: unknown, emit: (event: AgentEvent) => void) => {
      emit({ type: "status", phase: "thinking" });
      emit({ type: "intents", intents: [intent] });
    });
    globalThis.autoHwpProviderRegistry = { validate: async () => undefined, complete, stream } as ProviderRegistry;

    const json = await POST(request(session.cookie, false));
    const ndjson = await POST(request(session.cookie, true));

    expect(await json.json()).toMatchObject({ provider, intents: [intent] });
    expect(await events(ndjson)).toEqual([{ type: "status", phase: "thinking" }, { type: "intents", intents: [intent] }]);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(legacySeams.openRouter).not.toHaveBeenCalled();
    expect(legacySeams.anthropic).not.toHaveBeenCalled();
    expect(legacySeams.mock).not.toHaveBeenCalled();
  });

  it("returns a selected provider's stable error without calling legacy OpenRouter, Anthropic, or mock seams", async () => {
    process.env.OPENROUTER_API_KEY = "must-not-be-used";
    const session = getGlobalSessionStore().create(false);
    getGlobalSessionStore().setSelection(session.id, { version: 1, provider: "copilot", modelId: "withdrawn" });
    globalThis.autoHwpProviderRegistry = {
      validate: async () => undefined,
      complete: async () => {
        throw new ModelRuntimeError("provider_disconnected");
      },
      stream: async () => {
        throw new ModelRuntimeError("provider_disconnected");
      },
    } as ProviderRegistry;

    const response = await POST(request(session.cookie, false));

    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "provider_disconnected" });
    expect(legacySeams.openRouter).not.toHaveBeenCalled();
    expect(legacySeams.anthropic).not.toHaveBeenCalled();
    expect(legacySeams.mock).not.toHaveBeenCalled();
  });

  it.each([
    ["web search", { webSearch: true }],
    ["image attachment", { attachments: [{ id: "image", kind: "image", name: "image.png", mime: "image/png", dataUrl: "data:image/png;base64,AA==" }] }],
  ] as const)("rejects selected Copilot %s input before provider inference", async (_name, options) => {
    const session = getGlobalSessionStore().create(false);
    getGlobalSessionStore().setSelection(session.id, { version: 1, provider: "copilot", modelId: "copilot-model" });
    const infer = vi.fn(async () => []);
    globalThis.autoHwpProviderRegistry = createProviderRegistry({
      openRouter: {
        keyFor: () => "unused",
        requireModel: async (_sessionId, _key, modelId) => ({ id: modelId, inputModalities: ["text"] }),
        complete: async () => ({ content: "[]", citations: [] }),
      },
      copilot: {
        connected: () => true,
        catalog: async () => [{ id: "copilot-model", capabilities: { vision: false, webSearch: false } }],
        infer,
      },
      codex: {
        connected: async () => true,
        catalog: async () => [],
        execute: async () => [],
      },
    });

    const response = await POST(request(session.cookie, false, [], options));

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: "unsupported_capability" });
    expect(infer).not.toHaveBeenCalled();
    expect(legacySeams.openRouter).not.toHaveBeenCalled();
    expect(legacySeams.anthropic).not.toHaveBeenCalled();
    expect(legacySeams.mock).not.toHaveBeenCalled();
  });

  it("propagates stream cancellation to the selected provider", async () => {
    const session = getGlobalSessionStore().create(false);
    getGlobalSessionStore().setSelection(session.id, { version: 1, provider: "codex", modelId: "codex-model" });
    let resolveAbort: (() => void) | undefined;
    const aborted = new Promise<void>((resolve) => {
      resolveAbort = resolve;
    });
    globalThis.autoHwpProviderRegistry = {
      validate: async () => undefined,
      complete: async () => ({ provider: "codex", intents: [], citations: [] }),
      stream: async (_sessionId, _selection, _input, _emit, signal) => {
        signal.addEventListener("abort", () => resolveAbort?.(), { once: true });
        await aborted;
      },
    };

    const response = await POST(request(session.cookie, true));
    await response.body?.getReader().cancel();

    await expect(aborted).resolves.toBeUndefined();
  });

  it("bounds wire history before sending it to the selected provider", async () => {
    const session = getGlobalSessionStore().create(false);
    getGlobalSessionStore().setSelection(session.id, { version: 1, provider: "copilot", modelId: "copilot-model" });
    const received: unknown[] = [];
    globalThis.autoHwpProviderRegistry = {
      validate: async () => undefined,
      complete: async (_sessionId, _selection, input) => {
        received.push(input.history);
        return { provider: "copilot", intents: [], citations: [] };
      },
      stream: async (_sessionId, _selection, input, emit) => {
        received.push(input.history);
        emit({ type: "intents", intents: [] });
      },
    };
    const history = Array.from({ length: 8 }, (_, index) => ({ role: "user", text: `turn-${index}` }));

    await POST(request(session.cookie, false, history));
    await POST(request(session.cookie, true, history));

    expect(received).toEqual([
      history.slice(-6),
      history.slice(-6),
    ]);
  });
});
