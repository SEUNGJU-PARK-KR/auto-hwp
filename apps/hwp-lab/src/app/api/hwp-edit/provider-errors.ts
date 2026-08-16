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

export function publicProviderError(error: unknown): ProviderErrorCode {
  return error instanceof ProviderError ? error.code : "provider_unavailable";
}
