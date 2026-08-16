import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/models/runtime/session", () => import("../../../../lib/models/runtime/session"));
vi.mock("@/lib/models/runtime/guards", () => import("../../../../lib/models/runtime/guards"));
vi.mock("@/lib/models/runtime/errors", () => import("../../../../lib/models/runtime/errors"));

import { apiError } from "./http";

describe("Copilot HTTP errors", () => {
  it("preserves the stable session-missing error instead of reporting a runtime failure", async () => {
    const response = apiError("session_missing", 401);

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ error: { code: "session_missing", message: "session_missing" } });
  });
});
