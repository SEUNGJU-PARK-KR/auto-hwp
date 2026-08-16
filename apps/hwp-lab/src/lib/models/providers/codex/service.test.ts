import { describe, expect, it } from "vitest";
import { ModelRuntimeError } from "../../runtime/errors";
import { createCodexService } from "./service";

type Call = { readonly argv: readonly string[]; readonly env: Readonly<Record<string, string | undefined>>; readonly cwd: string | undefined; readonly stdin: string | undefined };

function fakeService() {
  const files = new Map<string, string>();
  const calls: Call[] = [];
  const removed: string[] = [];
  const service = createCodexService({
    cli: { node: "node", bin: "C:/app/node_modules/@openai/codex/bin/codex.js", version: "0.147.0" },
    appHome: "C:/appdata/AutoHwp/codex",
    now: () => 10_000,
    makeTemp: async () => "C:/temp/auto-hwp-model-codex-1",
    join: (path, child) => `${path}/${child}`,
    files: {
      mkdir: async () => undefined,
      write: async (path, value) => {
        files.set(path, value);
      },
      read: async (path) => files.get(path) ?? "",
      remove: async (path) => {
        removed.push(path);
      },
      chmod: async () => undefined,
    },
    supervisor: {
      run: async <Result>(request: { readonly argv: readonly string[]; readonly env: Readonly<Record<string, string | undefined>>; readonly cwd?: string; readonly stdin?: string; readonly parse: (stdout: string) => Result }): Promise<Result> => {
        calls.push({ argv: request.argv, env: request.env, cwd: request.cwd, stdin: request.stdin });
        if (request.argv.includes("debug")) return request.parse('{"models":[{"slug":"gpt-test","display_name":"GPT Test","visibility":"list","context_window":128000}]}');
        if (request.argv.includes("exec")) {
          files.set("C:/temp/auto-hwp-model-codex-1/last.json", '[{"intent":"SetParagraphText","section":0,"block":1,"text":"changed"}]');
          return request.parse('{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":1,"reasoning_output_tokens":0}}\n');
        }
        return request.parse("");
      },
    },
  });
  return { service, files, calls, removed };
}

describe("isolated app-local Codex service", () => {
  it("creates a locked app-owned home, starts fresh ChatGPT login, and never inherits credentials", async () => {
    const runtime = fakeService();

    await runtime.service.login();

    expect(runtime.files.get("C:/appdata/AutoHwp/codex/config.toml")).toBe('forced_login_method = "chatgpt"\ncli_auth_credentials_store = "file"\n');
    expect(runtime.calls[0]).toMatchObject({ argv: ["C:/app/node_modules/@openai/codex/bin/codex.js", "login"], env: { CODEX_HOME: "C:/appdata/AutoHwp/codex" } });
    expect(JSON.stringify(runtime.calls[0])).not.toContain("OPENAI_API_KEY");
    expect(JSON.stringify(runtime.calls[0])).not.toContain("CODEX_ACCESS_TOKEN");
  });

  it("caches only parsed catalog entries and rejects an unlisted stale model before exec", async () => {
    const runtime = fakeService();

    await expect(runtime.service.catalog()).resolves.toHaveLength(1);
    await expect(runtime.service.execute({ modelId: "withdrawn", prompt: "edit this" })).rejects.toMatchObject({ code: "model_unavailable" });
    expect(runtime.calls.filter((call) => call.argv.includes("exec"))).toEqual([]);
  });

  it("uses an empty disposable cwd, exact exec flags, stdin-only prompt, output schema, terminal file, and cleanup", async () => {
    const runtime = fakeService();
    await runtime.service.catalog();

    await expect(runtime.service.execute({ modelId: "gpt-test", prompt: "keep out of argv" })).resolves.toEqual([{ intent: "SetParagraphText", section: 0, block: 1, text: "changed" }]);

    const call = runtime.calls.find((candidate) => candidate.argv.includes("exec"));
    expect(call).toMatchObject({ cwd: "C:/temp/auto-hwp-model-codex-1", stdin: "keep out of argv" });
    expect(call?.argv).toEqual(["C:/app/node_modules/@openai/codex/bin/codex.js", "exec", "--ephemeral", "--json", "--output-last-message", "C:/temp/auto-hwp-model-codex-1/last.json", "--output-schema", "C:/temp/auto-hwp-model-codex-1/schema.json", "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules", "--model", "gpt-test", "-"]);
    expect(call?.argv.join(" ")).not.toContain("keep out of argv");
    expect(runtime.files.get("C:/temp/auto-hwp-model-codex-1/schema.json")).toContain('"$schema"');
    expect(runtime.removed).toEqual(["C:/temp/auto-hwp-model-codex-1"]);
  });

  it("maps missing or unsupported catalog capability without another executable or credential fallback", async () => {
    const runtime = createCodexService({
      cli: { node: "node", bin: "C:/app/node_modules/@openai/codex/bin/codex.js", version: "0.147.0" },
      appHome: "C:/appdata/AutoHwp/codex",
      now: () => 10_000,
      makeTemp: async () => "C:/temp/unused",
      join: (path, child) => `${path}/${child}`,
      files: { mkdir: async () => undefined, write: async () => undefined, read: async () => "", remove: async () => undefined, chmod: async () => undefined },
      supervisor: { run: async () => Promise.reject(new ModelRuntimeError("runtime_permission_denied")) },
    });

    await expect(runtime.catalog()).rejects.toMatchObject({ code: "runtime_unavailable" });
  });
});
