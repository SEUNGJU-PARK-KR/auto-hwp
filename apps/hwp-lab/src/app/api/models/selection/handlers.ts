import { ModelRuntimeError } from "../../../../lib/models/runtime/errors";
import type { Selection } from "../../../../lib/models/runtime/schemas";

type Dependencies = {
  readonly validate: (sessionId: string, selection: Selection, signal: AbortSignal) => Promise<void>;
  readonly get: (sessionId: string) => Selection | undefined;
  readonly set: (sessionId: string, selection: Selection) => boolean;
  readonly clear: (sessionId: string) => boolean;
  readonly clearMatching: (sessionId: string, selection: Selection) => boolean;
};

export function createSelectionHandlers(dependencies: Dependencies) {
  return {
    async read(sessionId: string, signal: AbortSignal): Promise<{ readonly selection: Selection | null }> {
      const selection = dependencies.get(sessionId);
      if (selection === undefined) return { selection: null };
      try {
        await dependencies.validate(sessionId, selection, signal);
        return { selection };
      } catch (error) {
        if (error instanceof ModelRuntimeError && error.code === "model_unavailable") {
          dependencies.clearMatching(sessionId, selection);
          return { selection: null };
        }
        throw error;
      }
    },
    async write(sessionId: string, selection: Selection, signal: AbortSignal): Promise<{ readonly selection: Selection }> {
      try {
        await dependencies.validate(sessionId, selection, signal);
      } catch (error) {
        if (error instanceof ModelRuntimeError && error.code === "model_unavailable") dependencies.clearMatching(sessionId, selection);
        throw error;
      }
      if (!dependencies.set(sessionId, selection)) throw new ModelRuntimeError("session_missing");
      return { selection };
    },
  };
}
