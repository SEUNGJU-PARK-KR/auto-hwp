import { getGlobalOpenRouterServer } from "../../../../../../lib/models/providers/openrouter/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CallbackContext = { readonly params: Promise<{ readonly nonce: string }> };

export async function GET(request: Request, context: CallbackContext): Promise<Response> {
  return getGlobalOpenRouterServer().handlers.callback(request, (await context.params).nonce);
}
