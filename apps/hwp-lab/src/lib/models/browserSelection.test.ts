import { describe, expect, it } from "vitest";
import { readBrowserSelection, syncBrowserSelection, writeBrowserSelection } from "./browserSelection";

function storageFixture(initial?: string) {
  let value = initial;
  return {
    getItem: () => value ?? null,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    removeItem: () => {
      value = undefined;
    },
    value: () => value,
  };
}

describe("browser model selection synchronization", () => {
  it("stores only strict versioned IDs", () => {
    const storage = storageFixture();

    writeBrowserSelection(storage, { version: 1, provider: "codex", modelId: "gpt-test" });

    expect(readBrowserSelection(storage)).toEqual({ version: 1, provider: "codex", modelId: "gpt-test" });
    expect(storage.value()).not.toContain("token");
  });

  it("clears an invalid or stale selection before an editor request can use it", async () => {
    const storage = storageFixture(JSON.stringify({ version: 1, provider: "copilot", modelId: "withdrawn" }));
    const fetcher = async () => new Response(JSON.stringify({ error: { code: "model_unavailable", message: "model_unavailable" } }), { status: 409 });

    await expect(syncBrowserSelection(storage, fetcher)).resolves.toBeNull();

    expect(storage.value()).toBeUndefined();
  });
});
