import { describe, expect, it } from "vitest";
import { createOpenRouterDirectAdapter } from "./direct";
import type { OpenRouterHttp } from "./http";

describe("OpenRouter direct adapter", () => {
  it("sends selected-session non-stream requests with search, citations, and vision content intact", async () => {
    const requests: Array<{ readonly url: URL; readonly body: unknown; readonly signal: AbortSignal | undefined }> = [];
    const http = {
      request: async (request) => {
        requests.push({ url: request.url, body: request.body, signal: request.signal });
        return new Response(JSON.stringify({ choices: [{ message: { content: "[]", annotations: [{ type: "url_citation", url_citation: { url: "https://example.test", title: "source" } }] } }] }));
      },
    } satisfies OpenRouterHttp;
    const adapter = createOpenRouterDirectAdapter(http);
    const controller = new AbortController();

    const result = await adapter.complete({
      key: "credential-never-recorded",
      model: "chosen/model",
      messages: [{ role: "user", content: [{ type: "text", text: "edit" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }],
      webSearch: true,
      signal: controller.signal,
    });

    expect(result.content).toBe("[]");
    expect(result.citations).toEqual([{ url: "https://example.test", title: "source" }]);
    expect(requests[0]?.url.toString()).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(requests[0]?.signal).toBe(controller.signal);
    expect(requests[0]?.body).toEqual({
      model: "chosen/model",
      max_tokens: 4096,
      messages: [{ role: "user", content: [{ type: "text", text: "edit" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }],
      plugins: [{ id: "web" }],
    });
  });

  it("sends the selected model, authentication, features, and AbortSignal before returning the upstream stream", async () => {
    const requests: Array<{ readonly url: URL; readonly headers: Readonly<Record<string, string>>; readonly body: unknown; readonly signal: AbortSignal | undefined }> = [];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: [DONE]\\n\\n"));
        controller.close();
      },
    });
    const http = {
      request: async (request) => {
        requests.push({ url: request.url, headers: request.headers, body: request.body, signal: request.signal });
        return new Response(body);
      },
    } satisfies OpenRouterHttp;
    const adapter = createOpenRouterDirectAdapter(http);
    const controller = new AbortController();

    const stream = await adapter.stream({
      key: "credential-never-recorded",
      model: "chosen/model",
      messages: [{ role: "user", content: [{ type: "text", text: "edit" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }],
      webSearch: true,
      signal: controller.signal,
    });

    await expect(new Response(stream).text()).resolves.toBe("data: [DONE]\\n\\n");
    expect(requests).toEqual([
      {
        url: new URL("https://openrouter.ai/api/v1/chat/completions"),
        headers: {
          Authorization: "Bearer credential-never-recorded",
          "Content-Type": "application/json",
          "HTTP-Referer": "https://github.com/kwakseongjae/auto-hwp",
          "X-Title": "auto-hwp",
        },
        body: {
          model: "chosen/model",
          max_tokens: 4096,
          messages: [{ role: "user", content: [{ type: "text", text: "edit" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }],
          plugins: [{ id: "web" }],
          stream: true,
        },
        signal: controller.signal,
      },
    ]);
  });

  it("passes selected-agent stream bodies and route cancellation to the ky transport", async () => {
    const requests: Array<{ readonly body: unknown; readonly signal: AbortSignal | undefined }> = [];
    const http = {
      request: async (request) => {
        requests.push({ body: request.body, signal: request.signal });
        return new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.close(); } }));
      },
    } satisfies OpenRouterHttp;
    const controller = new AbortController();

    await createOpenRouterDirectAdapter(http).agentStream({
      key: "credential-never-recorded",
      body: { model: "chosen/model", tools: [{ type: "function" }] },
      signal: controller.signal,
    });

    expect(requests).toEqual([{ body: { model: "chosen/model", tools: [{ type: "function" }], stream: true }, signal: controller.signal }]);
  });
});
