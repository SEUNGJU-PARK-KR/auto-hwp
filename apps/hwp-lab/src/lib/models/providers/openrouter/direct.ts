import { extractCitations, type Citation } from "@auto-hwp/ai-protocol";
import { z } from "zod";
import { ModelRuntimeError } from "../../runtime/errors";
import { openRouterEndpoint, type OpenRouterHttp } from "./http";

const CompletionSchema = z
  .object({
    choices: z.array(z.object({ message: z.object({ content: z.string().nullish(), annotations: z.unknown().optional() }).passthrough() }).passthrough()).min(1).max(8),
  })
  .passthrough();

export type DirectRequest = {
  readonly key: string;
  readonly model: string;
  readonly messages: readonly unknown[];
  readonly webSearch: boolean;
  readonly signal?: AbortSignal;
};

export type DirectCompletion = { readonly content: string; readonly citations: readonly Citation[] };
export type OpenRouterDirectAdapter = {
  complete(request: DirectRequest): Promise<DirectCompletion>;
  stream(request: DirectRequest): Promise<ReadableStream<Uint8Array>>;
  agentStream(request: { readonly key: string; readonly body: Readonly<Record<string, unknown>>; readonly signal: AbortSignal }): Promise<ReadableStream<Uint8Array>>;
};

function requestBody(request: DirectRequest, stream: boolean): Readonly<Record<string, unknown>> {
  return {
    model: request.model,
    max_tokens: 4096,
    messages: request.messages,
    ...(request.webSearch ? { plugins: [{ id: "web" }] } : {}),
    ...(stream ? { stream: true } : {}),
  };
}

function headers(key: string): Readonly<Record<string, string>> {
  return {
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://github.com/kwakseongjae/auto-hwp",
    "X-Title": "auto-hwp",
  };
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

async function send(http: OpenRouterHttp, request: DirectRequest, stream: boolean): Promise<Response> {
  let response: Response;
  try {
    response = await http.request({
      url: openRouterEndpoint("/api/v1/chat/completions"),
      method: "POST",
      headers: headers(request.key),
      body: requestBody(request, stream),
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal?.aborted) throw new ModelRuntimeError("runtime_cancelled");
    if (isTimeout(error)) throw new ModelRuntimeError("runtime_timeout");
    throw error;
  }
  if (response.status === 401 || response.status === 403) throw new ModelRuntimeError("provider_auth_failed");
  if (!response.ok) throw new ModelRuntimeError("runtime_failed");
  return response;
}

async function sendAgentStream(http: OpenRouterHttp, request: { readonly key: string; readonly body: Readonly<Record<string, unknown>>; readonly signal: AbortSignal }): Promise<Response> {
  let response: Response;
  try {
    response = await http.request({
      url: openRouterEndpoint("/api/v1/chat/completions"),
      method: "POST",
      headers: headers(request.key),
      body: { ...request.body, stream: true },
      signal: request.signal,
    });
  } catch (error) {
    if (request.signal.aborted) throw new ModelRuntimeError("runtime_cancelled");
    if (isTimeout(error)) throw new ModelRuntimeError("runtime_timeout");
    throw error;
  }
  if (response.status === 401 || response.status === 403) throw new ModelRuntimeError("provider_auth_failed");
  if (!response.ok) throw new ModelRuntimeError("runtime_failed");
  return response;
}

export function createOpenRouterDirectAdapter(http: OpenRouterHttp): OpenRouterDirectAdapter {
  return {
    async complete(request) {
      const parsed = CompletionSchema.safeParse(await (await send(http, request, false)).json());
      if (!parsed.success) throw new ModelRuntimeError("runtime_failed");
      const message = parsed.data.choices[0]?.message;
      if (message === undefined) throw new ModelRuntimeError("runtime_failed");
      return { content: message.content ?? "", citations: extractCitations(message.annotations) };
    },
    async stream(request) {
      const body = (await send(http, request, true)).body;
      if (body === null) throw new ModelRuntimeError("runtime_failed");
      return body;
    },
    async agentStream(request) {
      const response = await sendAgentStream(http, request);
      const body = response.body;
      if (body === null) throw new ModelRuntimeError("runtime_failed");
      return body;
    },
  };
}
