import { NextResponse } from "next/server";
import { demoProbe, handleDemoEdit, isDemoAiMode } from "./demo";
import { anthropicIntents, openRouterIntents } from "./legacy-providers";
import { mockIntents } from "./mock-provider";
import { publicProviderError } from "./provider-errors";
import { selectProvider, sessionSelection } from "./provider-selection";
import { parseEditRequest } from "./request-validation";
import { encodeAgentStream, encodeSelectedAgentStream } from "./stream-encoding";
import type { ProviderRegistry } from "./provider-registry";

async function registry(): Promise<ProviderRegistry> {
  if (globalThis.autoHwpProviderRegistry !== undefined) return globalThis.autoHwpProviderRegistry;
  return (await import("./provider-registry.server")).getGlobalProviderRegistry();
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

function badRequest(error: string): NextResponse {
  return NextResponse.json({ error }, { status: 400 });
}

export async function GET(): Promise<Response> {
  if (isDemoAiMode()) return demoProbe();
  const provider = selectProvider();
  return NextResponse.json({
    mode: provider.id === "mock" ? "mock" : "live",
    provider: provider.id,
    model: provider.model,
  });
}

export async function POST(request: Request): Promise<Response> {
  if (isDemoAiMode()) return handleDemoEdit(request);

  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) return badRequest("요청 본문 JSON 파싱 실패.");
    throw error;
  }
  const parsed = parseEditRequest(body);
  if (!parsed.ok) return badRequest(parsed.error);
  const explicit = sessionSelection(request);
  const provider = selectProvider();

  if (new URL(request.url).searchParams.get("stream") === "1") {
    if (explicit !== undefined) {
      return new Response(encodeSelectedAgentStream(await registry(), explicit.sessionId, explicit.selection, parsed.value, request.signal), {
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    }
    return new Response(encodeAgentStream(provider, parsed.value, request.signal), {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  try {
    if (explicit !== undefined) {
      const result = await (await registry()).complete(explicit.sessionId, explicit.selection, parsed.value, request.signal);
      return NextResponse.json({ intents: result.intents, citations: result.citations, mode: "live", provider: result.provider });
    }
    switch (provider.id) {
      case "mock":
        return NextResponse.json({
          intents: mockIntents(parsed.value.instruction, parsed.value.anchors, parsed.value.docContext),
          citations: [],
          mode: "mock",
          provider: "mock",
        });
      case "openrouter": {
        const result = await openRouterIntents(
          provider.apiKey,
          parsed.value.instruction,
          parsed.value.anchors,
          parsed.value.docContext,
          parsed.value.webSearch,
          parsed.value.attachments,
        );
        return NextResponse.json({
          intents: result.intents,
          citations: result.citations,
          mode: "live",
          provider: "openrouter",
        });
      }
      case "anthropic": {
        const intents = await anthropicIntents(
          provider.apiKey,
          parsed.value.instruction,
          parsed.value.anchors,
          parsed.value.docContext,
          parsed.value.attachments,
        );
        return NextResponse.json({ intents, citations: [], mode: "live", provider: "anthropic" });
      }
    }
  } catch (error) {
    const code = publicProviderError(error);
    console.error("[hwp-edit] live LLM call failed:", code);
    return NextResponse.json({ error: code }, { status: 502 });
  }
}
