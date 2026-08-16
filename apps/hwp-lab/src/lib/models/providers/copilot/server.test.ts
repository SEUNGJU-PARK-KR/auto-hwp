import { describe, expect, it } from "vitest";
import { createProductionCopilotService } from "./production";
import type { ProcessSupervisor, RunRequest } from "../../runtime/supervisor";
import type { CopilotClientFactory } from "./copilot";

describe("production Copilot login command", () => {
  it("launches the resolved app-local loader with Node and forces its documented device-code login flow", async () => {
    let request: RunRequest<unknown> | undefined;
    const supervisor: ProcessSupervisor = { run<Result>(candidate: RunRequest<Result>): Promise<Result> { request = candidate; return new Promise<Result>(() => undefined); } };
    const clients: CopilotClientFactory = (options) => ({ client: { start: async () => undefined, listModels: async () => [], createSession: async () => { throw new Error("not reached"); }, stop: async () => [] }, options });
    const service = createProductionCopilotService({ supervisor, createClient: clients, runtime: { loaderPath: "loader.js", executablePath: "copilot.exe", packageName: "@github/copilot-win32-x64" }, nodeExecutable: "node.exe", environment: { PATH: "safe" } });
    const pending = service.connect("session-a");

    expect(request).toMatchObject({ executable: "node.exe", argv: ["loader.js", "login", "--device-code"], lane: "auth" });
    void pending.catch(() => undefined);
  });
});
