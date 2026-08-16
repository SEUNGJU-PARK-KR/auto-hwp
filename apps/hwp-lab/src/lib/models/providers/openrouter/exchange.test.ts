import { describe, expect, it } from "vitest";
import { exchangeOpenRouterKey } from "./exchange";
import type { OpenRouterHttp } from "./http";

class TimeoutFailure extends Error {
  readonly name = "TimeoutError";
}

describe("OpenRouter key exchange", () => {
  it("uses only the fixed HTTPS key endpoint and redacts malformed or forbidden responses", async () => {
    const requests: URL[] = [];
    const http = {
      request: async (request) => {
        requests.push(request.url);
        return new Response(JSON.stringify({ raw_token: "must-not-leak" }), { status: 403 });
      },
    } satisfies OpenRouterHttp;

    await expect(exchangeOpenRouterKey(http, "returned-code", "verifier")).rejects.toMatchObject({ code: "provider_auth_failed" });
    expect(requests.map((url) => url.toString())).toEqual(["https://openrouter.ai/api/v1/auth/keys"]);
  });

  it("maps timeout and explicit cancellation without parsing an upstream body", async () => {
    const timeout = { request: async () => Promise.reject(new TimeoutFailure("late")) } satisfies OpenRouterHttp;
    const cancelled = new AbortController();
    cancelled.abort();
    const cancellation = { request: async () => Promise.reject(new Error("cancelled upstream")) } satisfies OpenRouterHttp;

    await expect(exchangeOpenRouterKey(timeout, "code", "verifier")).rejects.toMatchObject({ code: "runtime_timeout" });
    await expect(exchangeOpenRouterKey(cancellation, "code", "verifier", cancelled.signal)).rejects.toMatchObject({ code: "runtime_cancelled" });
  });
});
