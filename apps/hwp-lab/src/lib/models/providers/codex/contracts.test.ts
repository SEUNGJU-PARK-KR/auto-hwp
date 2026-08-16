import { describe, expect, it } from "vitest";
import { codexExecArgv, parseCodexCatalog, parseCodexTerminalEvents, parseTerminalIntents } from "./contracts";

const validIntent = { intent: "SetParagraphText", section: 0, block: 1, text: "changed" };

describe("isolated Codex contracts", () => {
  it("accepts the installed CLI catalog shape without inventing unavailable models", () => {
    const catalog = parseCodexCatalog(
      JSON.stringify({
        models: [
          { slug: "gpt-test", display_name: "GPT Test", visibility: "list", context_window: 128000 },
          { slug: "hidden", display_name: "Hidden", visibility: "hidden" },
        ],
      }),
    );

    expect(catalog).toEqual([{ provider: "codex", id: "gpt-test", label: "GPT Test", contextWindow: 128000, capabilities: { vision: false, webSearch: false } }]);
  });

  it("rejects malformed or oversized catalogs rather than making up a default model", () => {
    expect(() => parseCodexCatalog("not-json")).toThrow("catalog_unavailable");
    expect(() => parseCodexCatalog(JSON.stringify({ models: "not-an-array" }))).toThrow("catalog_unavailable");
    expect(() => parseCodexCatalog(`{"models":[{"slug":"${"x".repeat(257)}","display_name":"x","visibility":"list"}]}`)).toThrow("catalog_unavailable");
  });

  it("builds the documented literal exec argv and reserves stdin exclusively for the prompt", () => {
    const argv = codexExecArgv("C:/tmp/last.json", "C:/tmp/schema.json", "gpt-test");

    expect(argv).toEqual([
      "exec",
      "--ephemeral",
      "--json",
      "--output-last-message",
      "C:/tmp/last.json",
      "--output-schema",
      "C:/tmp/schema.json",
      "--sandbox",
      "read-only",
      "--ignore-user-config",
      "--ignore-rules",
      "--model",
      "gpt-test",
      "-",
    ]);
    expect(argv.join(" ")).not.toContain("prompt");
  });

  it("accepts one bounded exact terminal Intent array and rejects missing, invalid, extra, or oversized terminal data", () => {
    expect(parseTerminalIntents(JSON.stringify([validIntent]))).toEqual([validIntent]);
    expect(() => parseTerminalIntents("")).toThrow("runtime_failed");
    expect(() => parseTerminalIntents(JSON.stringify([{ ...validIntent, injected: true }]))).toThrow("runtime_failed");
    expect(() => parseTerminalIntents(`${JSON.stringify([validIntent])}\n${JSON.stringify([validIntent])}`)).toThrow("runtime_failed");
    expect(() => parseTerminalIntents("[" + " ".repeat(262_145) + "]")).toThrow("runtime_failed");
  });

  it("requires exactly one well-formed terminal completion from bounded exec JSONL", () => {
    const completion = '{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":1,"reasoning_output_tokens":0}}';
    expect(parseCodexTerminalEvents(`{"type":"thread.started","thread_id":"thread-1"}\n${completion}\n`)).toBeUndefined();
    expect(() => parseCodexTerminalEvents("")).toThrow("runtime_failed");
    expect(() => parseCodexTerminalEvents(`${completion}\n${completion}\n`)).toThrow("runtime_failed");
    expect(() => parseCodexTerminalEvents("not-json\n")).toThrow("runtime_failed");
  });

  it("rejects unknown exec events while accepting the installed CLI's known nonterminal union", () => {
    const usage = { input_tokens: 1, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 };
    const stream = [
      { type: "thread.started", thread_id: "thread-1" },
      { type: "turn.started" },
      { type: "item.completed", item: { id: "item-1", type: "agent_message", text: "structured output" } },
      { type: "turn.completed", usage },
    ]
      .map((event) => JSON.stringify(event))
      .join("\n");

    expect(parseCodexTerminalEvents(stream)).toBeUndefined();
    expect(() => parseCodexTerminalEvents('{"type":"not-a-codex-event","injected":true}\n{"type":"turn.completed"}')).toThrow("runtime_failed");
    expect(() => parseCodexTerminalEvents('{"type":"thread.started"}\n{"type":"turn.completed"}')).toThrow("runtime_failed");
    expect(() => parseCodexTerminalEvents('[]\n{"type":"turn.completed"}')).toThrow("runtime_failed");
    expect(() => parseCodexTerminalEvents("x".repeat(262_145))).toThrow("runtime_failed");
  });
});
