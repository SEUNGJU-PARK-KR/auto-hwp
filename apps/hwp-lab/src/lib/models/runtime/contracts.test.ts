import { describe, expect, it } from "vitest";
import {
  JobSchema,
  ProviderStatusSchema,
  PublicErrorSchema,
  PublicModelSchema,
  SelectionSchema,
} from "./schemas";
import { ModelRuntimeError, toPublicError } from "./errors";

describe("public model runtime schemas", () => {
  it("parses independent credential and availability axes", () => {
    expect(
      ProviderStatusSchema.parse({
        provider: "copilot",
        credential: { state: "connected" },
        availability: { state: "denied", reason: "entitlement" },
      }),
    ).toEqual({
      provider: "copilot",
      credential: { state: "connected" },
      availability: { state: "denied", reason: "entitlement" },
    });
  });

  it("rejects unknown keys and open variants at every public boundary", () => {
    expect(() => ProviderStatusSchema.parse({ provider: "other", credential: { state: "connected" }, availability: { state: "available" } })).toThrow();
    expect(() => PublicModelSchema.parse({ provider: "codex", id: "gpt", label: "GPT", contextWindow: 1, secret: "leak" })).toThrow();
    expect(() => SelectionSchema.parse({ provider: "openrouter", modelId: "model", extra: true })).toThrow();
    expect(() => JobSchema.parse({ id: "job", provider: "codex", lane: "edit", state: "unknown" })).toThrow();
    expect(() => PublicErrorSchema.parse({ error: { code: "runtime_failed", message: "failed", detail: "raw" } })).toThrow();
  });

  it("allowlists public errors and discards raw failures", () => {
    const raw = new Error("token=fake-secret C:\\private-user-path");
    expect(toPublicError(raw)).toEqual({ error: { code: "runtime_failed", message: "runtime_failed" } });
    expect(toPublicError(new ModelRuntimeError("runtime_timeout"))).toEqual({ error: { code: "runtime_timeout", message: "runtime_timeout" } });
    expect(JSON.stringify(toPublicError(raw))).not.toContain("fake-secret");
    expect(JSON.stringify(toPublicError(raw))).not.toContain("private-user-path");
  });
});
