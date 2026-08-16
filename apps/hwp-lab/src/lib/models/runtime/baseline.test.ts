import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../../app/api/hwp-edit/route";

describe("model runtime boundary baseline", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("preserves the existing malformed JSON route response without consulting credentials", async () => {
    vi.stubEnv("DEMO_AI_MODE", "0");
    vi.stubEnv("OPENROUTER_API_KEY", "baseline-secret-must-not-appear");

    const response = await POST(
      new Request("http://localhost/api/hwp-edit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "요청 본문 JSON 파싱 실패." });
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
