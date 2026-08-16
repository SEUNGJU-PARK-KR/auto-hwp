import { publicErrorMessage, type PublicError, type PublicErrorCode } from "./schemas";

export class ModelRuntimeError extends Error {
  readonly name: string = "ModelRuntimeError";

  constructor(readonly code: PublicErrorCode) {
    super(publicErrorMessage(code));
  }
}

export function toPublicError(error: unknown): PublicError {
  const code = error instanceof ModelRuntimeError ? error.code : "runtime_failed";
  return { error: { code, message: publicErrorMessage(code) } };
}
