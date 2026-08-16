import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deriveCodexSessionHome } from "./home";
import { resolveAppLocalCodex } from "./loader";
import { applyOwnerOnlyPermissions } from "./permissions";

describe("app-local Codex loader", () => {
  it("derives an opaque bounded credential home below the app-local root", () => {
    const a = deriveCodexSessionHome("C:/appdata/AutoHwp/codex", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    const b = deriveCodexSessionHome("C:/appdata/AutoHwp/codex", "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB");

    expect(a).toMatch(/^C:[\\/]appdata[\\/]AutoHwp[\\/]codex[\\/][a-f0-9]{64}$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain("A".repeat(43));
    expect(() => deriveCodexSessionHome("C:/appdata/AutoHwp/codex", "../not-a-session")).toThrow("invalid_request");
  });

  it("applies restrictive owner-only modes at the real Node filesystem boundary", async () => {
    const root = await mkdtemp(join(tmpdir(), "auto-hwp-model-codex-permissions-"));
    const home = join(root, "home");
    const config = join(home, "config.toml");
    try {
      await mkdir(home, { mode: 0o700 });
      await writeFile(config, "safe", { mode: 0o600 });
      await applyOwnerOnlyPermissions(home, 0o700);
      await applyOwnerOnlyPermissions(config, 0o600);
      if (process.platform !== "win32") {
        expect((await stat(home)).mode & 0o777).toBe(0o700);
        expect((await stat(config)).mode & 0o777).toBe(0o600);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("resolves only the pinned package bin through package metadata", async () => {
    const reads: string[] = [];
    const cli = await resolveAppLocalCodex({
      resolvePackage: (specifier) => (specifier === "@openai/codex/package.json" ? "C:/app/node_modules/@openai/codex/package.json" : ""),
      read: async (path) => {
        reads.push(path);
        return JSON.stringify({ version: "0.147.0", bin: { codex: "bin/codex.js" } });
      },
      realpath: async (path) => path,
      dirname: () => "C:/app/node_modules/@openai/codex",
      resolve: (...parts) => parts.join("/"),
      relative: (from, to) => to.slice(from.length + 1),
      isAbsolute: () => false,
      node: "node",
    });

    expect(cli.bin).toBe("C:/app/node_modules/@openai/codex/bin/codex.js");
    expect(reads).toEqual(["C:/app/node_modules/@openai/codex/package.json"]);
    expect(JSON.stringify(cli)).not.toContain("app-server");
  });

  it("rejects a package version or bin path that cannot be proven app-local", async () => {
    const dependencies = {
      resolvePackage: () => "C:/app/node_modules/@openai/codex/package.json",
      read: async () => JSON.stringify({ version: "0.147.1", bin: { codex: "bin/codex.js" } }),
      realpath: async (path: string) => path,
      dirname: () => "C:/app/node_modules/@openai/codex",
      resolve: (...parts: readonly string[]) => parts.join("/"),
      relative: () => "../desktop/codex.js",
      isAbsolute: () => false,
      node: "node",
    };

    await expect(resolveAppLocalCodex(dependencies)).rejects.toMatchObject({ code: "runtime_unavailable" });
  });
});
