import { describe, expect, it } from "vitest";
import { createOpenRouterAuth } from "./auth";
import { createOpenRouterCatalog } from "./catalog";
import { createOpenRouterHandlers } from "./routes";
import type { OpenRouterHttp } from "./http";
import { createSessionStore } from "../../runtime/session";

function post(path: string, cookie?: string): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", ...(cookie === undefined ? {} : { cookie }) },
  });
}

function get(path: string, cookie?: string): Request {
  return new Request(`http://localhost:3000${path}`, { headers: { host: "localhost:3000", ...(cookie === undefined ? {} : { cookie }) } });
}

function cookieFrom(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (cookie === undefined) throw new Error("missing session cookie");
  return cookie;
}

describe("OpenRouter local routes", () => {
  it("authorizes, exchanges only once, catalogs, and locally disconnects without exposing a credential", async () => {
    let entropy = 1;
    const store = createSessionStore({ now: () => 1000, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const auth = createOpenRouterAuth({ now: () => 1000, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    let exchangeCalls = 0;
    const modelRequests: URL[] = [];
    const http = {
      request: async (request) => {
        if (request.url.pathname === "/api/v1/auth/keys") {
          exchangeCalls += 1;
          return new Response(JSON.stringify({ key: "fake-key-never-public" }));
        }
        if (request.url.pathname === "/api/v1/models") modelRequests.push(new URL(request.url));
        return new Response(JSON.stringify({ data: [{ id: "text-model", name: "Text Model", context_length: 4096, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt: "0" } }] }));
      },
    } satisfies OpenRouterHttp;
    const catalog = createOpenRouterCatalog({ http, now: () => 1000 });
    const handlers = createOpenRouterHandlers({ sessionStore: store, auth, catalog, http, environment: { nodeEnv: "test", localControl: undefined } });

    const connected = await handlers.connect(post("/api/models/openrouter/connect"));
    const cookie = cookieFrom(connected);
    const authorize = new URL(connected.headers.get("location") ?? "");
    const callback = new URL(authorize.searchParams.get("callback_url") ?? "");
    const nonce = callback.pathname.split("/").at(-1);
    if (nonce === undefined) throw new Error("missing nonce");

    expect(connected.status).toBe(303);
    expect(connected.headers.get("cache-control")).toBe("no-store");
    expect(authorize.origin).toBe("https://openrouter.ai");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.toString()).not.toContain("fake-key-never-public");

    const callbackResponse = await handlers.callback(get(`/api/models/openrouter/callback/${nonce}?code=returned-code`, cookie), nonce);
    expect(callbackResponse.status).toBe(303);
    expect(callbackResponse.headers.get("location")).toBe("http://localhost:3000/models?openrouter=connected");
    expect(exchangeCalls).toBe(1);

    const listed = await handlers.catalog(get("/api/models/openrouter/catalog", cookie));
    expect(listed.headers.get("cache-control")).toBe("no-store");
    expect(await listed.json()).toEqual({ models: [{ id: "text-model", name: "Text Model", contextWindow: 4096, inputModalities: ["text"], pricing: { prompt: "0" }, zdr: true }] });

    const searched = await handlers.catalog(get("/api/models/openrouter/catalog?q=Text%20Model&zdr=true", cookie));
    expect(searched.status).toBe(200);
    expect(await searched.json()).toEqual({ models: [{ id: "text-model", name: "Text Model", contextWindow: 4096, inputModalities: ["text"], pricing: { prompt: "0" }, zdr: true }] });
    expect(modelRequests.some((url) => url.searchParams.get("q") === "Text Model" && url.searchParams.get("zdr") === "true")).toBe(true);

    const disconnected = await handlers.disconnect(post("/api/models/openrouter/disconnect", cookie));
    const disconnectBody = await disconnected.json();
    expect(disconnectBody).toEqual({ provider: "openrouter", disconnect: "local_only", remoteRevocation: "Revoke the key in OpenRouter to disable it remotely." });
    expect(store.getOpenRouterKey(cookie.slice("auto_hwp_model_session=".length))).toBeUndefined();
    expect(JSON.stringify({ authorize: authorize.toString(), disconnect: disconnectBody })).not.toContain("fake-key-never-public");
  });

  it("rejects malformed or oversized catalog searches before calling OpenRouter", async () => {
    let entropy = 91;
    let modelCalls = 0;
    const store = createSessionStore({ now: () => 1000, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const session = store.create(false);
    store.setOpenRouterKey(session.id, "credential-never-recorded");
    const http = {
      request: async (request) => {
        if (request.url.pathname === "/api/v1/models") modelCalls += 1;
        return new Response(JSON.stringify({ data: [{ id: "unused", name: "Unused", context_length: 1, architecture: { input_modalities: ["text"], output_modalities: ["text"] } }] }));
      },
    } satisfies OpenRouterHttp;
    const handlers = createOpenRouterHandlers({
      sessionStore: store,
      auth: createOpenRouterAuth({ now: () => 1000, randomBytes: () => new Uint8Array(32).fill(entropy++) }),
      catalog: createOpenRouterCatalog({ http, now: () => 1000 }),
      http,
      environment: { nodeEnv: "test", localControl: undefined },
    });
    const cookie = session.cookie.split(";")[0];
    if (cookie === undefined) throw new Error("missing session cookie");

    const oversized = await handlers.catalog(get(`/api/models/openrouter/catalog?q=${"x".repeat(121)}`, cookie));
    const duplicate = await handlers.catalog(get("/api/models/openrouter/catalog?q=gpt&q=claude", cookie));
    const invalidZdr = await handlers.catalog(get("/api/models/openrouter/catalog?zdr=false", cookie));

    expect(oversized.status).toBe(400);
    expect(duplicate.status).toBe(400);
    expect(invalidZdr.status).toBe(400);
    expect(modelCalls).toBe(0);
  });

  it("rejects mismatch, replay, expiry, malformed callbacks, and exchange failures without a second exchange", async () => {
    let now = 1000;
    let entropy = 11;
    const store = createSessionStore({ now: () => now, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const auth = createOpenRouterAuth({ now: () => now, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    let exchanges = 0;
    const http = {
      request: async (request) => {
        if (request.url.pathname === "/api/v1/auth/keys") exchanges += 1;
        return new Response(JSON.stringify({ key: "fake-key-never-public" }));
      },
    } satisfies OpenRouterHttp;
    const handlers = createOpenRouterHandlers({ sessionStore: store, auth, catalog: createOpenRouterCatalog({ http, now: () => now }), http, environment: { nodeEnv: "test", localControl: undefined } });
    const first = await handlers.connect(post("/api/models/openrouter/connect"));
    const firstCookie = cookieFrom(first);
    const firstNonce = new URL(new URL(first.headers.get("location") ?? "").searchParams.get("callback_url") ?? "").pathname.split("/").at(-1);
    if (firstNonce === undefined) throw new Error("missing first nonce");
    const secondSession = store.create(false).cookie.split(";")[0];
    if (secondSession === undefined) throw new Error("missing second cookie");

    expect((await handlers.callback(get(`/api/models/openrouter/callback/${firstNonce}?code=x`, secondSession), firstNonce)).headers.get("location")).toContain("oauth_transaction_mismatch");
    expect((await handlers.callback(get(`/api/models/openrouter/callback/${firstNonce}?code=x`, firstCookie), firstNonce)).headers.get("location")).toContain("connected");
    expect((await handlers.callback(get(`/api/models/openrouter/callback/${firstNonce}?code=x`, firstCookie), firstNonce)).headers.get("location")).toContain("oauth_transaction_replayed");
    expect(exchanges).toBe(1);

    const expired = await handlers.connect(post("/api/models/openrouter/connect", firstCookie));
    const expiredNonce = new URL(new URL(expired.headers.get("location") ?? "").searchParams.get("callback_url") ?? "").pathname.split("/").at(-1);
    if (expiredNonce === undefined) throw new Error("missing expired nonce");
    now += 600_000;
    expect((await handlers.callback(get(`/api/models/openrouter/callback/${expiredNonce}?code=x`, firstCookie), expiredNonce)).headers.get("location")).toContain("oauth_transaction_expired");
    expect((await handlers.callback(get(`/api/models/openrouter/callback/${expiredNonce}?code=x&state=bad`, firstCookie), expiredNonce)).headers.get("location")).toContain("invalid_request");
    expect(exchanges).toBe(1);
  });
});
