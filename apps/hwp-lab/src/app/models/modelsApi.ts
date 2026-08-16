import ky, { TimeoutError } from "ky";
import { z } from "zod";
import { PublicErrorSchema, PublicModelSchema, SelectionSchema, type ProviderId, type ProviderStatus, type Selection } from "../../lib/models/runtime/schemas";
import type { ModelCatalogItem } from "./modelsState";

const api = ky.create({ retry: 0, timeout: 15_000, throwHttpErrors: false, headers: { accept: "application/json" } });

const copilotStatusSchema = ProviderStatusSchemaFor("copilot");
const codexStatusSchema = z.object({ provider: z.literal("codex"), credential: z.enum(["connected", "disconnected"]) }).strict();
const deviceSchema = z.object({ verificationUrl: z.string().url(), userCode: z.string().trim().min(1).max(32) }).strict();
const openRouterModelSchema = z.object({ id: z.string().trim().min(1).max(256), name: z.string().trim().min(1).max(160), contextWindow: z.number().int().positive().max(10_000_000), inputModalities: z.array(z.string().trim().min(1).max(32)).max(16), pricing: z.record(z.string().trim().min(1).max(32), z.string().trim().min(1).max(64)).optional(), zdr: z.literal(true).optional() }).strict();
const publicModelsSchema = z.object({ models: z.array(PublicModelSchema).max(500) }).strict();
const openRouterModelsSchema = z.object({ models: z.array(openRouterModelSchema).max(500) }).strict();

function ProviderStatusSchemaFor(provider: ProviderId) {
  return z.object({ credential: z.discriminatedUnion("state", [z.object({ state: z.literal("disconnected") }).strict(), z.object({ state: z.literal("connecting") }).strict(), z.object({ state: z.literal("connected"), source: z.enum(["stored_oauth", "sdk_managed_unknown"]).optional() }).strict(), z.object({ state: z.literal("error") }).strict()]), availability: z.discriminatedUnion("state", [z.object({ state: z.literal("unknown") }).strict(), z.object({ state: z.literal("checking") }).strict(), z.object({ state: z.literal("available") }).strict(), z.object({ state: z.literal("unavailable"), reason: z.enum(["runtime", "policy", "network"]) }).strict(), z.object({ state: z.literal("denied"), reason: z.enum(["entitlement", "policy"]) }).strict()]) }).strict().transform((value) => ({ provider, ...value }) satisfies ProviderStatus);
}

export class ModelsApiError extends Error {
  readonly name = "ModelsApiError";

  constructor(readonly code: string) {
    super(code);
  }
}

async function responseBody(path: string, method: "GET" | "POST", body?: unknown, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await api(path, body === undefined ? { method, signal } : { method, json: body, signal });
  } catch (error) {
    if (error instanceof TimeoutError) throw new ModelsApiError("runtime_timeout");
    if (error instanceof TypeError) throw new ModelsApiError("runtime_unavailable");
    throw error;
  }
  const payload: unknown = await response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) throw new ModelsApiError("invalid_response");
    throw error;
  });
  if (!response.ok) {
    const parsed = PublicErrorSchema.safeParse(payload);
    throw new ModelsApiError(parsed.success ? parsed.data.error.code : "runtime_failed");
  }
  return payload;
}

export function parseCatalogResponse(provider: ProviderId, payload: unknown): readonly ModelCatalogItem[] {
  if (provider !== "openrouter") {
    const parsed = publicModelsSchema.safeParse(payload);
    if (!parsed.success || parsed.data.models.some((model) => model.provider !== provider)) throw new ModelsApiError("invalid_response");
    return parsed.data.models;
  }
  const parsed = openRouterModelsSchema.safeParse(payload);
  if (!parsed.success) throw new ModelsApiError("invalid_response");
  return parsed.data.models.map((model) => ({ provider: "openrouter", id: model.id, label: model.name, contextWindow: model.contextWindow, capabilities: { vision: model.inputModalities.includes("image"), webSearch: false }, inputModalities: model.inputModalities, ...(model.pricing === undefined ? {} : { pricing: model.pricing }), ...(model.zdr === true ? { zdr: true } : {}) }));
}

export const modelsApi = {
  async connectCopilot(): Promise<z.infer<typeof deviceSchema>> {
    const payload = await responseBody("/api/models/copilot/connect", "POST");
    const parsed = z.object({ device: deviceSchema }).strict().safeParse(payload);
    if (!parsed.success) throw new ModelsApiError("invalid_response");
    return parsed.data.device;
  },
  async copilotStatus(signal?: AbortSignal): Promise<ProviderStatus> {
    const parsed = copilotStatusSchema.safeParse(await responseBody("/api/models/copilot/status", "GET", undefined, signal));
    if (!parsed.success) throw new ModelsApiError("invalid_response");
    return parsed.data;
  },
  async catalog(provider: ProviderId, signal?: AbortSignal): Promise<readonly ModelCatalogItem[]> {
    switch (provider) {
      case "copilot":
        return parseCatalogResponse(provider, await responseBody("/api/models/copilot/catalog", "GET", undefined, signal));
      case "openrouter":
        return parseCatalogResponse(provider, await responseBody("/api/models/openrouter/catalog", "GET", undefined, signal));
      case "codex":
        return parseCatalogResponse(provider, await responseBody("/api/models/codex/catalog", "GET", undefined, signal));
    }
  },
  async codexLogin(): Promise<ProviderStatus> {
    const parsed = codexStatusSchema.safeParse(await responseBody("/api/models/codex/login", "POST"));
    if (!parsed.success) throw new ModelsApiError("invalid_response");
    return { provider: "codex", credential: { state: parsed.data.credential }, availability: parsed.data.credential === "connected" ? { state: "available" } : { state: "unknown" } };
  },
  async selection(selection: Selection): Promise<Selection> {
    const parsed = z.object({ selection: SelectionSchema }).strict().safeParse(await responseBody("/api/models/selection", "POST", selection));
    if (!parsed.success) throw new ModelsApiError("invalid_response");
    return parsed.data.selection;
  },
  async currentSelection(signal?: AbortSignal): Promise<Selection | null> {
    const parsed = z.object({ selection: SelectionSchema.nullable() }).strict().safeParse(await responseBody("/api/models/selection", "GET", undefined, signal));
    if (!parsed.success) throw new ModelsApiError("invalid_response");
    return parsed.data.selection;
  },
  async disconnect(provider: ProviderId): Promise<void> {
    switch (provider) {
      case "copilot":
        await responseBody("/api/models/copilot/disconnect", "POST");
        return;
      case "openrouter":
        await responseBody("/api/models/openrouter/disconnect", "POST");
        return;
      case "codex":
        await responseBody("/api/models/codex/logout", "POST");
        return;
    }
  },
};
