import { getGlobalOpenRouterServer } from "../../../../../lib/models/providers/openrouter/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return getGlobalOpenRouterServer().handlers.disconnect(request);
}
