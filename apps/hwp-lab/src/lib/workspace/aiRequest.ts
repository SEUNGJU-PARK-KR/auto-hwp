import { createAgentEventParser, type AgentEvent, type Citation, type Intent } from "@auto-hwp/ai-protocol";
import type { AiRequestOptions } from "@auto-hwp/react";

type BrowserFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type LabWorkspaceEditRequest = {
  readonly selectionReady: Promise<unknown>;
  readonly fetcher: BrowserFetch;
  readonly base: string;
  readonly requestBody: Readonly<Record<string, unknown>>;
  readonly options?: Pick<AiRequestOptions, "onEvent" | "onCitations">;
};

function requestError(status: number, payload: unknown): Error {
  const detail = typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string"
    ? payload.error
    : `${status}`;
  return new Error(`AI 서버 오류: ${detail}`);
}

async function errorPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

export async function requestLabWorkspaceEdit({ selectionReady, fetcher, base, requestBody, options }: LabWorkspaceEditRequest): Promise<Intent[]> {
  await selectionReady;
  if (options?.onEvent) {
    const response = await fetcher(`${base}/api/hwp-edit?stream=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requestBody),
    });
    if (!response.ok || !response.body) throw requestError(response.status, await errorPayload(response));
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = createAgentEventParser();
    let finalIntents: Intent[] = [];
    const citations: Citation[] = [];
    let streamError: string | null = null;
    const handle = (event: AgentEvent): void => {
      options.onEvent?.(event);
      if (event.type === "tool_result" && event.citations?.length) citations.push(...event.citations);
      else if (event.type === "intents") finalIntents = event.intents;
      else if (event.type === "error") streamError = event.message;
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const event of parser.push(decoder.decode(value, { stream: true }))) handle(event);
    }
    for (const event of parser.flush()) handle(event);
    options.onCitations?.(citations);
    if (streamError) throw new Error(streamError);
    return finalIntents;
  }

  const response = await fetcher(`${base}/api/hwp-edit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(requestBody),
  });
  if (!response.ok) throw requestError(response.status, await errorPayload(response));
  const payload = await response.json() as { readonly intents?: Intent[]; readonly citations?: Citation[] };
  options?.onCitations?.(payload.citations ?? []);
  return payload.intents ?? [];
}
