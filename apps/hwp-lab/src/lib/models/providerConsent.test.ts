import { describe, expect, it, vi } from "vitest";
import {
  ensureProviderTransmissionConsent,
  providerConsentStorageKey,
  type ProviderConsentStorage,
} from "./providerConsent";

function storage(): ProviderConsentStorage & { readonly entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => void entries.set(key, value),
    removeItem: (key) => void entries.delete(key),
  };
}

describe("provider first-transmission consent", () => {
  it("does not invoke a selected provider before the disclosure is declined", async () => {
    const store = storage();
    const ask = vi.fn(async () => false);
    const transmit = vi.fn(async () => "sent");

    const allowed = await ensureProviderTransmissionConsent({ version: 1, provider: "copilot", modelId: "copilot-model" }, ask, store);
    if (allowed) await transmit();

    expect(allowed).toBe(false);
    expect(transmit).not.toHaveBeenCalled();
    expect(store.entries.size).toBe(0);
  });

  it("stores only the strict provider/version grant and re-prompts after a provider or version change", async () => {
    const store = storage();
    const ask = vi.fn(async () => true);

    await expect(ensureProviderTransmissionConsent({ version: 1, provider: "openrouter", modelId: "first" }, ask, store)).resolves.toBe(true);
    await expect(ensureProviderTransmissionConsent({ version: 1, provider: "openrouter", modelId: "second" }, ask, store)).resolves.toBe(true);
    await expect(ensureProviderTransmissionConsent({ version: 1, provider: "codex", modelId: "codex" }, ask, store)).resolves.toBe(true);
    await expect(ensureProviderTransmissionConsent({ version: 1, provider: "openrouter", modelId: "third" }, ask, store, 2)).resolves.toBe(true);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(JSON.parse(store.entries.get(providerConsentStorageKey("openrouter")) ?? "{}")).toEqual({ provider: "openrouter", version: 2 });
    expect(JSON.stringify([...store.entries.values()])).not.toContain("first");
    expect(JSON.stringify([...store.entries.values()])).not.toContain("second");
    expect(JSON.stringify([...store.entries.values()])).not.toContain("third");
  });
});
