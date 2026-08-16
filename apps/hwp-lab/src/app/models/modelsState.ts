import type { ProviderId, ProviderStatus, PublicModel, Selection } from "@/lib/models/runtime/schemas";

export type GuidedStep = "ready" | "copilot" | "openrouter" | "complete";

export type ProviderControlState = {
  readonly status: ProviderStatus;
  readonly models: readonly ModelCatalogItem[];
};

export type ModelCatalogItem = PublicModel & {
  readonly inputModalities?: readonly string[];
  readonly pricing?: Readonly<Record<string, string>>;
  readonly zdr?: true;
};

export type ModelsState = {
  readonly guidedStep: GuidedStep;
  readonly selection: Selection | null;
  readonly copilot: ProviderControlState;
  readonly openrouter: ProviderControlState;
  readonly codex: ProviderControlState;
};

function disconnected(provider: ProviderId): ProviderControlState {
  return { status: { provider, credential: { state: "disconnected" }, availability: { state: "unknown" } }, models: [] };
}

export function createModelsState(selection: Selection | null = null): ModelsState {
  return {
    guidedStep: "ready",
    selection,
    copilot: disconnected("copilot"),
    openrouter: disconnected("openrouter"),
    codex: disconnected("codex"),
  };
}

export function stepAfterCopilot(state: ModelsState, status: Omit<ProviderStatus, "provider">): ModelsState {
  return {
    ...state,
    guidedStep: "openrouter",
    copilot: { ...state.copilot, status: { provider: "copilot", ...status } },
  };
}

export function completeGuidedApproval(state: ModelsState): ModelsState {
  return { ...state, guidedStep: "complete" };
}

function withProvider(state: ModelsState, provider: ProviderId, control: ProviderControlState): ModelsState {
  switch (provider) {
    case "copilot":
      return { ...state, copilot: control };
    case "openrouter":
      return { ...state, openrouter: control };
    case "codex":
      return { ...state, codex: control };
  }
}

export function updateProviderStatus(state: ModelsState, provider: ProviderId, status: ProviderStatus): ModelsState {
  return withProvider(state, provider, { ...state[provider], status });
}

export function clearProvider(state: ModelsState, provider: ProviderId): ModelsState {
  const next = withProvider(state, provider, disconnected(provider));
  return next.selection?.provider === provider ? { ...next, selection: null } : next;
}

export function reconcileCatalog(state: ModelsState, provider: ProviderId, models: readonly ModelCatalogItem[]): ModelsState {
  const next = withProvider(state, provider, { ...state[provider], models });
  const selection = next.selection;
  if (selection === null || selection.provider !== provider || models.some((model) => model.id === selection.modelId)) return next;
  return { ...next, selection: null };
}
