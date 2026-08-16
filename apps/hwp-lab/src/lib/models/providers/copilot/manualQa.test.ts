import { describe, expect, it } from "vitest";
import { runCopilotManualQa } from "./manualQa";

describe("Copilot adapter manual QA", () => {
  it("drives a redacted fake CLI and SDK through device login, catalog, terminal Intent, policy denial, and disconnect", async () => {
    const result = await runCopilotManualQa();

    expect(result.happy).toEqual({ deviceInfoExposed: true, catalogCount: 1, terminalIntentCount: 1, disconnected: true });
    expect(result.policyDenial).toEqual({ credentialConnected: true, availability: { state: "denied", reason: "policy" }, modelInvocations: 0, independentOpenRouterCanContinue: true, catalogCount: 0 });
    expect(result.cleanup).toEqual({ temporaryDirectoriesRemoved: 3, liveClients: 0, liveSessions: 0 });
  });
});
