import { describe, expect, it } from "vitest";
import { ModelRuntimeError } from "../../../../lib/models/runtime/errors";
import { createSelectionHandlers } from "./handlers";

const selection = { version: 1, provider: "copilot", modelId: "copilot-model" } as const;

describe("model selection session API", () => {
  it("persists only a validated versioned provider/model selection", async () => {
    let stored: typeof selection | undefined;
    const handlers = createSelectionHandlers({
      validate: async () => undefined,
      get: () => stored,
      set: (_session, value) => {
        stored = value as typeof selection;
        return true;
      },
      clear: () => {
        stored = undefined;
        return true;
      },
      clearMatching: () => false,
    });

    await expect(handlers.write("opaque-session", selection, new AbortController().signal)).resolves.toEqual({ selection });
    expect(stored).toEqual(selection);
  });

  it("clears a stale persisted selection before browser synchronization", async () => {
    let stored: typeof selection | undefined = selection;
    const handlers = createSelectionHandlers({
      validate: async () => {
        throw new ModelRuntimeError("model_unavailable");
      },
      get: () => stored,
      set: () => true,
      clear: () => {
        stored = undefined;
        return true;
      },
      clearMatching: (_session, expected) => {
        if (stored?.provider !== expected.provider || stored.modelId !== expected.modelId) return false;
        stored = undefined;
        return true;
      },
    });

    await expect(handlers.read("opaque-session", new AbortController().signal)).resolves.toEqual({ selection: null });
    expect(stored).toBeUndefined();
  });

  it("clears only the matching stale selection when browser synchronization validation fails", async () => {
    let stored: typeof selection | { readonly version: 1; readonly provider: "codex"; readonly modelId: "newer-model" } | undefined = selection;
    const handlers = createSelectionHandlers({
      validate: async () => {
        throw new ModelRuntimeError("model_unavailable");
      },
      get: () => stored,
      set: () => true,
      clear: () => {
        stored = undefined;
        return true;
      },
      clearMatching: (_session, expected) => {
        if (stored?.provider !== expected.provider || stored.modelId !== expected.modelId) return false;
        stored = undefined;
        return true;
      },
    });

    await expect(handlers.write("opaque-session", selection, new AbortController().signal)).rejects.toMatchObject({ code: "model_unavailable" });
    expect(stored).toBeUndefined();

    stored = { version: 1, provider: "codex", modelId: "newer-model" };
    await expect(handlers.write("opaque-session", selection, new AbortController().signal)).rejects.toMatchObject({ code: "model_unavailable" });
    expect(stored).toEqual({ version: 1, provider: "codex", modelId: "newer-model" });
  });

  it("keeps disconnected selections fail-closed", async () => {
    let stored: typeof selection | undefined = selection;
    const handlers = createSelectionHandlers({
      validate: async () => {
        throw new ModelRuntimeError("provider_disconnected");
      },
      get: () => stored,
      set: () => true,
      clear: () => {
        stored = undefined;
        return true;
      },
      clearMatching: () => {
        stored = undefined;
        return true;
      },
    });

    await expect(handlers.write("opaque-session", selection, new AbortController().signal)).rejects.toMatchObject({ code: "provider_disconnected" });
    expect(stored).toEqual(selection);
  });
});
