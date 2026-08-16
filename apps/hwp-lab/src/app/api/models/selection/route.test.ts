import { afterEach, describe, expect, it } from "vitest";
import { POST as edit } from "../../hwp-edit/route";
import { ModelRuntimeError } from "../../../../lib/models/runtime/errors";
import { getGlobalSessionStore } from "../../../../lib/models/runtime/session";
import type { ProviderRegistry } from "../../hwp-edit/provider-registry";
import { POST } from "./route";

const stale = { version: 1, provider: "copilot", modelId: "withdrawn" } as const;

function selectionRequest(cookie: string): Request {
  return new Request("http://localhost/api/models/selection", {
    method: "POST",
    headers: { "content-type": "application/json", host: "localhost", origin: "http://localhost", cookie },
    body: JSON.stringify(stale),
  });
}

function editRequest(cookie: string): Request {
  return new Request("http://localhost/api/hwp-edit", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ instruction: "edit", anchors: [], docContext: "" }),
  });
}

describe("selection synchronization stale model lifecycle", () => {
  afterEach(() => {
    globalThis.autoHwpProviderRegistry = undefined;
  });

  it("clears a stale session selection during POST sync so the next editor call uses the legacy path", async () => {
    const session = getGlobalSessionStore().create(false);
    getGlobalSessionStore().setSelection(session.id, stale);
    let selectedCalls = 0;
    globalThis.autoHwpProviderRegistry = {
      validate: async () => {
        throw new ModelRuntimeError("model_unavailable");
      },
      complete: async () => {
        selectedCalls += 1;
        return { provider: "copilot", intents: [], citations: [] };
      },
      stream: async () => undefined,
    } as ProviderRegistry;

    const sync = await POST(selectionRequest(session.cookie));
    expect(sync.status).toBe(409);
    expect(await sync.json()).toEqual({ error: { code: "model_unavailable", message: "model_unavailable" } });
    expect(getGlobalSessionStore().getSelection(session.id)).toBeUndefined();

    const response = await edit(editRequest(session.cookie));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: "mock", provider: "mock" });
    expect(selectedCalls).toBe(0);
  });
});
