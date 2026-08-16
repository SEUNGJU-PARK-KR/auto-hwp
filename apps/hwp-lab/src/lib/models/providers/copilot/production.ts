import type { ProcessSupervisor } from "../../runtime/supervisor";
import { createCopilotService, type CopilotClientFactory } from "./copilot";
import type { BundledCopilotRuntime } from "./runtime";

export type ProductionCopilotDependencies = {
  readonly supervisor: ProcessSupervisor;
  readonly createClient: CopilotClientFactory;
  readonly runtime: BundledCopilotRuntime;
  readonly nodeExecutable: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
};

export function createProductionCopilotService(dependencies: ProductionCopilotDependencies) {
  return createCopilotService({
    supervisor: dependencies.supervisor,
    createClient: dependencies.createClient,
    runtimePath: dependencies.runtime.executablePath,
    loginCommand: { executable: dependencies.nodeExecutable, argv: [dependencies.runtime.loaderPath, "login", "--device-code"] },
    childEnvironment: dependencies.environment,
  });
}
