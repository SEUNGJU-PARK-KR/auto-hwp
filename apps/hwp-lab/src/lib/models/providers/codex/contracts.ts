import type { Intent } from "@auto-hwp/ai-protocol";
import { z } from "zod";
import { parseExactIntents } from "../../../../app/api/hwp-edit/exact-intent";
import { ModelRuntimeError } from "../../runtime/errors";
import type { PublicModel } from "../../runtime/schemas";

const CATALOG_MAX_BYTES = 262_144;
const TERMINAL_MAX_BYTES = 262_144;
const TERMINAL_MAX_LINES = 1_024;
const MODEL_MAX = 128;

const codexCatalogSchema = z
  .object({
    models: z
      .array(
        z
          .object({
            slug: z.string().trim().min(1).max(256),
            display_name: z.string().trim().min(1).max(160),
            visibility: z.string().trim().min(1).max(32),
            context_window: z.number().int().positive().max(10_000_000).optional(),
          })
          .passthrough(),
      )
      .max(MODEL_MAX),
  })
  .passthrough();

function boundedJson(raw: string, limit: number, failure: "catalog_unavailable" | "runtime_failed"): unknown {
  if (Buffer.byteLength(raw, "utf8") > limit) throw new ModelRuntimeError(failure);
  try {
    return JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) throw new ModelRuntimeError(failure);
    throw error;
  }
}

export function parseCodexCatalog(raw: string): readonly PublicModel[] {
  const parsed = codexCatalogSchema.safeParse(boundedJson(raw, CATALOG_MAX_BYTES, "catalog_unavailable"));
  if (!parsed.success) throw new ModelRuntimeError("catalog_unavailable");
  return parsed.data.models.flatMap((model): readonly PublicModel[] => {
    if (model.visibility !== "list") return [];
    return [{ provider: "codex", id: model.slug, label: model.display_name, contextWindow: model.context_window ?? 1, capabilities: { vision: false, webSearch: false } }];
  });
}

export function codexExecArgv(outputPath: string, schemaPath: string, modelId: string): readonly string[] {
  return ["exec", "--ephemeral", "--json", "--output-last-message", outputPath, "--output-schema", schemaPath, "--sandbox", "read-only", "--ignore-user-config", "--ignore-rules", "--model", modelId, "-"];
}

export function intentOutputSchema(): string {
  return JSON.stringify({ "$schema": "https://json-schema.org/draft/2020-12/schema", type: "array", maxItems: 1000, items: { type: "object", required: ["intent"], properties: { intent: { type: "string" } }, additionalProperties: true } });
}

const text = z.string().max(65_536);
const identifier = z.string().min(1).max(512);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const usageSchema = z.object({ input_tokens: count, cached_input_tokens: count, cache_write_input_tokens: count, output_tokens: count, reasoning_output_tokens: count }).strict();
const mcpResultSchema = z.object({ content: z.array(z.unknown()).max(1_000), _meta: z.unknown().optional(), structured_content: z.unknown() }).strict();
const webSearchActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("search"), query: text.optional(), queries: z.array(text).max(100).optional() }).strict(),
  z.object({ type: z.literal("open_page"), url: text.optional() }).strict(),
  z.object({ type: z.literal("find_in_page"), url: text.optional(), pattern: text.optional() }).strict(),
  z.object({ type: z.literal("other") }).strict(),
]);
const itemSchema = z.discriminatedUnion("type", [
  z.object({ id: identifier, type: z.literal("agent_message"), text }).strict(),
  z.object({ id: identifier, type: z.literal("reasoning"), text }).strict(),
  z.object({ id: identifier, type: z.literal("command_execution"), command: text, aggregated_output: text, exit_code: z.number().int().nullable().optional(), status: z.enum(["in_progress", "completed", "failed", "declined"]) }).strict(),
  z.object({ id: identifier, type: z.literal("file_change"), changes: z.array(z.object({ path: text, kind: z.enum(["add", "delete", "update"]) }).strict()).max(1_000), status: z.enum(["in_progress", "completed", "failed"]) }).strict(),
  z.object({ id: identifier, type: z.literal("mcp_tool_call"), server: identifier, tool: identifier, arguments: z.unknown(), result: mcpResultSchema.nullable().optional(), error: z.object({ message: text }).strict().nullable().optional(), status: z.enum(["in_progress", "completed", "failed"]) }).strict(),
  z.object({ id: identifier, type: z.literal("collab_tool_call"), tool: z.enum(["spawn_agent", "send_input", "wait", "close_agent"]), sender_thread_id: identifier, receiver_thread_ids: z.array(identifier).max(128), prompt: text.nullable(), agents_states: z.record(identifier, z.object({ status: z.enum(["pending_init", "running", "interrupted", "completed", "errored", "shutdown", "not_found"]), message: text.nullable() }).strict()), status: z.enum(["in_progress", "completed", "failed"]) }).strict(),
  z.object({ id: identifier, type: z.literal("web_search"), query: text, action: webSearchActionSchema }).strict(),
  z.object({ id: identifier, type: z.literal("todo_list"), items: z.array(z.object({ text, completed: z.boolean() }).strict()).max(1_000) }).strict(),
  z.object({ id: identifier, type: z.literal("error"), message: text }).strict(),
]);
const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("thread.started"), thread_id: identifier }).strict(),
  z.object({ type: z.literal("turn.started") }).strict(),
  z.object({ type: z.literal("turn.completed"), usage: usageSchema }).strict(),
  z.object({ type: z.literal("turn.failed"), error: z.object({ message: text }).strict() }).strict(),
  z.object({ type: z.literal("item.started"), item: itemSchema }).strict(),
  z.object({ type: z.literal("item.updated"), item: itemSchema }).strict(),
  z.object({ type: z.literal("item.completed"), item: itemSchema }).strict(),
  z.object({ type: z.literal("error"), message: text }).strict(),
]);

function assertNever(_event: never): never {
  throw new ModelRuntimeError("runtime_failed");
}

export function parseCodexTerminalEvents(raw: string): void {
  if (Buffer.byteLength(raw, "utf8") > TERMINAL_MAX_BYTES) throw new ModelRuntimeError("runtime_failed");
  const lines = raw.split("\n").filter((line) => line.trim() !== "");
  if (lines.length > TERMINAL_MAX_LINES) throw new ModelRuntimeError("runtime_failed");
  let completions = 0;
  for (const line of lines) {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      throw new ModelRuntimeError("runtime_failed");
    }
    const parsed = eventSchema.safeParse(event);
    if (!parsed.success) throw new ModelRuntimeError("runtime_failed");
    switch (parsed.data.type) {
      case "turn.completed":
        completions += 1;
        break;
      case "thread.started":
      case "turn.started":
      case "item.started":
      case "item.updated":
      case "item.completed":
        break;
      case "turn.failed":
      case "error":
        throw new ModelRuntimeError("runtime_failed");
      default:
        assertNever(parsed.data);
    }
  }
  if (completions !== 1) throw new ModelRuntimeError("runtime_failed");
}

export function parseTerminalIntents(raw: string): readonly Intent[] {
  const candidate = boundedJson(raw, TERMINAL_MAX_BYTES, "runtime_failed");
  if (!Array.isArray(candidate)) throw new ModelRuntimeError("runtime_failed");
  const intents = parseExactIntents(candidate);
  if (intents.length !== candidate.length) throw new ModelRuntimeError("runtime_failed");
  return intents;
}
