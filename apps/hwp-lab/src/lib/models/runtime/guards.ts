import type { PublicErrorCode } from "./schemas";

export type LocalControlEnvironment = {
  readonly nodeEnv: "development" | "production" | "test";
  readonly localControl: string | undefined;
};

export type GuardResult = { readonly ok: true } | { readonly ok: false; readonly error: PublicErrorCode };

function parseHost(host: string): URL | undefined {
  try {
    const parsed = new URL(`http://${host}`);
    if (parsed.username !== "" || parsed.password !== "" || parsed.pathname !== "/") return undefined;
    return parsed;
  } catch (error) {
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

function isExactLoopback(host: string): boolean {
  const parsed = parseHost(host);
  if (parsed === undefined) return false;
  return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
}

export function checkLocalCapability(host: string | null, environment: LocalControlEnvironment): GuardResult {
  if (host === null || !isExactLoopback(host)) return { ok: false, error: "local_control_unavailable" };
  switch (environment.nodeEnv) {
    case "development":
    case "test":
      return { ok: true };
    case "production":
      return environment.localControl === "1" ? { ok: true } : { ok: false, error: "local_control_unavailable" };
    default:
      return { ok: false, error: "local_control_unavailable" };
  }
}

function requestMatchesLoopbackHost(request: Request, host: string): boolean {
  try {
    const requestUrl = new URL(request.url);
    const hostUrl = parseHost(host);
    return (
      hostUrl !== undefined &&
      isExactLoopback(requestUrl.host) &&
      requestUrl.hostname.toLowerCase() === hostUrl.hostname.toLowerCase() &&
      requestUrl.port === hostUrl.port
    );
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

export function guardRead(request: Request, environment: LocalControlEnvironment): GuardResult {
  const host = request.headers.get("host");
  const capability = checkLocalCapability(host, environment);
  if (!capability.ok) return capability;
  return host !== null && requestMatchesLoopbackHost(request, host) ? { ok: true } : { ok: false, error: "local_control_unavailable" };
}

export function guardMutation(request: Request, environment: LocalControlEnvironment): GuardResult {
  const host = request.headers.get("host");
  const capability = guardRead(request, environment);
  if (!capability.ok) return capability;
  const origin = request.headers.get("origin");
  if (origin === null || host === null) return { ok: false, error: "origin_forbidden" };

  try {
    const requestUrl = new URL(request.url);
    const originUrl = new URL(origin);
    const isSame =
      originUrl.username === "" &&
      originUrl.password === "" &&
      originUrl.pathname === "/" &&
      originUrl.search === "" &&
      originUrl.hash === "" &&
      originUrl.protocol === requestUrl.protocol &&
      originUrl.host.toLowerCase() === host.toLowerCase() &&
      requestUrl.host.toLowerCase() === host.toLowerCase();
    return isSame ? { ok: true } : { ok: false, error: "origin_forbidden" };
  } catch (error) {
    if (error instanceof TypeError) return { ok: false, error: "origin_forbidden" };
    throw error;
  }
}

export function noStoreHeaders(): Headers {
  return new Headers({ "cache-control": "no-store" });
}
