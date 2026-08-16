import { getGlobalSessionStore, readSessionCookie } from "@/lib/models/runtime/session";
import { checkLocalCapability, guardMutation, noStoreHeaders } from "@/lib/models/runtime/guards";
import { toPublicError } from "@/lib/models/runtime/errors";
import type { PublicErrorCode } from "@/lib/models/runtime/schemas";

function environment() {
  const nodeEnv = process.env.NODE_ENV;
  return { nodeEnv: nodeEnv === "production" || nodeEnv === "test" ? nodeEnv : "development", localControl: process.env.AUTO_HWP_LOCAL_MODEL_CONTROL } as const;
}

export function apiError(code: PublicErrorCode, status: number): Response {
  return Response.json(toPublicError({ code }), { status, headers: noStoreHeaders() });
}

export function sessionFor(request: Request, create: boolean): { readonly id: string; readonly cookie: string | undefined } | undefined {
  const store = getGlobalSessionStore();
  const existing = readSessionCookie(request.headers.get("cookie"));
  if (existing !== undefined && store.get(existing) !== undefined) return { id: existing, cookie: undefined };
  if (!create) return undefined;
  const created = store.create(process.env.NODE_ENV === "production");
  return { id: created.id, cookie: created.cookie };
}

export function readAllowed(request: Request): Response | undefined {
  const result = checkLocalCapability(request.headers.get("host"), environment());
  return result.ok ? undefined : apiError(result.error, 403);
}

export function mutationAllowed(request: Request): Response | undefined {
  const result = guardMutation(request, environment());
  return result.ok ? undefined : apiError(result.error, 403);
}

export function noStoreJson(value: unknown, cookie?: string): Response {
  const headers = noStoreHeaders();
  if (cookie !== undefined) headers.set("set-cookie", cookie);
  return Response.json(value, { headers });
}
