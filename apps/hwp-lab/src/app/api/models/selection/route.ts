import { toPublicError } from "../../../../lib/models/runtime/errors";
import { checkLocalCapability, guardMutation, noStoreHeaders } from "../../../../lib/models/runtime/guards";
import { getGlobalSessionStore, readSessionCookie } from "../../../../lib/models/runtime/session";
import { SelectionSchema } from "../../../../lib/models/runtime/schemas";
import { createSelectionHandlers } from "./handlers";

async function registry() {
  if (globalThis.autoHwpProviderRegistry !== undefined) return globalThis.autoHwpProviderRegistry;
  return (await import("../../hwp-edit/provider-registry.server")).getGlobalProviderRegistry();
}

function environment() {
  const nodeEnv = process.env.NODE_ENV;
  return { nodeEnv: nodeEnv === "production" || nodeEnv === "test" ? nodeEnv : "development", localControl: process.env.AUTO_HWP_LOCAL_MODEL_CONTROL } as const;
}

function sessionId(request: Request): string | undefined {
  const id = readSessionCookie(request.headers.get("cookie"));
  return id === undefined || getGlobalSessionStore().get(id) === undefined ? undefined : id;
}

function errorResponse(error: unknown, status: number): Response {
  return Response.json(toPublicError(error), { status, headers: noStoreHeaders() });
}

async function handlers() {
  const current = await registry();
  const sessions = getGlobalSessionStore();
  return createSelectionHandlers({
    validate: current.validate,
    get: sessions.getSelection,
    set: sessions.setSelection,
    clear: sessions.clearSelection,
    clearMatching: sessions.clearSelectionIfMatching,
  });
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const capability = checkLocalCapability(request.headers.get("host"), environment());
  if (!capability.ok) return errorResponse({ code: capability.error }, 403);
  const id = sessionId(request);
  if (id === undefined) return errorResponse({ code: "session_missing" }, 401);
  try {
    return Response.json(await (await handlers()).read(id, request.signal), { headers: noStoreHeaders() });
  } catch (error) {
    return errorResponse(error, 502);
  }
}

export async function POST(request: Request): Promise<Response> {
  const mutation = guardMutation(request, environment());
  if (!mutation.ok) return errorResponse({ code: mutation.error }, mutation.error === "origin_forbidden" ? 403 : 404);
  const id = sessionId(request);
  if (id === undefined) return errorResponse({ code: "session_missing" }, 401);
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) return errorResponse({ code: "invalid_request" }, 400);
    throw error;
  }
  const parsed = SelectionSchema.safeParse(body);
  if (!parsed.success) return errorResponse({ code: "invalid_request" }, 400);
  try {
    return Response.json(await (await handlers()).write(id, parsed.data, request.signal), { headers: noStoreHeaders() });
  } catch (error) {
    return errorResponse(error, 409);
  }
}
