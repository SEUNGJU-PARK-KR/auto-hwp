import { describe, expect, it } from "vitest";
import { checkLocalCapability, guardMutation, noStoreHeaders } from "./guards";

const development = { nodeEnv: "development", localControl: undefined } as const;

describe("loopback runtime guards", () => {
  it.each(["example.com", "localhost.example.com", "127.0.0.2", "[::2]", "localhost@evil.test"])("rejects non-loopback host %s", (host) => {
    expect(checkLocalCapability(host, development)).toEqual({ ok: false, error: "local_control_unavailable" });
  });

  it("requires the production opt-in in addition to loopback", () => {
    expect(checkLocalCapability("localhost:3000", { nodeEnv: "production", localControl: undefined }).ok).toBe(false);
    expect(checkLocalCapability("127.0.0.1:3000", { nodeEnv: "production", localControl: "1" }).ok).toBe(true);
  });

  it.each([undefined, "https://evil.test", "null", "http://localhost:4000"])("rejects a missing or forged Origin: %s", (origin) => {
    const headers = new Headers({ host: "localhost:3000" });
    if (origin !== undefined) headers.set("origin", origin);
    const request = new Request("http://localhost:3000/api/models/session", { method: "POST", headers });
    expect(guardMutation(request, development).ok).toBe(false);
  });

  it("accepts an exact loopback same-origin mutation and emits no-store headers", () => {
    const request = new Request("http://[::1]:3000/api/models/session", {
      method: "POST",
      headers: { host: "[::1]:3000", origin: "http://[::1]:3000" },
    });
    expect(guardMutation(request, development)).toEqual({ ok: true });
    expect(noStoreHeaders().get("cache-control")).toBe("no-store");
  });
});
