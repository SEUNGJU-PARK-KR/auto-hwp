import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createNodeProcessSupervisor } from "../../runtime/nodeSupervisor";
import { createCodexService } from "./service";

const fakeCli = `
const { writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "debug") process.stdout.write('{"models":[{"slug":"gpt-test","display_name":"GPT Test","visibility":"list","context_window":128000}]}');
else if (args[0] === "exec") { let prompt = ""; process.stdin.on("data", (chunk) => { prompt += chunk; }); process.stdin.on("end", () => { if (args.join(" ").includes(prompt)) process.exit(9); writeFileSync(args[args.indexOf("--output-last-message") + 1], '[{"intent":"SetParagraphText","section":0,"block":1,"text":"changed"}]'); process.stdout.write('{"type":"turn.completed","usage":{"input_tokens":1,"cached_input_tokens":0,"cache_write_input_tokens":0,"output_tokens":1,"reasoning_output_tokens":0}}\\n'); process.exit(0); }); }
else process.exit(0);
`;

describe("injected app-local Codex CLI", () => {
  it("drives isolated login, status, catalog, stdin exec, logout, and temporary cleanup", async () => {
    const root = await mkdtemp(join(tmpdir(), "auto-hwp-model-codex-qa-"));
    const bin = join(root, "fake-codex.cjs");
    const home = join(root, "home");
    const temp = join(root, "empty");
    try {
      await writeFile(bin, fakeCli, "utf8");
      const service = createCodexService({
        cli: { node: process.execPath, bin, version: "0.147.0" },
        appHome: home,
        now: () => 10_000,
        makeTemp: async () => {
          await mkdir(temp, { recursive: true, mode: 0o700 });
          return temp;
        },
        join,
        files: {
          mkdir: async (path) => { await mkdir(path, { recursive: true, mode: 0o700 }); },
          write: (path, value) => writeFile(path, value, { encoding: "utf8", mode: 0o600 }),
          read: (path) => readFile(path, "utf8"),
          remove: (path) => rm(path, { recursive: true, force: true }),
          chmod: async () => undefined,
        },
        supervisor: createNodeProcessSupervisor(),
      });

      await service.login();
      await expect(service.status()).resolves.toEqual({ connected: true });
      await expect(service.catalog()).resolves.toHaveLength(1);
      await expect(service.execute({ modelId: "gpt-test", prompt: "stdin only prompt" })).resolves.toEqual([{ intent: "SetParagraphText", section: 0, block: 1, text: "changed" }]);
      await expect(access(temp)).rejects.toThrow();
      await service.logout();
      expect(await readFile(join(home, "config.toml"), "utf8")).toContain('forced_login_method = "chatgpt"');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
