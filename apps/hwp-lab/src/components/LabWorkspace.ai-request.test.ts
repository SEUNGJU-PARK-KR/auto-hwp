import { describe, expect, it } from "vitest";
import { serializeAgentEvent, type AgentEvent, type Intent } from "@auto-hwp/ai-protocol";
import { requestLabWorkspaceEdit } from "../lib/workspace/aiRequest";
import { syncBrowserSelection, writeBrowserSelection } from "../lib/models/browserSelection";

const selection = { version: 1, provider: "copilot", modelId: "copilot-model" } as const;
const intent: Intent = { intent: "SetParagraphText", section: 0, block: 1, text: "selected" };

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

function ndjson(events: readonly AgentEvent[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(events.map((event) => serializeAgentEvent(event)).join("")));
      controller.close();
    },
  });
}

describe("LabWorkspace selected editor requests", () => {
  it("synchronizes strict browser selection before inline JSON and chat NDJSON requests parse terminal intents", async () => {
    const localStorage = storage();
    writeBrowserSelection(localStorage, selection);
    const calls: string[] = [];
    const fetcher = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url === "/api/models/selection") {
        calls.push("selection-sync");
        return Response.json({ selection });
      }
      calls.push(url.endsWith("?stream=1") ? "chat-ndjson" : "inline-json");
      if (url.endsWith("?stream=1")) {
        return new Response(ndjson([{ type: "status", phase: "thinking" }, { type: "intents", intents: [intent] }]));
      }
      return Response.json({ intents: [intent], citations: [] });
    };
    const selectionReady = syncBrowserSelection(localStorage, fetcher);

    const inline = await requestLabWorkspaceEdit({
      selectionReady,
      fetcher,
      base: "",
      requestBody: { instruction: "edit", anchors: [], docContext: "" },
    });
    const events: unknown[] = [];
    const chat = await requestLabWorkspaceEdit({
      selectionReady,
      fetcher,
      base: "",
      requestBody: { instruction: "edit", anchors: [], docContext: "" },
      options: { onEvent: (event) => events.push(event) },
    });

    expect(calls).toEqual(["selection-sync", "inline-json", "chat-ndjson"]);
    expect(inline).toEqual([intent]);
    expect(chat).toEqual([intent]);
    expect(events.at(-1)).toEqual({ type: "intents", intents: [intent] });
  });
});
