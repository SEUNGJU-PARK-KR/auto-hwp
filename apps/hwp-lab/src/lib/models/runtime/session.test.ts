import { describe, expect, it } from "vitest";
import { createSessionStore } from "./session";

describe("bounded loopback sessions", () => {
  it("sets an opaque secret cookie with safe attributes and never serializes secrets", () => {
    let entropy = 7;
    const store = createSessionStore({ now: () => 1_000, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const created = store.create(false);
    store.setOpenRouterKey(created.id, "sk-test-never-public");
    expect(created.cookie).toMatch(/^auto_hwp_model_session=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/api$/);
    expect(store.create(true).cookie).toMatch(/; Secure$/);
    expect(store.publicStatus(created.id)).toEqual({ connectedProviders: ["openrouter"] });
    expect(JSON.stringify(store.publicStatus(created.id))).not.toContain("sk-test-never-public");
  });

  it("rotates, expires after 60 idle minutes, evicts beyond 128, and has no restart persistence", () => {
    let now = 0;
    let byte = 0;
    const options = { now: () => now, randomBytes: () => new Uint8Array(32).fill(byte++) };
    const store = createSessionStore(options);
    const first = store.create(true);
    store.setOpenRouterKey(first.id, "session-secret");
    const rotated = store.rotate(first.id, true);
    expect(rotated?.id).not.toBe(first.id);
    expect(store.get(first.id)).toBeUndefined();
    expect(rotated === undefined ? undefined : store.getOpenRouterKey(rotated.id)).toBe("session-secret");

    now = 3_600_000;
    expect(store.cleanup()).toBe(1);
    expect(rotated === undefined ? undefined : store.get(rotated.id)).toBeUndefined();

    now += 1;
    const oldest = store.create(false).id;
    for (let index = 0; index < 128; index += 1) store.create(false);
    expect(store.get(oldest)).toBeUndefined();
    expect(store.size()).toBe(128);

    expect(createSessionStore(options).size()).toBe(0);
  });

  it("clears an OpenRouter secret before status and rotation, without reviving it after expiry", () => {
    let now = 0;
    let entropy = 20;
    const store = createSessionStore({ now: () => now, randomBytes: () => new Uint8Array(32).fill(entropy++) });
    const created = store.create(false);
    expect(store.setOpenRouterKey(created.id, "secret-never-public")).toBe(true);
    expect(store.getOpenRouterKey(created.id)).toBe("secret-never-public");

    expect(store.clearOpenRouterKey(created.id)).toBe(true);
    expect(store.getOpenRouterKey(created.id)).toBeUndefined();
    expect(store.publicStatus(created.id)).toEqual({ connectedProviders: [] });
    const rotated = store.rotate(created.id, false);
    expect(rotated).toBeDefined();
    expect(rotated === undefined ? undefined : store.getOpenRouterKey(rotated.id)).toBeUndefined();
    expect(store.clearOpenRouterKey("missing-session")).toBe(false);

    now = 3_600_000;
    expect(store.cleanup()).toBe(1);
    expect(rotated === undefined ? undefined : store.clearOpenRouterKey(rotated.id)).toBe(false);
  });

  it("allows distinct lanes but rejects concurrent same-provider lane work", () => {
    const store = createSessionStore({ now: () => 0, randomBytes: () => crypto.getRandomValues(new Uint8Array(32)) });
    const session = store.create(false);
    const auth = store.acquireJob(session.id, "copilot", "auth");
    expect(auth.ok).toBe(true);
    expect(store.acquireJob(session.id, "copilot", "auth")).toEqual({ ok: false, error: "runtime_busy" });
    expect(store.acquireJob(session.id, "copilot", "edit").ok).toBe(true);
    if (auth.ok) auth.release();
    expect(store.acquireJob(session.id, "copilot", "auth").ok).toBe(true);
  });
});
