import { z } from "zod";
import { ModelRuntimeError } from "../../runtime/errors";
import { openRouterEndpoint, type OpenRouterHttp } from "./http";

const ExchangeSchema = z.object({ key: z.string().trim().min(1).max(512) }).passthrough();

function isTimeout(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

export async function exchangeOpenRouterKey(http: OpenRouterHttp, code: string, verifier: string, signal?: AbortSignal): Promise<string> {
  let response: Response;
  try {
    response = await http.request({
      url: openRouterEndpoint("/api/v1/auth/keys"),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: { code, code_verifier: verifier, code_challenge_method: "S256" },
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw new ModelRuntimeError("runtime_cancelled");
    if (isTimeout(error)) throw new ModelRuntimeError("runtime_timeout");
    throw error;
  }
  if (response.status === 401 || response.status === 403) throw new ModelRuntimeError("provider_auth_failed");
  if (!response.ok) throw new ModelRuntimeError("runtime_failed");
  const parsed = ExchangeSchema.safeParse(await response.json());
  if (!parsed.success) throw new ModelRuntimeError("provider_auth_failed");
  return parsed.data.key;
}
