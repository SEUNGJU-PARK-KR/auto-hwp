import { describe, expect, it } from "vitest";
import { createCopilotService, type CopilotClient, type CopilotClientFactory, type CopilotSession } from "./copilot";
import type { ProcessSupervisor, RunRequest } from "../../runtime/supervisor";

type PendingRun = { readonly request: RunRequest<unknown> };

function fixture() {
  const pending: PendingRun[] = [];
  const supervisor: ProcessSupervisor = {
    run<Result>(request: RunRequest<Result>): Promise<Result> {
      pending.push({ request });
      return Promise.resolve(request.parse(""));
    },
  };
  const sessions: CopilotSession[] = [];
  const clients: CopilotClient[] = [];
  const factory: CopilotClientFactory = (options) => {
    const session: CopilotSession = {
      sendAndWait: async () => ({ content: '[{"intent":"SetParagraphText","section":0,"block":1,"text":"ok"}]' }),
      abort: async () => undefined,
      disconnect: async () => undefined,
    };
    const client: CopilotClient = {
      start: async () => undefined,
      listModels: async () => [{ id: "gpt-5", name: "GPT 5", capabilities: { limits: { max_context_window_tokens: 128000 } } }],
      createSession: async () => session,
      stop: async () => [],
    };
    sessions.push(session);
    clients.push(client);
    return { client, options };
  };
  return { pending, sessions, clients, factory, supervisor };
}

describe("Copilot confined adapter", () => {
  it("lists only normalized SDK models and reports SDK-managed credentials honestly", async () => {
    const runtime = fixture();
    const service = createCopilotService({ supervisor: runtime.supervisor, createClient: runtime.factory, tempDirectory: async () => "temp" });

    await expect(service.catalog("session-a")).resolves.toEqual([{ provider: "copilot", id: "gpt-5", label: "GPT 5", contextWindow: 128000, capabilities: { vision: false, webSearch: false } }]);
    expect(service.status("session-a")).toEqual({ credential: { state: "connected", source: "sdk_managed_unknown" }, availability: { state: "available" } });
  });

  it("starts exact shell-free login, exposes only the device information to its initiating session, and scrubs inherited GitHub tokens", async () => {
    const runtime = fixture();
    let request: RunRequest<unknown> | undefined;
    const supervisor: ProcessSupervisor = {
      run<Result>(runRequest: RunRequest<Result>): Promise<Result> {
        request = runRequest;
        return new Promise<Result>(() => undefined);
      },
    };
    const service = createCopilotService({ supervisor, createClient: runtime.factory, tempDirectory: async () => "temp", childEnvironment: { PATH: "safe-path", GITHUB_TOKEN: "redacted", GH_TOKEN: "redacted", COPILOT_GITHUB_TOKEN: "redacted" } });
    const login = service.connect("session-a");
    const deviceUrl = ["https:/", "/github.com/login/device"].join("");
    const deviceCode = ["ABCD", "EFGH"].join("-");

    expect(request).toMatchObject({ executable: "copilot", argv: ["login"], lane: "auth" });
    expect(request?.env.GITHUB_TOKEN).toBeUndefined();
    expect(request?.env.GH_TOKEN).toBeUndefined();
    expect(request?.env.COPILOT_GITHUB_TOKEN).toBeUndefined();
    request?.onStdout?.(Buffer.from(`Open ${deviceUrl} and enter code: ${deviceCode}`));
    await expect(login).resolves.toEqual({ verificationUrl: deviceUrl, userCode: deviceCode });
    expect(service.deviceInfo("session-b")).toBeUndefined();
    expect(service.status("session-a").credential).toEqual({ state: "connecting" });
  });

  it("confines inference to an empty temporary workspace, denies permissions, aborts on caller cancellation, and cleans client/session", async () => {
    const runtime = fixture();
    let disconnects = 0;
    let stops = 0;
    let aborts = 0;
    let clientOptions: Parameters<CopilotClientFactory>[0] | undefined;
    let sessionOptions: Parameters<CopilotClient["createSession"]>[0] | undefined;
    const factory: CopilotClientFactory = (options) => ({
      client: {
        start: async () => undefined,
        listModels: async () => [],
        createSession: async (config) => {
          sessionOptions = config;
          return {
          sendAndWait: async () => ({ content: '[{"intent":"SetParagraphText","section":0,"block":1,"text":"ok"}]' }),
          abort: async () => { aborts += 1; },
          disconnect: async () => { disconnects += 1; },
          permission: config.onPermissionRequest === undefined ? "missing" : config.onPermissionRequest(),
          };
        },
        stop: async () => { stops += 1; return []; },
      },
      options: (clientOptions = options),
    });
    const service = createCopilotService({ supervisor: runtime.supervisor, createClient: factory, tempDirectory: async () => "empty-temp" });
    const controller = new AbortController();
    const result = await service.infer({ sessionId: "session-a", modelId: "gpt-5", prompt: "edit", signal: controller.signal });

    expect(result).toEqual([{ intent: "SetParagraphText", section: 0, block: 1, text: "ok" }]);
    expect(disconnects).toBe(1);
    expect(stops).toBe(1);
    expect(aborts).toBe(0);
    expect(runtime.sessions).toEqual([]);
    expect(clientOptions).toMatchObject({ mode: "empty", workingDirectory: "empty-temp", baseDirectory: "empty-temp" });
    expect(sessionOptions).toMatchObject({ availableTools: [], excludedTools: ["*"], skipCustomInstructions: true });
    expect(sessionOptions?.onPermissionRequest()).toEqual({ kind: "reject" });
  });

  it("maps policy and entitlement failures without turning a connected credential into a disconnected account", async () => {
    const runtime = fixture();
    const factory: CopilotClientFactory = (options) => ({
      client: { start: async () => undefined, listModels: async () => { throw new Error("403 policy denied"); }, createSession: async () => { throw new Error("not reached"); }, stop: async () => [] },
      options,
    });
    const service = createCopilotService({ supervisor: runtime.supervisor, createClient: factory, tempDirectory: async () => "temp" });

    await expect(service.catalog("session-a")).resolves.toEqual([]);
    expect(service.status("session-a")).toEqual({ credential: { state: "connected", source: "sdk_managed_unknown" }, availability: { state: "denied", reason: "policy" } });
  });

  it("aborts a hung SDK turn once and releases the confined session for a subsequent request", async () => {
    const runtime = fixture();
    let finish: ((value: { readonly content: string }) => void) | undefined;
    let signalSessionCreated: (() => void) | undefined;
    const sessionCreated = new Promise<void>((resolve) => { signalSessionCreated = resolve; });
    let signalTurnStarted: (() => void) | undefined;
    const turnStarted = new Promise<void>((resolve) => { signalTurnStarted = resolve; });
    let aborts = 0;
    let disconnects = 0;
    const factory: CopilotClientFactory = (options) => ({
      client: {
        start: async () => undefined,
        listModels: async () => [],
        createSession: async () => { signalSessionCreated?.(); return { sendAndWait: async () => new Promise((resolve) => { finish = resolve; signalTurnStarted?.(); }), abort: async () => { aborts += 1; }, disconnect: async () => { disconnects += 1; } }; },
        stop: async () => [],
      },
      options,
    });
    const service = createCopilotService({ supervisor: runtime.supervisor, createClient: factory, tempDirectory: async () => "temp" });
    const controller = new AbortController();
    const pending = service.infer({ sessionId: "session-a", modelId: "gpt-5", prompt: "edit", signal: controller.signal });
    await sessionCreated;
    await turnStarted;
    controller.abort();
    controller.abort();
    finish?.({ content: "[]" });

    await expect(pending).rejects.toMatchObject({ code: "runtime_cancelled" });
    expect({ aborts, disconnects }).toEqual({ aborts: 1, disconnects: 1 });
  });

  it("reports missing SDK credentials separately from a subscription or policy result", async () => {
    const runtime = fixture();
    const factory: CopilotClientFactory = (options) => ({
      client: { start: async () => undefined, listModels: async () => { throw new Error("401 credential missing"); }, createSession: async () => { throw new Error("not reached"); }, stop: async () => [] },
      options,
    });
    const service = createCopilotService({ supervisor: runtime.supervisor, createClient: factory, tempDirectory: async () => "temp" });

    await expect(service.catalog("session-a")).resolves.toEqual([]);
    expect(service.status("session-a")).toEqual({ credential: { state: "disconnected" }, availability: { state: "unknown" } });
  });

  it("rejects an already-aborted request before starting a client or transmitting its prompt", async () => {
    const runtime = fixture();
    let starts = 0;
    let creates = 0;
    let sends = 0;
    const service = createCopilotService({
      supervisor: runtime.supervisor,
      createClient: (options) => ({
        client: {
          start: async () => { starts += 1; },
          listModels: async () => [],
          createSession: async () => { creates += 1; return { sendAndWait: async () => { sends += 1; return undefined; }, abort: async () => undefined, disconnect: async () => undefined }; },
          stop: async () => [],
        },
        options,
      }),
      tempDirectory: async () => "temp",
    });
    const controller = new AbortController();
    controller.abort();

    await expect(service.infer({ sessionId: "session-a", modelId: "gpt-5", prompt: "must not transmit", signal: controller.signal })).rejects.toMatchObject({ code: "runtime_cancelled" });
    expect({ starts, creates, sends }).toEqual({ starts: 0, creates: 0, sends: 0 });
  });
});
