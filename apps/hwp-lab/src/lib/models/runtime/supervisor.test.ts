import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RuntimeBoundaryError,
  createProcessSupervisor,
  type SpawnAdapter,
  type SpawnCallbacks,
  type SpawnRequest,
  windowsTreeKillSpec,
} from "./supervisor";

type FakeProcess = {
  readonly request: SpawnRequest;
  readonly callbacks: SpawnCallbacks;
};

function fakeRuntime() {
  const processes: FakeProcess[] = [];
  const terminated: number[] = [];
  const removed: string[] = [];
  const spawn: SpawnAdapter = (request, callbacks) => {
    processes.push({ request, callbacks });
    return { pid: processes.length + 100, kill: () => undefined };
  };
  const supervisor = createProcessSupervisor({
    spawn,
    terminate: async (process) => {
      if (process.pid !== undefined) terminated.push(process.pid);
    },
    removeTemp: async (path) => {
      removed.push(path);
    },
    platform: "win32",
  });
  return { processes, terminated, removed, supervisor };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("shell-free bounded process supervisor", () => {
  it("completes auth and edit with literal argv, scrubbed env, parsing, and cleanup", async () => {
    const runtime = fakeRuntime();
    const auth = runtime.supervisor.run({ executable: "copilot.exe", argv: ["login", "value;not-shell"], lane: "auth", env: { PATH: "bin", GITHUB_TOKEN: "secret", OPENAI_API_KEY: "secret", CODEX_ACCESS_TOKEN: "secret" }, tempDirectory: "temp-auth", parse: () => "authenticated" });
    const edit = runtime.supervisor.run({ executable: "codex.exe", argv: ["exec"], lane: "edit", env: { PATH: "bin", CODEX_HOME: "isolated" }, tempDirectory: "temp-edit", parse: (stdout) => stdout.trim() });

    expect(runtime.processes[0]?.request).toMatchObject({ executable: "copilot.exe", argv: ["login", "value;not-shell"], shell: false });
    expect(runtime.processes[0]?.request.env.GITHUB_TOKEN).toBeUndefined();
    expect(runtime.processes[0]?.request.env.OPENAI_API_KEY).toBeUndefined();
    expect(runtime.processes[0]?.request.env.CODEX_ACCESS_TOKEN).toBeUndefined();
    expect(runtime.processes[1]?.request.env.CODEX_HOME).toBe("isolated");
    runtime.processes[0]?.callbacks.stdout(Buffer.from("ignored raw auth"));
    runtime.processes[0]?.callbacks.exit(0);
    runtime.processes[1]?.callbacks.stdout(Buffer.from("edited\n"));
    runtime.processes[1]?.callbacks.exit(0);

    await expect(auth).resolves.toBe("authenticated");
    await expect(edit).resolves.toBe("edited");
    expect(runtime.removed).toEqual(["temp-auth", "temp-edit"]);
  });

  it("bounds auth/edit time and responds to AbortSignal", async () => {
    vi.useFakeTimers();
    const runtime = fakeRuntime();
    const timeout = runtime.supervisor.run({ executable: "tool", argv: [], lane: "edit", env: {}, parse: () => true });
    const timeoutResult = expect(timeout).rejects.toMatchObject({ code: "runtime_timeout" });
    await vi.advanceTimersByTimeAsync(25_000);
    await timeoutResult;

    const controller = new AbortController();
    const cancelled = runtime.supervisor.run({ executable: "tool", argv: [], lane: "auth", env: {}, signal: controller.signal, parse: () => true });
    const cancelledResult = expect(cancelled).rejects.toMatchObject({ code: "runtime_cancelled" });
    controller.abort();
    await cancelledResult;
    expect(runtime.terminated).toEqual([101, 102]);

    const resumed = runtime.supervisor.run({ executable: "tool", argv: [], lane: "auth", env: {}, parse: () => "resumed" });
    runtime.processes[2]?.callbacks.exit(0);
    await expect(resumed).resolves.toBe("resumed");
  });

  it("enforces the ten-minute auth bound and treats repeated aborts as one interruption", async () => {
    vi.useFakeTimers();
    const runtime = fakeRuntime();
    const auth = runtime.supervisor.run({ executable: "tool", argv: [], lane: "auth", env: {}, parse: () => true });
    const authResult = expect(auth).rejects.toMatchObject({ code: "runtime_timeout" });
    await vi.advanceTimersByTimeAsync(599_999);
    expect(runtime.terminated).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await authResult;

    const controller = new AbortController();
    const interrupted = runtime.supervisor.run({ executable: "tool", argv: [], lane: "edit", env: {}, tempDirectory: "temp-repeat", signal: controller.signal, parse: () => true });
    const interruptedResult = expect(interrupted).rejects.toMatchObject({ code: "runtime_cancelled" });
    controller.abort();
    controller.abort();
    await interruptedResult;
    expect(runtime.terminated).toEqual([101, 102]);
    expect(runtime.removed).toEqual(["temp-repeat"]);
  });

  it("terminates aggregate output overflow and never includes secret stderr in the public error", async () => {
    const runtime = fakeRuntime();
    const run = runtime.supervisor.run({ executable: "tool", argv: [], lane: "edit", env: {}, tempDirectory: "temp-overflow", parse: () => true });
    runtime.processes[0]?.callbacks.stderr(Buffer.from(`token=fake-secret-${"x".repeat(1_048_576)}`));
    runtime.processes[0]?.callbacks.exit(0);
    await expect(run).rejects.toEqual(new RuntimeBoundaryError("runtime_output_limit"));
    expect(JSON.stringify(await run.catch((error: unknown) => error))).not.toContain("fake-secret");
    expect(runtime.terminated).toEqual([101]);
    expect(runtime.removed).toEqual(["temp-overflow"]);
  });

  it.each([
    ["ENOENT", "runtime_unavailable"],
    ["EACCES", "runtime_permission_denied"],
  ] as const)("maps %s without leaking paths", async (nativeCode, publicCode) => {
    const runtime = fakeRuntime();
    const run = runtime.supervisor.run({ executable: "private-user-path/tool", argv: [], lane: "edit", env: {}, parse: () => true });
    const error = new Error("private-user-path token=fake-secret");
    Object.defineProperty(error, "code", { value: nativeCode });
    runtime.processes[0]?.callbacks.error(error);
    await expect(run).rejects.toMatchObject({ code: publicCode, message: publicCode });
  });

  it("does not treat a nonzero child exit as success", async () => {
    const runtime = fakeRuntime();
    const run = runtime.supervisor.run({ executable: "tool", argv: [], lane: "edit", env: {}, parse: () => "misleading-success" });
    runtime.processes[0]?.callbacks.exit(2);
    await expect(run).rejects.toMatchObject({ code: "runtime_failed" });
  });

  it("passes bounded UTF-8 stdin as data without placing it in argv or child environment", async () => {
    const runtime = fakeRuntime();
    const sentinel = "stdin-sentinel-한글-$();&|";
    const run = runtime.supervisor.run({ executable: "codex.exe", argv: ["exec", "--ephemeral"], lane: "edit", env: { PATH: "bin" }, stdin: sentinel, parse: () => "complete" });

    const request = runtime.processes[0]?.request;
    expect(request?.argv).toEqual(["exec", "--ephemeral"]);
    expect(request?.env).not.toContain(sentinel);
    expect(Buffer.from(request?.stdin ?? []).toString("utf8")).toBe(sentinel);
    runtime.processes[0]?.callbacks.exit(0);
    await expect(run).resolves.toBe("complete");

    const oversized = runtime.supervisor.run({ executable: "codex.exe", argv: ["exec"], lane: "edit", env: {}, stdin: "x".repeat(65_537), parse: () => true });
    await expect(oversized).rejects.toMatchObject({ code: "invalid_request" });
    expect(runtime.processes).toHaveLength(1);

    const malformed = { executable: "codex.exe", argv: ["exec"], lane: "edit" as const, env: {}, stdin: "valid", parse: () => true };
    Object.defineProperty(malformed, "stdin", { value: 42 });
    const invalid = runtime.supervisor.run(malformed);
    await expect(invalid).rejects.toMatchObject({ code: "invalid_request" });
    expect(runtime.processes).toHaveLength(1);
  });

  it("reports stdout progress while active and terminates once when stdin or progress handling fails", async () => {
    const runtime = fakeRuntime();
    const progress: string[] = [];
    let settled = false;
    const active = runtime.supervisor
      .run({
        executable: "copilot.exe",
        argv: ["login"],
        lane: "auth",
        env: {},
        onStdout: (chunk) => {
          expect(settled).toBe(false);
          progress.push(Buffer.from(chunk).toString("utf8"));
        },
        parse: (stdout) => stdout,
      })
      .then((value) => {
        settled = true;
        return value;
      });
    runtime.processes[0]?.callbacks.stdout(Buffer.from("first delayed chunk"));
    runtime.processes[0]?.callbacks.stdout(Buffer.from("second delayed chunk"));
    expect(progress).toEqual(["first delayed chunk", "second delayed chunk"]);
    runtime.processes[0]?.callbacks.exit(0);
    await expect(active).resolves.toBe("first delayed chunksecond delayed chunk");
    runtime.processes[0]?.callbacks.stdout(Buffer.from("post-exit"));
    expect(progress).toEqual(["first delayed chunk", "second delayed chunk"]);

    const failed = runtime.supervisor.run({
      executable: "copilot.exe",
      argv: ["login"],
      lane: "auth",
      env: {},
      tempDirectory: "temp-progress-failure",
      onStdout: () => {
        throw new Error("private device code");
      },
      parse: () => "misleading-success",
    });
    runtime.processes[1]?.callbacks.stdout(Buffer.from("verification"));
    runtime.processes[1]?.callbacks.exit(0);
    await expect(failed).rejects.toMatchObject({ code: "runtime_failed" });
    expect(runtime.terminated).toEqual([102]);
    expect(runtime.removed).toEqual(["temp-progress-failure"]);

    const stdinFailure = runtime.supervisor.run({ executable: "codex.exe", argv: ["exec"], lane: "edit", env: {}, tempDirectory: "temp-stdin-failure", stdin: "sentinel", parse: () => true });
    runtime.processes[2]?.callbacks.stdinError?.(new Error("EPIPE fake secret"));
    runtime.processes[2]?.callbacks.exit(0);
    await expect(stdinFailure).rejects.toMatchObject({ code: "runtime_failed" });
    expect(runtime.terminated).toEqual([102, 103]);
    expect(runtime.removed).toEqual(["temp-progress-failure", "temp-stdin-failure"]);
  });

  it("does not publish stdout progress after the aggregate output limit", async () => {
    const runtime = fakeRuntime();
    const progress: string[] = [];
    const run = runtime.supervisor.run({
      executable: "tool",
      argv: [],
      lane: "edit",
      env: {},
      onStdout: (chunk) => progress.push(Buffer.from(chunk).toString("utf8")),
      parse: () => true,
    });
    runtime.processes[0]?.callbacks.stdout(Buffer.alloc(1_048_577));
    await expect(run).rejects.toMatchObject({ code: "runtime_output_limit" });
    expect(progress).toEqual([]);
    expect(runtime.terminated).toEqual([101]);
  });

  it("models the Windows tree-kill invocation without a shell", () => {
    expect(windowsTreeKillSpec(4321)).toEqual({ executable: "taskkill.exe", argv: ["/PID", "4321", "/T", "/F"], shell: false });
  });
});
