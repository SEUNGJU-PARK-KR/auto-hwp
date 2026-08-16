import { describe, expect, it } from "vitest";
import { ModelRuntimeError } from "../../runtime/errors";
import { assertFixedOpenRouterUrl, openRouterEndpoint } from "./http";

describe("OpenRouter fixed endpoint policy", () => {
  it("permits only documented HTTPS API paths", () => {
    expect(openRouterEndpoint("/api/v1/models").toString()).toBe("https://openrouter.ai/api/v1/models");
    expect(() => assertFixedOpenRouterUrl(new URL("https://evil.example/api/v1/models"))).toThrowError(ModelRuntimeError);
    expect(() => assertFixedOpenRouterUrl(new URL("https://openrouter.ai/not-documented"))).toThrowError(ModelRuntimeError);
  });
});
