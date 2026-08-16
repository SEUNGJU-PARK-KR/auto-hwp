import { ModelRuntimeError } from "../../../lib/models/runtime/errors";
import type { PublicErrorCode } from "../../../lib/models/runtime/schemas";

export const PROVIDER_ERROR_CODES = [
  "provider_auth_failed",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
] as const;

export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[number];

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;

  constructor(code: ProviderErrorCode) {
    super(code);
    this.name = "ProviderError";
    this.code = code;
  }
}

export function providerErrorForStatus(status: number): ProviderError {
  if (status === 401 || status === 403) return new ProviderError("provider_auth_failed");
  if (status === 408 || status === 504) return new ProviderError("provider_timeout");
  if (status === 429) return new ProviderError("provider_rate_limited");
  return new ProviderError("provider_unavailable");
}

export function publicProviderError(error: unknown): ProviderErrorCode | PublicErrorCode {
  if (error instanceof ProviderError) return error.code;
  if (error instanceof ModelRuntimeError) return error.code;
  return "provider_unavailable";
}
