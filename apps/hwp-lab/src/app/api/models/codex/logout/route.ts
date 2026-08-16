import { getGlobalCodexHandlers } from "../../../../../lib/models/providers/codex/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return (await getGlobalCodexHandlers()).logout(request);
}
