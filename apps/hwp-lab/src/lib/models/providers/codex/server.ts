import "server-only";

import { getGlobalSessionStore } from "../../runtime/session";
import { getNodeCodexService } from "./node";
import { createCodexHandlers, type CodexHandlers } from "./routes";

function environment(): { readonly nodeEnv: "development" | "production" | "test"; readonly localControl: string | undefined } {
  switch (process.env.NODE_ENV) {
    case "production":
      return { nodeEnv: "production", localControl: process.env.AUTO_HWP_LOCAL_MODEL_CONTROL };
    case "test":
      return { nodeEnv: "test", localControl: process.env.AUTO_HWP_LOCAL_MODEL_CONTROL };
    default:
      return { nodeEnv: "development", localControl: process.env.AUTO_HWP_LOCAL_MODEL_CONTROL };
  }
}

declare global {
  var autoHwpCodexHandlers: Promise<CodexHandlers> | undefined;
}

export function getGlobalCodexHandlers(): Promise<CodexHandlers> {
  globalThis.autoHwpCodexHandlers ??= Promise.resolve(createCodexHandlers({ sessions: getGlobalSessionStore(), serviceForSession: getNodeCodexService, environment: environment() }));
  return globalThis.autoHwpCodexHandlers;
}
