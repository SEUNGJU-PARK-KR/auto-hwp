import { createHash } from "node:crypto";

const FLOW_TTL_MS = 10 * 60 * 1_000;
const OPENROUTER_AUTH_ORIGIN = "https://openrouter.ai";

type Flow = {
  readonly nonce: string;
  readonly verifier: string;
  readonly createdAt: number;
};

export type AuthTake =
  | { readonly kind: "ready"; readonly verifier: string }
  | { readonly kind: "missing" }
  | { readonly kind: "mismatch" }
  | { readonly kind: "expired" }
  | { readonly kind: "replayed" };

export type AuthStart =
  | { readonly kind: "started"; readonly nonce: string; readonly authorizationUrl: string }
  | { readonly kind: "busy" };

export type OpenRouterAuth = {
  start(sessionId: string, callbackBase: string): Promise<AuthStart>;
  take(sessionId: string, nonce: string): AuthTake;
  clear(sessionId: string): void;
};

type AuthOptions = {
  readonly now: () => number;
  readonly randomBytes: () => Uint8Array;
};

function randomToken(randomBytes: () => Uint8Array): string {
  const token = Buffer.from(randomBytes()).toString("base64url");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new RangeError("OpenRouter PKCE entropy source must provide exactly 256 bits");
  return token;
}

function callbackUrl(callbackBase: string, nonce: string): string {
  const parsed = new URL(callbackBase);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new TypeError("callback must use HTTP(S)");
  if (parsed.search !== "" || parsed.hash !== "") throw new TypeError("callback must not carry query or hash data");
  return new URL(`${parsed.pathname.replace(/\/$/, "")}/${nonce}`, parsed.origin).toString();
}

export async function s256Challenge(verifier: string): Promise<string> {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function createOpenRouterAuth(options: AuthOptions): OpenRouterAuth {
  const flows = new Map<string, Flow>();
  const consumed = new Map<string, number>();

  function pruneConsumed(): void {
    for (const [nonce, consumedAt] of consumed) {
      if (options.now() - consumedAt >= FLOW_TTL_MS) consumed.delete(nonce);
    }
  }

  function pruneFlows(): void {
    for (const [sessionId, flow] of flows) {
      if (options.now() - flow.createdAt >= FLOW_TTL_MS) flows.delete(sessionId);
    }
  }

  return {
    async start(sessionId, base) {
      pruneConsumed();
      pruneFlows();
      if (flows.has(sessionId)) return { kind: "busy" };
      const nonce = randomToken(options.randomBytes);
      const verifier = randomToken(options.randomBytes);
      const authorization = new URL("/auth", OPENROUTER_AUTH_ORIGIN);
      authorization.searchParams.set("callback_url", callbackUrl(base, nonce));
      authorization.searchParams.set("code_challenge", await s256Challenge(verifier));
      authorization.searchParams.set("code_challenge_method", "S256");
      flows.set(sessionId, { nonce, verifier, createdAt: options.now() });
      return { kind: "started", nonce, authorizationUrl: authorization.toString() };
    },
    take(sessionId, nonce) {
      pruneConsumed();
      const flow = flows.get(sessionId);
      if (flow === undefined) {
        for (const other of flows.values()) {
          if (other.nonce === nonce) return { kind: "mismatch" };
        }
        if (consumed.has(nonce)) return { kind: "replayed" };
        return { kind: "missing" };
      }
      if (flow.nonce !== nonce) return { kind: "mismatch" };
      flows.delete(sessionId);
      consumed.set(nonce, options.now());
      if (options.now() - flow.createdAt >= FLOW_TTL_MS) return { kind: "expired" };
      return { kind: "ready", verifier: flow.verifier };
    },
    clear(sessionId) {
      flows.delete(sessionId);
    },
  };
}
