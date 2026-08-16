import { ModelRuntimeError, toPublicError } from "../../runtime/errors";
import { checkLocalCapability, guardMutation, noStoreHeaders, type LocalControlEnvironment } from "../../runtime/guards";
import { readSessionCookie, type CreatedSession, type SessionStore } from "../../runtime/session";
import type { CodexService } from "./service";

type Dependencies = { readonly sessions: SessionStore; readonly serviceForSession: (id: string) => Promise<CodexService>; readonly environment: LocalControlEnvironment };

export type CodexHandlers = {
  readonly login: (request: Request) => Promise<Response>;
  readonly status: (request: Request) => Promise<Response>;
  readonly catalog: (request: Request) => Promise<Response>;
  readonly logout: (request: Request) => Promise<Response>;
};

function jsonError(error: unknown, status = 400): Response {
  return Response.json(toPublicError(error), { status, headers: noStoreHeaders() });
}

function sessionId(request: Request, sessions: SessionStore): string | undefined {
  const id = readSessionCookie(request.headers.get("cookie"));
  return id === undefined || sessions.get(id) === undefined ? undefined : id;
}

function getOrCreateSession(request: Request, sessions: SessionStore): { readonly id: string; readonly created?: CreatedSession } {
  const existing = sessionId(request, sessions);
  if (existing !== undefined) return { id: existing };
  const created = sessions.create(new URL(request.url).protocol === "https:");
  return { id: created.id, created };
}

function readGuard(request: Request, environment: LocalControlEnvironment): Response | undefined {
  const guarded = checkLocalCapability(request.headers.get("host"), environment);
  return guarded.ok ? undefined : jsonError(new ModelRuntimeError(guarded.error), 404);
}

function writeGuard(request: Request, environment: LocalControlEnvironment): Response | undefined {
  const guarded = guardMutation(request, environment);
  return guarded.ok ? undefined : jsonError(new ModelRuntimeError(guarded.error), guarded.error === "origin_forbidden" ? 403 : 404);
}

export function createCodexHandlers(dependencies: Dependencies): CodexHandlers {
  return {
    async login(request) {
      const guarded = writeGuard(request, dependencies.environment);
      if (guarded !== undefined) return guarded;
      const session = getOrCreateSession(request, dependencies.sessions);
      const lease = dependencies.sessions.acquireJob(session.id, "codex", "auth");
      if (!lease.ok) return jsonError(new ModelRuntimeError(lease.error), 409);
      try {
        await (await dependencies.serviceForSession(session.id)).login(request.signal);
        const response = Response.json({ provider: "codex", credential: "connected" }, { headers: noStoreHeaders() });
        if (session.created !== undefined) response.headers.append("set-cookie", session.created.cookie);
        return response;
      } catch (error) {
        return error instanceof Error ? jsonError(error, 502) : jsonError(new ModelRuntimeError("runtime_failed"), 502);
      } finally {
        lease.release();
      }
    },
    async status(request) {
      const guarded = readGuard(request, dependencies.environment);
      if (guarded !== undefined) return guarded;
      const id = sessionId(request, dependencies.sessions);
      if (id === undefined) return jsonError(new ModelRuntimeError("session_missing"), 401);
      try {
        const status = await (await dependencies.serviceForSession(id)).status(request.signal);
        return Response.json({ provider: "codex", credential: status.connected ? "connected" : "disconnected" }, { headers: noStoreHeaders() });
      } catch (error) {
        return error instanceof Error ? jsonError(error, 502) : jsonError(new ModelRuntimeError("runtime_failed"), 502);
      }
    },
    async catalog(request) {
      const guarded = readGuard(request, dependencies.environment);
      if (guarded !== undefined) return guarded;
      const id = sessionId(request, dependencies.sessions);
      if (id === undefined) return jsonError(new ModelRuntimeError("session_missing"), 401);
      try {
        return Response.json({ models: await (await dependencies.serviceForSession(id)).catalog(request.signal) }, { headers: noStoreHeaders() });
      } catch (error) {
        return error instanceof Error ? jsonError(error, 502) : jsonError(new ModelRuntimeError("runtime_failed"), 502);
      }
    },
    async logout(request) {
      const guarded = writeGuard(request, dependencies.environment);
      if (guarded !== undefined) return guarded;
      const id = sessionId(request, dependencies.sessions);
      if (id === undefined) return jsonError(new ModelRuntimeError("session_missing"), 401);
      const lease = dependencies.sessions.acquireJob(id, "codex", "auth");
      if (!lease.ok) return jsonError(new ModelRuntimeError(lease.error), 409);
      try {
        await (await dependencies.serviceForSession(id)).logout(request.signal);
        return Response.json({ provider: "codex", disconnect: "isolated_local_only" }, { headers: noStoreHeaders() });
      } catch (error) {
        return error instanceof Error ? jsonError(error, 502) : jsonError(new ModelRuntimeError("runtime_failed"), 502);
      } finally {
        lease.release();
      }
    },
  };
}
