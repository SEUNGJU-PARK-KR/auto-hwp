import { getGlobalCodexHandlers } from "../../../../../lib/models/providers/codex/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return (await getGlobalCodexHandlers()).catalog(request);
}
