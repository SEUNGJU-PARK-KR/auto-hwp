import "server-only";

import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createNodeProcessSupervisor } from "../../runtime/nodeSupervisor";
import { ModelRuntimeError } from "../../runtime/errors";
import { resolveAppLocalCodex, type CodexLoaderDependencies } from "./loader";
import { createCodexService, type CodexService } from "./service";
import { deriveCodexSessionHome } from "./home";
import { applyOwnerOnlyPermissions } from "./permissions";

function appDataHome(): string {
  const appData = process.platform === "win32" ? process.env.LOCALAPPDATA : process.env.XDG_DATA_HOME;
  if (appData === undefined || appData === "") throw new ModelRuntimeError("runtime_unavailable");
  return join(appData, "AutoHwp", "codex");
}

const nodeLoader: CodexLoaderDependencies = {
  resolvePackage: () => createRequire(__filename).resolve("@openai/codex/package.json"),
  read: (path) => readFile(path, "utf8"),
  realpath,
  dirname,
  resolve,
  relative,
  isAbsolute,
  node: process.execPath,
};

export async function createNodeCodexService(sessionId: string): Promise<CodexService> {
  const cli = await resolveAppLocalCodex(nodeLoader);
  return createCodexService({
    cli,
    appHome: deriveCodexSessionHome(appDataHome(), sessionId),
    now: Date.now,
    makeTemp: async () => {
      const path = join(tmpdir(), `auto-hwp-model-codex-${crypto.randomUUID()}`);
      await mkdir(path, { recursive: true, mode: 0o700 });
      return path;
    },
    join,
    files: {
      mkdir: async (path) => {
        await mkdir(path, { recursive: true, mode: 0o700 });
      },
      write: (path, value) => writeFile(path, value, { encoding: "utf8", mode: 0o600 }),
      read: (path) => readFile(path, "utf8"),
      remove: (path) => rm(path, { recursive: true, force: true }),
      chmod: applyOwnerOnlyPermissions,
    },
    supervisor: createNodeProcessSupervisor(),
  });
}

declare global {
  var autoHwpCodexServices: Map<string, Promise<CodexService>> | undefined;
}

export function getNodeCodexService(sessionId: string): Promise<CodexService> {
  const key = createHash("sha256").update(sessionId, "utf8").digest("hex");
  const services = (globalThis.autoHwpCodexServices ??= new Map());
  const existing = services.get(key);
  if (existing !== undefined) return existing;
  if (services.size >= 128) {
    const oldest = services.keys().next().value;
    if (oldest !== undefined) services.delete(oldest);
  }
  const service = createNodeCodexService(sessionId);
  services.set(key, service);
  return service;
}
