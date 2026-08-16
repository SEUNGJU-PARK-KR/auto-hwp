import type { PublicError, PublicErrorCode } from "./schemas";

const PUBLIC_MESSAGES = {
  invalid_request: "invalid_request",
  local_control_unavailable: "local_control_unavailable",
  origin_forbidden: "origin_forbidden",
  session_missing: "session_missing",
  runtime_busy: "runtime_busy",
  runtime_timeout: "runtime_timeout",
  runtime_cancelled: "runtime_cancelled",
  runtime_output_limit: "runtime_output_limit",
  runtime_unavailable: "runtime_unavailable",
  runtime_permission_denied: "runtime_permission_denied",
  runtime_failed: "runtime_failed",
} as const satisfies Record<PublicErrorCode, string>;

export class ModelRuntimeError extends Error {
  readonly name: string = "ModelRuntimeError";

  constructor(readonly code: PublicErrorCode) {
    super(PUBLIC_MESSAGES[code]);
  }
}

export function toPublicError(error: unknown): PublicError {
  const code = error instanceof ModelRuntimeError ? error.code : "runtime_failed";
  return { error: { code, message: PUBLIC_MESSAGES[code] } };
}
