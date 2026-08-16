import { describe, expect, it } from "vitest";
import { completeGuidedApproval, createModelsState, reconcileCatalog, stepAfterCopilot } from "./modelsState";

const copilotModel = {
  provider: "copilot",
  id: "copilot-chat",
  label: "Copilot Chat",
  contextWindow: 128_000,
  capabilities: { vision: false, webSearch: false },
} as const;

describe("Models guided control state", () => {
  it("advances to the independent OpenRouter approval when Copilot policy is denied", () => {
    const initial = createModelsState();

    expect(stepAfterCopilot(initial, { credential: { state: "connected" }, availability: { state: "denied", reason: "policy" } })).toMatchObject({
      guidedStep: "openrouter",
      copilot: { status: { availability: { state: "denied", reason: "policy" } } },
    });
  });

  it("clears a stale selected model when its refreshed catalog no longer contains it", () => {
    const initial = createModelsState({ version: 1, provider: "copilot", modelId: "withdrawn" });

    expect(reconcileCatalog(initial, "copilot", [copilotModel])).toMatchObject({
      selection: null,
      copilot: { models: [copilotModel] },
    });
  });

  it("marks the independent approval guide complete after OpenRouter is ready", () => {
    expect(completeGuidedApproval(createModelsState())).toMatchObject({ guidedStep: "complete" });
  });
});
