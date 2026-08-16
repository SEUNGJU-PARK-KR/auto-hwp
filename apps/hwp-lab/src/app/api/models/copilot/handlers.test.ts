import { describe, expect, it } from "vitest";
import { createCopilotRouteHandlers, type CopilotRouteService } from "./handlers";
import { checkLocalCapability, guardMutation, noStoreHeaders } from "../../../../lib/models/runtime/guards";
import type { PublicErrorCode } from "../../../../lib/models/runtime/schemas";

const SESSION_A = "a".repeat(43);
const SESSION_B = "b".repeat(43);
const testEnvironment = { nodeEnv: "test", localControl: undefined } as const;

function apiError(code: PublicErrorCode, status: number): Response {
  return Response.json({ error: { code, message: code } }, { status, headers: noStoreHeaders() });
}

function noStoreJson(value: unknown, cookie?: string): Response {
  const headers = noStoreHeaders();
  if (cookie !== undefined) headers.set("set-cookie", cookie);
  return Response.json(value, { headers });
}

function readAllowed(candidate: Request): Response | undefined {
  const result = checkLocalCapability(candidate.headers.get("host"), testEnvironment);
  return result.ok ? undefined : apiError(result.error, 403);
}

function mutationAllowed(candidate: Request): Response | undefined {
  const result = guardMutation(candidate, testEnvironment);
  return result.ok ? undefined : apiError(result.error, 403);
}

function request(path: string, method: "GET" | "POST", sessionId?: string, origin = true): Request {
  const headers = new Headers({ host: "localhost:3000" });
  if (method === "POST" && origin) headers.set("origin", "http://localhost:3000");
  if (sessionId !== undefined) headers.set("cookie", `auto_hwp_model_session=${sessionId}`);
  return new Request(`http://localhost:3000${path}`, { method, headers });
}

function testHandlers() {
  let disconnected = false;
  const service: CopilotRouteService = {
    async connect() { return { verificationUrl: "https://github.com/login/device", userCode: "ABCD-EFGH" }; },
    status(sessionId) {
      return sessionId === SESSION_A
        ? { credential: { state: "connected", source: "stored_oauth" }, availability: { state: "available" } }
        : { credential: { state: "disconnected" }, availability: { state: "unknown" } };
    },
    async catalog() { return [{ provider: "copilot", id: "gpt-test", label: "GPT Test", contextWindow: 128, capabilities: { vision: false, webSearch: false } }]; },
    async disconnect() { disconnected = true; },
  };
  const handlers = createCopilotRouteHandlers({
    service: () => service,
    mutationAllowed,
    readAllowed,
    sessionFor: (candidate, create) => {
      const cookie = candidate.headers.get("cookie");
      if (cookie?.includes(SESSION_A)) return { id: SESSION_A, cookie: undefined };
      if (cookie?.includes(SESSION_B)) return { id: SESSION_B, cookie: undefined };
      return create ? { id: SESSION_A, cookie: `auto_hwp_model_session=${SESSION_A}; HttpOnly; SameSite=Lax; Path=/api` } : undefined;
    },
    apiError,
    noStoreJson,
  });
  return { handlers, disconnected: () => disconnected };
}

describe("Copilot route handlers", () => {
  it("rejects a non-loopback connect Request without invoking the session-bound service", async () => {
    const { handlers } = testHandlers();
    const response = await handlers.connect(new Request("http://example.test/api/models/copilot/connect", { method: "POST", headers: { host: "example.test", origin: "http://example.test" } }));

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: { code: "local_control_unavailable", message: "local_control_unavailable" } });
  });

  it("requires same-origin connect and exposes device data only in its initiating session", async () => {
    const { handlers } = testHandlers();
    const rejected = await handlers.connect(request("/api/models/copilot/connect", "POST", undefined, false));
    const connected = await handlers.connect(request("/api/models/copilot/connect", "POST"));
    const otherSession = await handlers.status(request("/api/models/copilot/status", "GET", SESSION_B));

    expect(rejected.status).toBe(403);
    expect(connected.headers.get("cache-control")).toBe("no-store");
    expect(connected.headers.get("set-cookie")).toContain("HttpOnly");
    await expect(connected.json()).resolves.toEqual({ device: { verificationUrl: "https://github.com/login/device", userCode: "ABCD-EFGH" } });
    expect(await otherSession.text()).not.toContain("device");
    expect(otherSession.headers.get("cache-control")).toBe("no-store");
  });

  it("serves session-bound status and catalog then disconnects through no-store responses", async () => {
    const { handlers, disconnected } = testHandlers();
    const status = await handlers.status(request("/api/models/copilot/status", "GET", SESSION_A));
    const catalog = await handlers.catalog(request("/api/models/copilot/catalog", "GET", SESSION_A));
    const disconnect = await handlers.disconnect(request("/api/models/copilot/disconnect", "POST", SESSION_A));

    await expect(status.json()).resolves.toEqual({ credential: { state: "connected", source: "stored_oauth" }, availability: { state: "available" } });
    await expect(catalog.json()).resolves.toEqual({ models: [{ provider: "copilot", id: "gpt-test", label: "GPT Test", contextWindow: 128, capabilities: { vision: false, webSearch: false } }] });
    await expect(disconnect.json()).resolves.toEqual({ disconnected: true, globalRevocation: "Use GitHub or Copilot account settings to revoke global credentials." });
    expect(disconnected()).toBe(true);
    expect(disconnect.headers.get("cache-control")).toBe("no-store");
  });
});
