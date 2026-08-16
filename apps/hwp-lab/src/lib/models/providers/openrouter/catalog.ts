import { z } from "zod";
import { ModelRuntimeError } from "../../runtime/errors";
import { openRouterEndpoint, type OpenRouterHttp } from "./http";

const CACHE_TTL_MS = 5 * 60 * 1_000;
const PAGE_SIZE = 250;
const MAX_PAGES = 4;
const MAX_MODELS = 500;

const RawCatalogModelSchema = z
  .object({
    id: z.string().trim().min(1).max(256),
    name: z.string().trim().min(1).max(160),
    context_length: z.number().int().positive().max(10_000_000),
    architecture: z
      .object({
        input_modalities: z.array(z.string().trim().min(1).max(32)).min(1).max(16),
        output_modalities: z.array(z.string().trim().min(1).max(32)).min(1).max(16),
      })
      .passthrough(),
    pricing: z.record(z.string().trim().min(1).max(32), z.string().trim().min(1).max(64)).optional(),
  })
  .passthrough();

const RawCatalogSchema = z.object({ data: z.array(RawCatalogModelSchema).max(PAGE_SIZE) }).passthrough();

type RawCatalogModel = z.infer<typeof RawCatalogModelSchema>;
export type OpenRouterCatalogModel = {
  readonly id: string;
  readonly name: string;
  readonly contextWindow: number;
  readonly inputModalities: readonly string[];
  readonly pricing?: Readonly<Record<string, string>>;
  readonly zdr?: true;
};

export const CatalogSearchSchema = z.string().trim().min(1).max(120).regex(/^[\p{L}\p{N}][\p{L}\p{N} ._:/+-]*$/u);
export type CatalogListOptions = { readonly search?: string; readonly zdr?: true; readonly signal?: AbortSignal };

export type OpenRouterCatalog = {
  list(sessionId: string, key: string, options?: CatalogListOptions): Promise<readonly OpenRouterCatalogModel[]>;
  requireModel(sessionId: string, key: string, modelId: string, options?: CatalogListOptions): Promise<OpenRouterCatalogModel>;
  invalidate(sessionId: string): void;
};

type CatalogOptions = { readonly http: OpenRouterHttp; readonly now: () => number };
type CachedCatalog = { readonly expiresAt: number; readonly models: readonly OpenRouterCatalogModel[] };

function headers(key: string): Readonly<Record<string, string>> {
  return { Authorization: `Bearer ${key}` };
}

function normalize(model: RawCatalogModel, zdrIds: ReadonlySet<string>): OpenRouterCatalogModel {
  const pricing = model.pricing === undefined ? undefined : Object.fromEntries(Object.entries(model.pricing).slice(0, 16));
  return {
    id: model.id,
    name: model.name,
    contextWindow: model.context_length,
    inputModalities: model.architecture.input_modalities,
    ...(pricing === undefined ? {} : { pricing }),
    ...(zdrIds.has(model.id) ? { zdr: true } : {}),
  };
}

function validateRequest(request: CatalogListOptions): CatalogListOptions {
  if (request.search === undefined) return request;
  const parsed = CatalogSearchSchema.safeParse(request.search);
  if (!parsed.success) throw new ModelRuntimeError("invalid_request");
  return { ...request, search: parsed.data };
}

async function page(http: OpenRouterHttp, key: string, offset: number, search: string | undefined, zdr: boolean, signal: AbortSignal | undefined): Promise<readonly RawCatalogModel[]> {
  const url = openRouterEndpoint("/api/v1/models");
  url.searchParams.set("limit", String(PAGE_SIZE));
  url.searchParams.set("offset", String(offset));
  if (search !== undefined) url.searchParams.set("q", search);
  if (zdr) url.searchParams.set("zdr", "true");
  let response: Response;
  try {
    response = await http.request({ url, method: "GET", headers: headers(key), signal });
  } catch (error) {
    if (signal?.aborted) throw new ModelRuntimeError("runtime_cancelled");
    throw error;
  }
  if (response.status === 401 || response.status === 403) throw new ModelRuntimeError("provider_auth_failed");
  if (!response.ok) throw new ModelRuntimeError("catalog_unavailable");
  const parsed = RawCatalogSchema.safeParse(await response.json());
  if (!parsed.success) throw new ModelRuntimeError("catalog_unavailable");
  return parsed.data.data;
}

async function pages(http: OpenRouterHttp, key: string, search: string | undefined, zdr: boolean, signal: AbortSignal | undefined): Promise<readonly RawCatalogModel[]> {
  const models: RawCatalogModel[] = [];
  for (let index = 0; index < MAX_PAGES; index += 1) {
    const items = await page(http, key, index * PAGE_SIZE, search, zdr, signal);
    models.push(...items);
    if (items.length < PAGE_SIZE) break;
  }
  return models;
}

export function createOpenRouterCatalog(options: CatalogOptions): OpenRouterCatalog {
  const cache = new Map<string, CachedCatalog>();

  function cacheKey(sessionId: string, request: CatalogListOptions): string {
    return `${sessionId}\u0000${request.search ?? ""}\u0000${request.zdr === true ? "zdr" : "all"}`;
  }

  async function list(sessionId: string, key: string, request: CatalogListOptions = {}): Promise<readonly OpenRouterCatalogModel[]> {
    const validated = validateRequest(request);
    const keyForCache = cacheKey(sessionId, validated);
    const cached = cache.get(keyForCache);
    if (cached !== undefined && options.now() < cached.expiresAt) return cached.models;
    cache.delete(keyForCache);
    const all = await pages(options.http, key, validated.search, validated.zdr === true, validated.signal);
    const zdrIds = validated.zdr === true ? new Set(all.map((model) => model.id)) : new Set((await pages(options.http, key, validated.search, true, validated.signal)).map((model) => model.id));
    const seen = new Set<string>();
    const models = all
      .filter((model) => model.architecture.output_modalities.includes("text") && !seen.has(model.id) && Boolean(seen.add(model.id)))
      .slice(0, MAX_MODELS)
      .map((model) => normalize(model, zdrIds));
    cache.set(keyForCache, { expiresAt: options.now() + CACHE_TTL_MS, models });
    return models;
  }

  return {
    list,
    async requireModel(sessionId, key, modelId, request) {
      const model = (await list(sessionId, key, request)).find((candidate) => candidate.id === modelId);
      if (model === undefined) throw new ModelRuntimeError("model_unavailable");
      return model;
    },
    invalidate(sessionId) {
      for (const key of cache.keys()) {
        if (key.startsWith(`${sessionId}\u0000`)) cache.delete(key);
      }
    },
  };
}
