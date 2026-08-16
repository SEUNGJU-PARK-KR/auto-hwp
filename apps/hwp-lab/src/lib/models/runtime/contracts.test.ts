import { describe, expect, it } from "vitest";
import {
  JobSchema,
  ProviderStatusSchema,
  PublicErrorSchema,
  PublicModelSchema,
  SelectionSchema,
} from "./schemas";
import { ModelRuntimeError, toPublicError } from "./errors";

const REQUIRED_PUBLIC_ERROR_CODES = [
  "oauth_transaction_missing",
  "oauth_transaction_mismatch",
  "oauth_transaction_expired",
  "oauth_transaction_replayed",
  "runtime_unavailable",
  "provider_runtime_incompatible",
  "provider_auth_required",
  "provider_auth_failed",
  "provider_subscription_required",
  "provider_policy_blocked",
  "provider_disconnected",
  "catalog_unavailable",
  "model_unavailable",
  "unsupported_capability",
] as const;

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

  it("rejects raw detail when a valid runtime or provider code is supplied", () => {
    expect(() => PublicErrorSchema.parse({ error: { code: "runtime_failed", message: "token=fake-secret C:\\private-user-path" } })).toThrow();
    expect(() => PublicErrorSchema.parse({ error: { code: "provider_auth_failed", message: "token=fake-secret C:\\private-user-path" } })).toThrow();
  });

  it("keeps the existing runtime-unavailable error in the closed public vocabulary", () => {
    expect(PublicErrorSchema.parse({ error: { code: "runtime_unavailable", message: "runtime_unavailable" } })).toEqual({
      error: { code: "runtime_unavailable", message: "runtime_unavailable" },
    });
  });

  it("accepts every required provider error as a generic redacted public error", () => {
    for (const code of REQUIRED_PUBLIC_ERROR_CODES) {
      const parsed = PublicErrorSchema.parse({ error: { code, message: code } });
      expect(toPublicError(new ModelRuntimeError(parsed.error.code))).toEqual({ error: { code, message: code } });
    }
  });
});
