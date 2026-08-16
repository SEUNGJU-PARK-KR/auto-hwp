import { describe, expect, it } from "vitest";
import { ModelsApiError, parseCatalogResponse } from "./modelsApi";

describe("Models catalog response boundary", () => {
  it("rejects the whole provider catalog when one upstream item is malformed", () => {
    expect(() => parseCatalogResponse("copilot", {
      models: [
        { provider: "copilot", id: "copilot-chat", label: "Copilot Chat", contextWindow: 128000, capabilities: { vision: false, webSearch: false } },
        { provider: "copilot", id: "unexpected-field", label: "Broken", contextWindow: 128000, unexpected: true },
      ],
    })).toThrow(new ModelsApiError("invalid_response"));
  });
});
