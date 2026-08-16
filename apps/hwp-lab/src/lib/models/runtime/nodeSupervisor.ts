import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import {
  createProcessSupervisor,
  type ProcessSupervisor,
  type SpawnAdapter,
  type SpawnedProcess,
  windowsTreeKillSpec,
} from "./supervisor";

const nodeSpawn: SpawnAdapter = (request, callbacks) => {
  const options = { cwd: request.cwd, env: request.env, shell: request.shell, windowsHide: request.windowsHide, detached: process.platform !== "win32" };
  const child =
    request.stdin === undefined
      ? spawn(request.executable, [...request.argv], { ...options, stdio: ["ignore", "pipe", "pipe"] })
      : spawn(request.executable, [...request.argv], { ...options, stdio: ["pipe", "pipe", "pipe"] });
  child.stdout.on("data", callbacks.stdout);
  child.stderr.on("data", callbacks.stderr);
  child.once("error", callbacks.error);
  child.once("exit", callbacks.exit);
  if (request.stdin !== undefined) {
    const stdin = child.stdin;
    if (stdin === null) {
      queueMicrotask(() => callbacks.stdinError(new Error("child stdin unavailable")));
    } else {
      stdin.once("error", callbacks.stdinError);
      try {
        stdin.end(request.stdin);
      } catch (error) {
        queueMicrotask(() => callbacks.stdinError(error instanceof Error ? error : new Error("child stdin write failed")));
      }
    }
  }
  return {
    pid: child.pid,
    kill: () => {
      if (child.pid === undefined) return;
      if (process.platform === "win32") {
        child.kill("SIGKILL");
        return;
      }
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ESRCH") return;
        throw error;
      }
    },
  };
};

async function terminate(processHandle: SpawnedProcess, platform: NodeJS.Platform): Promise<void> {
  if (platform !== "win32" || processHandle.pid === undefined) {
    processHandle.kill();
    return;
  }
  const specification = windowsTreeKillSpec(processHandle.pid);
  await new Promise<void>((resolveKill, rejectKill) => {
    const killer = spawn(specification.executable, [...specification.argv], {
      shell: specification.shell,
      windowsHide: true,
      stdio: "ignore",
    });
    killer.once("error", rejectKill);
    killer.once("exit", () => resolveKill());
  });
}

async function removeTemp(path: string): Promise<void> {
  const target = resolve(path);
  if (dirname(target) !== resolve(tmpdir()) || !basename(target).startsWith("auto-hwp-model-")) {
    throw new RangeError("runtime temp directory is outside the managed namespace");
  }
  await rm(target, { recursive: true, force: true });
}

export function createNodeProcessSupervisor(): ProcessSupervisor {
  return createProcessSupervisor({ spawn: nodeSpawn, terminate, removeTemp, platform: process.platform });
}
