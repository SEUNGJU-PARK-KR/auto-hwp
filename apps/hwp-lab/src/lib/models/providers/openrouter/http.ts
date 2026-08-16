import ky from "ky";
import { ModelRuntimeError } from "../../runtime/errors";

const OPENROUTER_ORIGIN = "https://openrouter.ai";
const ALLOWED_PATHS = new Set(["/api/v1/auth/keys", "/api/v1/models", "/api/v1/chat/completions"]);

export type OpenRouterRequest = {
  readonly url: URL;
  readonly method: "GET" | "POST";
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
};

export interface OpenRouterHttp {
  request(request: OpenRouterRequest): Promise<Response>;
}

export function openRouterEndpoint(path: "/api/v1/auth/keys" | "/api/v1/models" | "/api/v1/chat/completions"): URL {
  return new URL(path, OPENROUTER_ORIGIN);
}

export function assertFixedOpenRouterUrl(url: URL): void {
  if (url.origin !== OPENROUTER_ORIGIN || !ALLOWED_PATHS.has(url.pathname)) throw new ModelRuntimeError("invalid_request");
}

export function createKyOpenRouterHttp(): OpenRouterHttp {
  const client = ky.create({ retry: 0, timeout: 25_000, throwHttpErrors: false });
  return {
    async request(request) {
      assertFixedOpenRouterUrl(request.url);
      if (request.body === undefined) return client(request.url, { method: request.method, headers: request.headers, signal: request.signal });
      return client(request.url, { method: request.method, headers: request.headers, json: request.body, signal: request.signal });
    },
  };
}
