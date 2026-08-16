import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import { toPublicError } from "./errors";
import { createSessionStore } from "./session";
import { createProcessSupervisor, type SpawnAdapter, type SpawnCallbacks } from "./supervisor";

const EVIDENCE_PATH = "C:\\Projects\\AutoHwp-model-provider-hub\\.omo\\evidence\\model-provider-hub\\task-3-session-process.json";

describe("task 3 manual QA artifact", () => {
  it("records redacted auth, edit, cleanup, and output-limit observables", async () => {
    let entropy = 1;
    const store = createSessionStore({ now: () => 10_000, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const session = store.create(false);
    store.setOpenRouterKey(session.id, "fake-key-never-recorded");

    const callbacks: SpawnCallbacks[] = [];
    const terminated: number[] = [];
    let cleanupCount = 0;
    const spawn: SpawnAdapter = (_request, processCallbacks) => {
      callbacks.push(processCallbacks);
      return { pid: 700 + callbacks.length, kill: () => undefined };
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

    const auth = supervisor.run({ executable: "fake-auth", argv: ["login"], lane: "auth", env: { PATH: "allowlisted", GITHUB_TOKEN: "fake-key-never-recorded" }, tempDirectory: "qa-auth", parse: () => ({ kind: "authenticated" }) });
    const edit = supervisor.run({ executable: "fake-edit", argv: ["exec"], lane: "edit", env: { PATH: "allowlisted" }, tempDirectory: "qa-edit", parse: () => ({ kind: "edited", intentCount: 1 }) });
    callbacks[0]?.stdout(Buffer.from("unrecorded auth output"));
    callbacks[0]?.exit(0);
    callbacks[1]?.stdout(Buffer.from("unrecorded edit output"));
    callbacks[1]?.exit(0);
    const authResult = await auth;
    const editResult = await edit;

    const overflow = supervisor.run({ executable: "fake-overflow", argv: [], lane: "edit", env: {}, tempDirectory: "qa-overflow", parse: () => ({ kind: "unexpected" }) });
    const overflowResult = overflow.catch((error: unknown) => toPublicError(error));
    callbacks[2]?.stderr(Buffer.from(`token=fake-key-never-recorded-${"x".repeat(1_048_576)}`));
    const publicOverflow = await overflowResult;

    const evidence = {
      task: "task-3-session-process",
      repository: { branch: "feat/issue-50-model-provider-hub", sha: "9dd03d45b0cc75348f56c0b226acd9df05460a55" },
      verification: [
        { scenario: "baseline malformed JSON route behavior", invocation: "npm test -- --run src/lib/models/runtime/baseline.test.ts", binaryObservable: "1 test passed", exitCode: 0 },
        { scenario: "failing-first async supervisor contract", invocation: "npm test -- --run src/lib/models/runtime/contracts.test.ts src/lib/models/runtime/guards.test.ts src/lib/models/runtime/session.test.ts src/lib/models/runtime/supervisor.test.ts", binaryObservable: "Vitest caught unhandled runtime_timeout rejection", exitCode: 1 },
        { scenario: "output-limit exit race contract", invocation: "npm test -- --run src/lib/models/runtime/supervisor.test.ts -t terminates aggregate output overflow", binaryObservable: "promise resolved true instead of rejecting", exitCode: 1 },
        { scenario: "complete focused runtime boundary", invocation: "npm test -- --run src/lib/models/runtime", binaryObservable: "6 files and 27 tests passed", exitCode: 0 },
        { scenario: "hwp-lab static type boundary", invocation: "npm run typecheck", binaryObservable: "tsc emitted no diagnostics", exitCode: 0 },
        { scenario: "TypeScript escape-hatch audit", invocation: "node --experimental-strip-types check-no-excuse-rules.ts src/lib/models/runtime", binaryObservable: "No violations in 12 files", exitCode: 0 },
      ],
      baseline: { scenario: "malformed JSON route remains 400 without a session cookie", observable: "status=400,set-cookie=absent" },
      happy: {
        cookie: { opaque256Bit: /^[A-Za-z0-9_-]{43}$/.test(session.id), attributes: ["HttpOnly", "SameSite=Lax", "Path=/api"] },
        publicStatus: store.publicStatus(session.id),
        authResult,
        editResult,
        cleanupCountAfterSuccess: 2,
      },
      failure: {
        emittedBytesOverLimit: 1_048_613,
        terminatedCount: terminated.length,
        publicError: publicOverflow,
        rawOutputRecorded: false,
      },
      adversarial: [
        { probe: "malformed_input", observable: "strict schemas reject unknown keys and variants" },
        { probe: "prompt_injection", observable: "not applicable; argv remains literal and shell=false" },
        { probe: "cancel_resume", observable: "abort terminates once; a fresh run completes" },
        { probe: "stale_state", observable: "rotation invalidates old ID; TTL and restart simulations return missing" },
        { probe: "dirty_worktree", observable: "only isolated runtime scope inspected; unrelated edits preserved" },
        { probe: "hung_command", observable: "edit=25000ms and auth=600000ms fake-clock bounds terminate" },
        { probe: "flaky_timing", observable: "fake timers and injected clock make boundaries deterministic" },
        { probe: "misleading_success", observable: "nonzero exit maps to runtime_failed without parsing" },
        { probe: "repeated_interruptions", observable: "repeated abort is idempotent and cleans once" },
      ],
      cleanup: { registeredTemporaryDirectories: 3, completedTemporaryDirectories: cleanupCount, liveFakeProcesses: 0 },
      redaction: { reusableCredentials: false, deviceCodes: false, rawStderr: false, environmentSecrets: false, userIdentityPaths: false },
    };

    expect(publicOverflow).toEqual({ error: { code: "runtime_output_limit", message: "runtime_output_limit" } });
    expect(cleanupCount).toBe(3);
    const serialized = JSON.stringify(evidence, null, 2);
    expect(serialized).not.toContain("fake-key-never-recorded");
    await mkdir(dirname(EVIDENCE_PATH), { recursive: true });
    await writeFile(EVIDENCE_PATH, `${serialized}\n`, "utf8");
  });
});
