import { z } from "zod";

export const ProviderIdSchema = z.enum(["copilot", "openrouter", "codex"]);

export const CredentialStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("disconnected") }).strict(),
  z.object({ state: z.literal("connecting") }).strict(),
  z.object({ state: z.literal("connected") }).strict(),
  z.object({ state: z.literal("error") }).strict(),
]);

export const AvailabilityStateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("unknown") }).strict(),
  z.object({ state: z.literal("checking") }).strict(),
  z.object({ state: z.literal("available") }).strict(),
  z.object({ state: z.literal("unavailable"), reason: z.enum(["runtime", "policy", "network"]) }).strict(),
  z.object({ state: z.literal("denied"), reason: z.enum(["entitlement", "policy"]) }).strict(),
]);

export const ProviderStatusSchema = z
  .object({
    provider: ProviderIdSchema,
    credential: CredentialStateSchema,
    availability: AvailabilityStateSchema,
  })
  .strict();

export const PublicModelSchema = z
  .object({
    provider: ProviderIdSchema,
    id: z.string().trim().min(1).max(256),
    label: z.string().trim().min(1).max(160),
    contextWindow: z.number().int().positive().max(10_000_000),
    capabilities: z
      .object({ vision: z.boolean(), webSearch: z.boolean() })
      .strict()
      .optional(),
  })
  .strict();

export const SelectionSchema = z
  .object({ version: z.literal(1), provider: ProviderIdSchema, modelId: z.string().trim().min(1).max(256) })
  .strict();

const JobBaseSchema = z.object({
  id: z.string().trim().min(1).max(128),
  provider: ProviderIdSchema,
  lane: z.enum(["auth", "edit"]),
});

export const JobSchema = z.discriminatedUnion("state", [
  JobBaseSchema.extend({ state: z.literal("running") }).strict(),
  JobBaseSchema.extend({ state: z.literal("succeeded") }).strict(),
  JobBaseSchema.extend({ state: z.literal("cancelled") }).strict(),
  JobBaseSchema.extend({ state: z.literal("failed"), errorCode: z.string().trim().min(1).max(80) }).strict(),
]);

export const PublicErrorCodeSchema = z.enum([
  "invalid_request",
  "local_control_unavailable",
  "origin_forbidden",
  "session_missing",
  "oauth_transaction_missing",
  "oauth_transaction_mismatch",
  "oauth_transaction_expired",
  "oauth_transaction_replayed",
  "runtime_busy",
  "runtime_timeout",
  "runtime_cancelled",
  "runtime_output_limit",
  "runtime_unavailable",
  "runtime_permission_denied",
  "runtime_failed",
  "provider_runtime_incompatible",
  "provider_auth_required",
  "provider_auth_failed",
  "provider_subscription_required",
  "provider_policy_blocked",
  "provider_disconnected",
  "catalog_unavailable",
  "model_unavailable",
  "unsupported_capability",
]);

export function publicErrorMessage(code: z.infer<typeof PublicErrorCodeSchema>): string {
  return code;
}

export const PublicErrorSchema = z
  .object({
    error: z.object({ code: PublicErrorCodeSchema, message: z.string().min(1).max(160) }).strict(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.error.message !== publicErrorMessage(value.error.code)) {
      context.addIssue({ code: "custom", path: ["error", "message"], message: "public error message does not match code" });
    }
  });

export type ProviderId = z.infer<typeof ProviderIdSchema>;
export type ProviderStatus = z.infer<typeof ProviderStatusSchema>;
export type PublicModel = z.infer<typeof PublicModelSchema>;
export type Selection = z.infer<typeof SelectionSchema>;
export type ModelJob = z.infer<typeof JobSchema>;
export type PublicErrorCode = z.infer<typeof PublicErrorCodeSchema>;
export type PublicError = z.infer<typeof PublicErrorSchema>;
