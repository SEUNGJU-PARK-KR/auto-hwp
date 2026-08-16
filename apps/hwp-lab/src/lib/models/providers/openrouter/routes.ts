import { checkLocalCapability, guardMutation, noStoreHeaders, type LocalControlEnvironment } from "../../runtime/guards";
import { ModelRuntimeError, toPublicError } from "../../runtime/errors";
import { readSessionCookie, type CreatedSession, type SessionStore } from "../../runtime/session";
import { createOpenRouterAuth, type OpenRouterAuth } from "./auth";
import { CatalogSearchSchema, type CatalogListOptions, type OpenRouterCatalog } from "./catalog";
import { exchangeOpenRouterKey } from "./exchange";
import { type OpenRouterHttp } from "./http";

type HandlerDependencies = {
  readonly sessionStore: SessionStore;
  readonly auth: OpenRouterAuth;
  readonly catalog: OpenRouterCatalog;
  readonly http: OpenRouterHttp;
  readonly environment: LocalControlEnvironment;
};

export type OpenRouterHandlers = {
  connect(request: Request): Promise<Response>;
  callback(request: Request, nonce: string): Promise<Response>;
  catalog(request: Request): Promise<Response>;
  disconnect(request: Request): Promise<Response>;
};

function jsonError(error: unknown, status = 400): Response {
  return Response.json(toPublicError(error), { status, headers: noStoreHeaders() });
}

function redirect(request: Request, status: string): Response {
  const host = request.headers.get("host");
  if (host === null) return jsonError(new ModelRuntimeError("local_control_unavailable"), 404);
  const requestUrl = new URL(request.url);
  const location = new URL("/models", `${requestUrl.protocol}//${host}`);
  location.searchParams.set("openrouter", status);
  return new Response(null, { status: 303, headers: { location: location.toString(), "cache-control": "no-store" } });
}

function existingSession(request: Request, store: SessionStore): string | undefined {
  const id = readSessionCookie(request.headers.get("cookie"));
  return id === undefined || store.get(id) === undefined ? undefined : id;
}

function sessionForConnect(request: Request, store: SessionStore): { readonly id: string; readonly created?: CreatedSession } {
  const id = existingSession(request, store);
  if (id !== undefined) return { id };
  const created = store.create(new URL(request.url).protocol === "https:");
  return { id: created.id, created };
}

function callbackBase(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (host === null || url.host.toLowerCase() !== host.toLowerCase()) throw new ModelRuntimeError("invalid_request");
  return new URL("/api/models/openrouter/callback", url.origin).toString();
}

function callbackCode(request: Request): string | undefined {
  const entries = [...new URL(request.url).searchParams.entries()];
  const first = entries[0];
  if (entries.length !== 1 || first === undefined || first[0] !== "code") return undefined;
  const code = first[1].trim();
  return code.length > 0 && code.length <= 2048 ? code : undefined;
}

function transactionStatus(taken: ReturnType<OpenRouterAuth["take"]>): string | undefined {
  switch (taken.kind) {
    case "ready":
      return undefined;
    case "missing":
      return "oauth_transaction_missing";
    case "mismatch":
      return "oauth_transaction_mismatch";
    case "expired":
      return "oauth_transaction_expired";
    case "replayed":
      return "oauth_transaction_replayed";
  }
}

function mutationError(request: Request, environment: LocalControlEnvironment): Response | undefined {
  const guarded = guardMutation(request, environment);
  return guarded.ok ? undefined : jsonError(new ModelRuntimeError(guarded.error), guarded.error === "origin_forbidden" ? 403 : 404);
}

function catalogOptions(request: Request): CatalogListOptions | undefined {
  const params = new URL(request.url).searchParams;
  for (const key of params.keys()) {
    if (key !== "q" && key !== "zdr") return undefined;
  }
  const searches = params.getAll("q");
  const zdrValues = params.getAll("zdr");
  if (searches.length > 1 || zdrValues.length > 1) return undefined;
  const search = searches[0] === undefined ? undefined : CatalogSearchSchema.safeParse(searches[0]);
  if (search !== undefined && !search.success) return undefined;
  if (zdrValues[0] !== undefined && zdrValues[0] !== "true") return undefined;
  return { ...(search === undefined ? {} : { search: search.data }), ...(zdrValues[0] === "true" ? { zdr: true } : {}), signal: request.signal };
}

export function createOpenRouterHandlers(dependencies: HandlerDependencies): OpenRouterHandlers {
  return {
    async connect(request) {
      const guarded = mutationError(request, dependencies.environment);
      if (guarded !== undefined) return guarded;
      const session = sessionForConnect(request, dependencies.sessionStore);
      const lease = dependencies.sessionStore.acquireJob(session.id, "openrouter", "auth");
      if (!lease.ok) return jsonError(new ModelRuntimeError(lease.error), 409);
      try {
        const started = await dependencies.auth.start(session.id, callbackBase(request));
        if (started.kind === "busy") return jsonError(new ModelRuntimeError("runtime_busy"), 409);
        const response = new Response(null, { status: 303, headers: { location: started.authorizationUrl, "cache-control": "no-store" } });
        if (session.created !== undefined) response.headers.append("set-cookie", session.created.cookie);
        return response;
      } catch (error) {
        if (error instanceof ModelRuntimeError) return jsonError(error);
        return jsonError(new ModelRuntimeError("runtime_failed"));
      } finally {
        lease.release();
      }
    },
    async callback(request, nonce) {
      const local = checkLocalCapability(request.headers.get("host"), dependencies.environment);
      if (!local.ok) return redirect(request, local.error);
      const sessionId = existingSession(request, dependencies.sessionStore);
      if (sessionId === undefined) return redirect(request, "session_missing");
      const code = callbackCode(request);
      if (code === undefined || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) return redirect(request, "invalid_request");
      const taken = dependencies.auth.take(sessionId, nonce);
      if (taken.kind !== "ready") return redirect(request, transactionStatus(taken) ?? "oauth_transaction_missing");
      const lease = dependencies.sessionStore.acquireJob(sessionId, "openrouter", "auth");
      if (!lease.ok) return redirect(request, lease.error);
      try {
        const key = await exchangeOpenRouterKey(dependencies.http, code, taken.verifier, request.signal);
        if (!dependencies.sessionStore.setOpenRouterKey(sessionId, key)) return redirect(request, "session_missing");
        dependencies.catalog.invalidate(sessionId);
        return redirect(request, "connected");
      } catch (error) {
        return redirect(request, error instanceof ModelRuntimeError ? error.code : "runtime_failed");
      } finally {
        lease.release();
      }
    },
    async catalog(request) {
      const local = checkLocalCapability(request.headers.get("host"), dependencies.environment);
      if (!local.ok) return jsonError(new ModelRuntimeError(local.error), 404);
      const sessionId = existingSession(request, dependencies.sessionStore);
      if (sessionId === undefined) return jsonError(new ModelRuntimeError("session_missing"), 401);
      const key = dependencies.sessionStore.getOpenRouterKey(sessionId);
      if (key === undefined) return jsonError(new ModelRuntimeError("provider_disconnected"), 409);
      const options = catalogOptions(request);
      if (options === undefined) return jsonError(new ModelRuntimeError("invalid_request"));
      try {
        return Response.json({ models: await dependencies.catalog.list(sessionId, key, options) }, { headers: noStoreHeaders() });
      } catch (error) {
        if (error instanceof ModelRuntimeError) return jsonError(error, 502);
        return jsonError(new ModelRuntimeError("runtime_failed"), 502);
      }
    },
    async disconnect(request) {
      const guarded = mutationError(request, dependencies.environment);
      if (guarded !== undefined) return guarded;
      const sessionId = existingSession(request, dependencies.sessionStore);
      if (sessionId === undefined) return jsonError(new ModelRuntimeError("session_missing"), 401);
      if (!dependencies.sessionStore.clearOpenRouterKey(sessionId)) return jsonError(new ModelRuntimeError("session_missing"), 401);
      dependencies.auth.clear(sessionId);
      dependencies.catalog.invalidate(sessionId);
      return Response.json(
        { provider: "openrouter", disconnect: "local_only", remoteRevocation: "Revoke the key in OpenRouter to disable it remotely." },
        { headers: noStoreHeaders() },
      );
    },
  };
}

export { createOpenRouterAuth };
