import { describe, expect, it } from "vitest";
import { createOpenRouterAuth } from "./auth";
import { createOpenRouterCatalog } from "./catalog";
import { createOpenRouterDirectAdapter } from "./direct";
import { createOpenRouterHandlers } from "./routes";
import type { OpenRouterHttp } from "./http";
import { createSessionStore } from "../../runtime/session";

function request(path: string, method: "GET" | "POST", cookie?: string): Request {
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers: {
      host: "localhost:3000",
      ...(method === "POST" ? { origin: "http://localhost:3000" } : {}),
      ...(cookie === undefined ? {} : { cookie }),
    },
  });
}

function sessionCookie(response: Response): string {
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (cookie === undefined) throw new Error("missing opaque session cookie");
  return cookie;
}

function nonceFrom(response: Response): string {
  const location = response.headers.get("location");
  if (location === null) throw new Error("missing OpenRouter authorization redirect");
  const callback = new URL(new URL(location).searchParams.get("callback_url") ?? "");
  const nonce = callback.pathname.split("/").at(-1);
  if (nonce === undefined) throw new Error("missing callback nonce");
  return nonce;
}

describe("task 5 manual QA artifact", () => {
  it("drives redacted authorize through disconnect plus replay and expiry failures", async () => {
    let now = 1000;
    let entropy = 30;
    let exchanges = 0;
    const rawCredential = "fake-openrouter-key-never-recorded";
    const store = createSessionStore({ now: () => now, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const auth = createOpenRouterAuth({ now: () => now, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const http = {
      request: async (input) => {
        switch (input.url.pathname) {
          case "/api/v1/auth/keys":
            exchanges += 1;
            return new Response(JSON.stringify({ key: rawCredential }));
          case "/api/v1/models":
            return new Response(JSON.stringify({ data: [{ id: "text-model", name: "Text Model", context_length: 4096, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt: "0" } }] }));
          case "/api/v1/chat/completions":
            if (input.body !== undefined && JSON.stringify(input.body).includes('"stream":true')) {
              const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"[{\\"intent\\":\\"SetParagraphText\\"}]"}}]}\\n\\n'));
                  controller.close();
                },
              });
              return new Response(stream);
            }
            return new Response(JSON.stringify({ choices: [{ message: { content: '[{"intent":"SetParagraphText"}]', annotations: [] } }] }));
          default:
            return new Response(null, { status: 500 });
        }
      },
    } satisfies OpenRouterHttp;
    const catalog = createOpenRouterCatalog({ http, now: () => now });
    const handlers = createOpenRouterHandlers({ sessionStore: store, auth, catalog, http, environment: { nodeEnv: "test", localControl: undefined } });
    const direct = createOpenRouterDirectAdapter(http);

    const connect = await handlers.connect(request("/api/models/openrouter/connect", "POST"));
    const cookie = sessionCookie(connect);
    const nonce = nonceFrom(connect);
    const callback = await handlers.callback(request(`/api/models/openrouter/callback/${nonce}?code=returned-code`, "GET", cookie), nonce);
    const catalogResponse = await handlers.catalog(request("/api/models/openrouter/catalog", "GET", cookie));
    const nonStream = await direct.complete({ key: rawCredential, model: "text-model", messages: [], webSearch: false });
    const stream = await direct.stream({ key: rawCredential, model: "text-model", messages: [], webSearch: false });
    const disconnected = await handlers.disconnect(request("/api/models/openrouter/disconnect", "POST", cookie));
    const replay = await handlers.callback(request(`/api/models/openrouter/callback/${nonce}?code=returned-code`, "GET", cookie), nonce);
    const expiredConnect = await handlers.connect(request("/api/models/openrouter/connect", "POST", cookie));
    const expiredNonce = nonceFrom(expiredConnect);
    now += 600_000;
    const expired = await handlers.callback(request(`/api/models/openrouter/callback/${expiredNonce}?code=returned-code`, "GET", cookie), expiredNonce);

    expect(connect.status).toBe(303);
    expect(connect.headers.get("cache-control")).toBe("no-store");
    expect(callback.headers.get("location")).toBe("http://localhost:3000/models?openrouter=connected");
    expect(catalogResponse.status).toBe(200);
    expect(catalogResponse.headers.get("cache-control")).toBe("no-store");
    expect(nonStream.content).toBe('[{"intent":"SetParagraphText"}]');
    expect(nonStream.citations).toEqual([]);
    await expect(new Response(stream).text()).resolves.toContain("SetParagraphText");
    expect(disconnected.status).toBe(200);
    expect(disconnected.headers.get("cache-control")).toBe("no-store");
    expect(replay.headers.get("location")).toContain("oauth_transaction_replayed");
    expect(expired.headers.get("location")).toContain("oauth_transaction_expired");
    expect(exchanges).toBe(1);
  });
});
