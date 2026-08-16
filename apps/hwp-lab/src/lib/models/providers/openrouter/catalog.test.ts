import { describe, expect, it, vi } from "vitest";
import { createOpenRouterCatalog } from "./catalog";
import type { OpenRouterHttp } from "./http";

const textModel = (id: string) => ({
  id,
  name: `Name ${id}`,
  context_length: 8_192,
  architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] },
  pricing: { prompt: "0.01", completion: "0.02" },
});

describe("OpenRouter catalog", () => {
  it("filters to text output, marks only server-confirmed ZDR, and bounds pagination", async () => {
    const calls: URL[] = [];
    const firstPage = Array.from({ length: 249 }, (_, index) => textModel(`text-${index}`));
    const http = {
      request: async (request) => {
        calls.push(request.url);
        const offset = request.url.searchParams.get("offset");
        const zdr = request.url.searchParams.get("zdr");
        if (zdr === "true") return new Response(JSON.stringify({ data: [textModel("text-0")] }));
        if (offset === "0") return new Response(JSON.stringify({ data: [...firstPage, { ...textModel("image-only"), architecture: { input_modalities: ["image"], output_modalities: ["image"] } }] }));
        return new Response(JSON.stringify({ data: [textModel("text-final")] }));
      },
    } satisfies OpenRouterHttp;
    const catalog = createOpenRouterCatalog({ http, now: () => 1000 });

    const models = await catalog.list("session-a", "credential-never-recorded");

    expect(models).toHaveLength(250);
    expect(models[0]).toEqual({
      id: "text-0",
      name: "Name text-0",
      contextWindow: 8192,
      inputModalities: ["text", "image"],
      pricing: { prompt: "0.01", completion: "0.02" },
      zdr: true,
    });
    expect(models.some((model) => model.id === "image-only")).toBe(false);
    expect(calls.map((url) => url.pathname)).toEqual(["/api/v1/models", "/api/v1/models", "/api/v1/models"]);
    expect(calls.map((url) => url.searchParams.get("offset"))).toEqual(["0", "250", "0"]);
    expect(calls[2]?.searchParams.get("zdr")).toBe("true");
  });

  it("uses a five-minute cache and rejects malformed entries after it expires", async () => {
    let now = 1000;
    const request = vi.fn(async () => new Response(JSON.stringify({ data: [textModel("text")] })));
    const catalog = createOpenRouterCatalog({ http: { request }, now: () => now });

    await catalog.list("session-a", "credential-never-recorded");
    await catalog.list("session-a", "credential-never-recorded");
    now += 300_000;
    request.mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "missing-required-shape" }] })));

    await expect(catalog.list("session-a", "credential-never-recorded")).rejects.toMatchObject({ code: "catalog_unavailable" });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("sends bounded free-text q searches and never shares cache entries across query or ZDR inputs", async () => {
    const calls: URL[] = [];
    const http = {
      request: async (request) => {
        calls.push(request.url);
        return new Response(JSON.stringify({ data: [textModel(request.url.searchParams.get("q") ?? "all")] }));
      },
    } satisfies OpenRouterHttp;
    const catalog = createOpenRouterCatalog({ http, now: () => 1000 });

    const first = await catalog.list("session-a", "credential-never-recorded", { search: "gpt-4.1", zdr: true });
    const cached = await catalog.list("session-a", "credential-never-recorded", { search: "gpt-4.1", zdr: true });
    const changedQuery = await catalog.list("session-a", "credential-never-recorded", { search: "claude", zdr: true });
    const changedZdr = await catalog.list("session-a", "credential-never-recorded", { search: "claude" });

    expect(first[0]?.id).toBe("gpt-4.1");
    expect(cached[0]?.id).toBe("gpt-4.1");
    expect(changedQuery[0]?.id).toBe("claude");
    expect(changedZdr[0]?.id).toBe("claude");
    expect(calls.map((url) => ({ q: url.searchParams.get("q"), zdr: url.searchParams.get("zdr") }))).toEqual([
      { q: "gpt-4.1", zdr: "true" },
      { q: "claude", zdr: "true" },
      { q: "claude", zdr: null },
      { q: "claude", zdr: "true" },
    ]);
  });

  it("rejects invalid service-level searches before any upstream request", async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ data: [textModel("unexpected")] })));
    const catalog = createOpenRouterCatalog({ http: { request }, now: () => 1000 });

    await expect(catalog.list("session-a", "credential-never-recorded", { search: "!invalid" })).rejects.toMatchObject({ code: "invalid_request" });

    expect(request).not.toHaveBeenCalled();
  });

  it("explicitly reports a model as unavailable once a fresh catalog no longer contains it", async () => {
    let now = 1000;
    const request = vi.fn(async () => new Response(JSON.stringify({ data: [textModel("current")] })));
    const catalog = createOpenRouterCatalog({ http: { request }, now: () => now });

    await expect(catalog.requireModel("session-a", "credential-never-recorded", "current")).resolves.toEqual(expect.objectContaining({ id: "current" }));
    now += 300_000;

    await expect(catalog.requireModel("session-a", "credential-never-recorded", "removed")).rejects.toMatchObject({ code: "model_unavailable" });
  });
});
