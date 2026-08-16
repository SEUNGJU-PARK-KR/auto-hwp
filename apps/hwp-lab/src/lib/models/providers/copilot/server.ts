import "server-only";
import { createNodeProcessSupervisor } from "../../runtime/nodeSupervisor";
import { createProductionCopilotService } from "./production";
import { resolveCurrentBundledCopilotRuntime } from "./runtime";
import { createSdkCopilotClient } from "./sdk";

export type CopilotService = ReturnType<typeof createProductionCopilotService>;

declare global { var autoHwpCopilotService: CopilotService | undefined; }

export function getCopilotService(): CopilotService {
  const runtime = resolveCurrentBundledCopilotRuntime();
  globalThis.autoHwpCopilotService ??= createProductionCopilotService({ supervisor: createNodeProcessSupervisor(), createClient: createSdkCopilotClient, runtime, nodeExecutable: process.execPath, environment: process.env });
  return globalThis.autoHwpCopilotService;
}
