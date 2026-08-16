import { describe, expect, it } from "vitest";
import { createOpenRouterAuth, s256Challenge } from "./auth";

describe("OpenRouter PKCE authorization", () => {
  it("creates the RFC S256 challenge without weakening the verifier", async () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

    await expect(s256Challenge(verifier)).resolves.toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("binds one 256-bit nonce and verifier to its initiating session", async () => {
    let now = 1000;
    let entropy = 3;
    const auth = createOpenRouterAuth({
      now: () => now,
      randomBytes: () => new Uint8Array(32).fill(entropy++),
    });

    const started = await auth.start("session-a", "http://localhost:3000/api/models/openrouter/callback");
    if (started.kind !== "started") throw new Error("expected initial authorization flow");
    const callback = new URL(started.authorizationUrl);

    expect(callback.origin).toBe("https://openrouter.ai");
    expect(callback.pathname).toBe("/auth");
    expect(callback.searchParams.get("callback_url")).toBe(`http://localhost:3000/api/models/openrouter/callback/${started.nonce}`);
    expect(callback.searchParams.get("code_challenge_method")).toBe("S256");
    expect(callback.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await expect(auth.start("session-a", "http://localhost:3000/api/models/openrouter/callback")).resolves.toEqual({ kind: "busy" });

    expect(auth.take("session-b", started.nonce)).toEqual({ kind: "mismatch" });
    expect(auth.take("session-a", started.nonce)).toMatchObject({ kind: "ready" });
    expect(auth.take("session-a", started.nonce)).toEqual({ kind: "replayed" });
    now += 600_000;
    expect(auth.take("session-a", started.nonce)).toEqual({ kind: "missing" });
  });

  it("expires a flow after ten minutes before any exchange can occur", async () => {
    let now = 1000;
    const auth = createOpenRouterAuth({ now: () => now, randomBytes: () => new Uint8Array(32).fill(7) });
    const started = await auth.start("session-a", "http://localhost:3000/api/models/openrouter/callback");
    if (started.kind !== "started") throw new Error("expected authorization flow");

    now += 600_000;

    expect(auth.take("session-a", started.nonce)).toEqual({ kind: "expired" });
    await expect(auth.start("session-a", "http://localhost:3000/api/models/openrouter/callback")).resolves.toMatchObject({ kind: "started" });
  });
});
