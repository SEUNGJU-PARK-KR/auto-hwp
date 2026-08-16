import { describe, expect, it } from "vitest";
import { createSessionStore } from "../../runtime/session";
import type { CodexService } from "./service";
import { createCodexHandlers } from "./routes";

function request(path: string, method: "GET" | "POST", cookie?: string, origin = "http://localhost:3000"): Request {
  const headers = new Headers({ host: "localhost:3000" });
  if (method === "POST") headers.set("origin", origin);
  if (cookie !== undefined) headers.set("cookie", cookie);
  return new Request(`http://localhost:3000${path}`, { method, headers });
}

describe("Codex control routes", () => {
  it("rejects non-loopback or cross-origin mutations before calling the CLI service", async () => {
    let calls = 0;
    const service: CodexService = {
      login: async () => {
        calls += 1;
      },
      status: async () => ({ connected: false }),
      logout: async () => undefined,
      catalog: async () => [],
      execute: async () => [],
    };
    const handlers = createCodexHandlers({ sessions: createSessionStore({ now: () => 0, randomBytes: () => new Uint8Array(32).fill(1) }), serviceForSession: async () => service, environment: { nodeEnv: "test", localControl: undefined } });

    const response = await handlers.login(request("/api/models/codex/login", "POST", undefined, "http://example.test"));

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(calls).toBe(0);
  });

  it("uses an opaque session with no-store responses for isolated login, status, catalog, and logout", async () => {
    const events: string[] = [];
    const service: CodexService = {
      login: async () => {
        events.push("login");
      },
      status: async () => ({ connected: true }),
      catalog: async () => [{ provider: "codex", id: "gpt-test", label: "GPT Test", contextWindow: 128000, capabilities: { vision: false, webSearch: false } }],
      logout: async () => {
        events.push("logout");
      },
      execute: async () => [],
    };
    const handlers = createCodexHandlers({ sessions: createSessionStore({ now: () => 0, randomBytes: () => new Uint8Array(32).fill(2) }), serviceForSession: async () => service, environment: { nodeEnv: "test", localControl: undefined } });

    const login = await handlers.login(request("/api/models/codex/login", "POST"));
    const cookie = login.headers.get("set-cookie");
    const status = await handlers.status(request("/api/models/codex/status", "GET", cookie ?? undefined));
    const catalog = await handlers.catalog(request("/api/models/codex/catalog", "GET", cookie ?? undefined));
    const logout = await handlers.logout(request("/api/models/codex/logout", "POST", cookie ?? undefined));

    expect(cookie).toMatch(/^auto_hwp_model_session=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/api$/);
    expect([login, status, catalog, logout].every((response) => response.headers.get("cache-control") === "no-store")).toBe(true);
    await expect(catalog.json()).resolves.toEqual({ models: [{ provider: "codex", id: "gpt-test", label: "GPT Test", contextWindow: 128000, capabilities: { vision: false, webSearch: false } }] });
    expect(events).toEqual(["login", "logout"]);
  });

  it("keeps two opaque browser sessions on different service instances through production handler wiring", async () => {
    let counter = 2;
    const seen = new Map<string, string[]>();
    const sessions = createSessionStore({
      now: () => 0,
      randomBytes: () => {
        counter += 1;
        return new Uint8Array(32).fill(counter);
      },
    });
    const handlers = createCodexHandlers({
      sessions,
      serviceForSession: async (id) => ({
        login: async () => {
          const events = seen.get(id) ?? [];
          events.push("login");
          seen.set(id, events);
        },
        status: async () => ({ connected: (seen.get(id) ?? []).includes("login") }),
        catalog: async () => [],
        logout: async () => {
          const events = seen.get(id) ?? [];
          events.push("logout");
          seen.set(id, events);
        },
        execute: async () => [],
      }),
      environment: { nodeEnv: "test", localControl: undefined },
    });

    const aLogin = await handlers.login(request("/api/models/codex/login", "POST"));
    const bLogin = await handlers.login(request("/api/models/codex/login", "POST"));
    const aCookie = aLogin.headers.get("set-cookie") ?? "";
    const bCookie = bLogin.headers.get("set-cookie") ?? "";
    const aStatus = await handlers.status(request("/api/models/codex/status", "GET", aCookie));
    const bLogout = await handlers.logout(request("/api/models/codex/logout", "POST", bCookie));
    const aAfter = await handlers.status(request("/api/models/codex/status", "GET", aCookie));

    expect(aStatus.status).toBe(200);
    expect(bLogout.status).toBe(200);
    await expect(aAfter.json()).resolves.toEqual({ provider: "codex", credential: "connected" });
    expect([...seen.values()].map((events) => events.join(",")).sort()).toEqual(["login", "login,logout"]);
  });
});
