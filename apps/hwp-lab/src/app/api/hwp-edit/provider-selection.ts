import { OPENROUTER_MODEL } from "./legacy-providers";
import { getGlobalSessionStore, readSessionCookie } from "../../../lib/models/runtime/session";
import type { Selection } from "../../../lib/models/runtime/schemas";

export type SelectedProvider =
  | { readonly id: "openrouter"; readonly apiKey: string; readonly model: string }
  | { readonly id: "anthropic"; readonly apiKey: string; readonly model: "claude-opus-4-8" }
  | { readonly id: "mock"; readonly model: null };

export function selectProvider(): SelectedProvider {
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  if (openRouterKey) return { id: "openrouter", apiKey: openRouterKey, model: OPENROUTER_MODEL };
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) return { id: "anthropic", apiKey: anthropicKey, model: "claude-opus-4-8" };
  return { id: "mock", model: null };
}

export function sessionSelection(request: Request): { readonly sessionId: string; readonly selection: Selection } | undefined {
  const sessionId = readSessionCookie(request.headers.get("cookie"));
  if (sessionId === undefined || getGlobalSessionStore().get(sessionId) === undefined) return undefined;
  const selection = getGlobalSessionStore().getSelection(sessionId);
  return selection === undefined ? undefined : { sessionId, selection };
}
