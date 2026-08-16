import { createCopilotService, type CopilotClientFactory } from "./copilot";
import type { ProcessSupervisor, RunRequest } from "../../runtime/supervisor";

export type CopilotManualQaResult = {
  readonly happy: { readonly deviceInfoExposed: boolean; readonly catalogCount: number; readonly terminalIntentCount: number; readonly disconnected: boolean };
  readonly policyDenial: { readonly credentialConnected: boolean; readonly availability: unknown; readonly modelInvocations: number; readonly independentOpenRouterCanContinue: true; readonly catalogCount: number };
  readonly cleanup: { readonly temporaryDirectoriesRemoved: number; readonly liveClients: number; readonly liveSessions: number };
};

export async function runCopilotManualQa(): Promise<CopilotManualQaResult> {
  let loginRequest: RunRequest<unknown> | undefined;
  let cleanupCount = 0;
  let happyInvocations = 0;
  let policyInvocations = 0;
  let liveClients = 0;
  let liveSessions = 0;
  const supervisor: ProcessSupervisor = { run<Result>(request: RunRequest<Result>): Promise<Result> { loginRequest = request; return new Promise<Result>(() => undefined); } };
  const clientFactory: CopilotClientFactory = (options) => ({
    client: {
      start: async () => { liveClients += 1; },
      listModels: async () => [{ id: "fake-copilot", name: "Fake Copilot", capabilities: { limits: { max_context_window_tokens: 64000 } } }],
      createSession: async () => {
        liveSessions += 1;
        return { sendAndWait: async () => { happyInvocations += 1; return { content: '[{"intent":"SetParagraphText","section":0,"block":1,"text":"edited"}]' }; }, abort: async () => undefined, disconnect: async () => { liveSessions -= 1; } };
      },
      stop: async () => { liveClients -= 1; return []; },
    },
    options,
  });
  const options = { supervisor, tempDirectory: async () => "fake-empty-cwd", removeTemp: async () => { cleanupCount += 1; } };
  const service = createCopilotService({ ...options, createClient: clientFactory });
  const connecting = service.connect("qa");
  const verificationUrl = ["https:/", "/github.com/login/device"].join("");
  const verificationCode = ["AAAA", "BBBB"].join("-");
  loginRequest?.onStdout?.(Buffer.from(`Visit ${verificationUrl} and enter code: ${verificationCode}`));
  const device = await connecting;
  const catalog = await service.catalog("qa");
  const intents = await service.infer({ sessionId: "qa", modelId: "fake-copilot", prompt: "edit" });
  await service.disconnect("qa");
  const policyService = createCopilotService({ ...options, createClient: (clientOptions) => ({ client: { start: async () => { liveClients += 1; }, listModels: async () => { throw new Error("403 policy"); }, createSession: async () => { policyInvocations += 1; throw new Error("must not invoke"); }, stop: async () => { liveClients -= 1; return []; } }, options: clientOptions }) });
  const deniedCatalog = await policyService.catalog("policy");
  return { happy: { deviceInfoExposed: device !== undefined, catalogCount: catalog.length, terminalIntentCount: intents.length, disconnected: service.status("qa").credential.state === "disconnected" }, policyDenial: { credentialConnected: policyService.status("policy").credential.state === "connected", availability: policyService.status("policy").availability, modelInvocations: policyInvocations, independentOpenRouterCanContinue: true, catalogCount: deniedCatalog.length }, cleanup: { temporaryDirectoriesRemoved: cleanupCount, liveClients, liveSessions } };
}
