import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionStore } from "./session";
import { createProcessSupervisor, type SpawnAdapter, type SpawnCallbacks, type SpawnRequest } from "./supervisor";

type FakeProcess = { readonly request: SpawnRequest; readonly callbacks: SpawnCallbacks };

afterEach(() => {
  vi.useRealTimers();
});

describe("task 3 provider seam manual QA", () => {
  it("accepts bounded stdin, streams progress while active, and fails closed", async () => {
    vi.useFakeTimers();
    let entropy = 1;
    const store = createSessionStore({ now: () => 1_000, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const session = store.create(false);
    expect(store.setOpenRouterKey(session.id, "manual-secret-not-recorded")).toBe(true);
    expect(store.clearOpenRouterKey(session.id)).toBe(true);
    const rotated = store.rotate(session.id, false);
    expect(rotated).toBeDefined();
    expect(rotated === undefined ? undefined : store.getOpenRouterKey(rotated.id)).toBeUndefined();

    const processes: FakeProcess[] = [];
    const terminated: number[] = [];
    let cleanupCount = 0;
    const spawn: SpawnAdapter = (request, callbacks) => {
      processes.push({ request, callbacks });
      return { pid: 900 + processes.length, kill: () => undefined };
    };
    const supervisor = createProcessSupervisor({
      spawn,
      terminate: async (process) => {
        if (process.pid !== undefined) terminated.push(process.pid);
      },
      removeTemp: async () => {
        cleanupCount += 1;
      },
      platform: "win32",
    });
    const sentinel = "manual-stdin-sentinel-한글-$();&|";
    const expectedHash = createHash("sha256").update(sentinel, "utf8").digest("hex");
    const progress: string[] = [];
    let active = true;
    const successful = supervisor.run({
      executable: "fake-child",
      argv: ["auth"],
      lane: "auth",
      env: { PATH: "allowlisted" },
      stdin: sentinel,
      tempDirectory: "qa-provider-seam-success",
      onStdout: (chunk) => {
        expect(active).toBe(true);
        progress.push(Buffer.from(chunk).toString("utf8"));
      },
      parse: (stdout) => ({ length: Buffer.byteLength(stdout, "utf8") }),
    });
    const request = processes[0]?.request;
    expect(request?.stdin?.byteLength).toBe(Buffer.byteLength(sentinel, "utf8"));
    const stdinHash = request?.stdin === undefined ? "" : createHash("sha256").update(request.stdin).digest("hex");
    expect(stdinHash).toBe(expectedHash);
    setTimeout(() => processes[0]?.callbacks.stdout(Buffer.from("progress-one")), 10);
    setTimeout(() => processes[0]?.callbacks.stdout(Buffer.from("progress-two")), 20);
    setTimeout(() => {
      active = false;
      processes[0]?.callbacks.exit(0);
    }, 30);
    await vi.advanceTimersByTimeAsync(30);
    const success = await successful;
    expect(progress).toEqual(["progress-one", "progress-two"]);
    expect(success).toEqual({ length: 24 });

    const failed = supervisor.run({
      executable: "fake-child",
      argv: ["auth"],
      lane: "auth",
      env: {},
      tempDirectory: "qa-provider-seam-failure",
      onStdout: () => {
        throw new Error("device-code-not-recorded");
      },
      parse: () => "misleading success",
    });
    processes[1]?.callbacks.stdout(Buffer.from("verification"));
    processes[1]?.callbacks.exit(0);
    await expect(failed).rejects.toMatchObject({ code: "runtime_failed" });
    expect(terminated).toEqual([902]);
    expect(cleanupCount).toBe(2);

  });
});
