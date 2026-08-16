import "server-only";

import { getCopilotService } from "../../../lib/models/providers/copilot/server";
import { getNodeCodexService } from "../../../lib/models/providers/codex/node";
import { getGlobalOpenRouterServer } from "../../../lib/models/providers/openrouter/server";
import { getGlobalSessionStore } from "../../../lib/models/runtime/session";
import { createProviderRegistry, type ProviderRegistry } from "./provider-registry";

export function getGlobalProviderRegistry(): ProviderRegistry {
  globalThis.autoHwpProviderRegistry ??= createProviderRegistry({
    openRouter: {
      keyFor: (sessionId) => getGlobalSessionStore().getOpenRouterKey(sessionId),
      requireModel: (sessionId, key, modelId, options) => getGlobalOpenRouterServer().catalog.requireModel(sessionId, key, modelId, options),
      complete: (request) => getGlobalOpenRouterServer().direct.complete(request),
      agentStream: (request) => getGlobalOpenRouterServer().direct.agentStream(request),
    },
    copilot: {
      connected: (sessionId) => getCopilotService().status(sessionId).credential.state === "connected",
      catalog: (sessionId) => getCopilotService().catalog(sessionId),
      infer: (input) => getCopilotService().infer(input),
    },
    codex: {
      connected: async (sessionId, signal) => (await getNodeCodexService(sessionId)).status(signal).then((status) => status.connected),
      catalog: async (sessionId, signal) => (await getNodeCodexService(sessionId)).catalog(signal),
      execute: async (input) => (await getNodeCodexService(input.sessionId)).execute(input),
    },
  });
  return globalThis.autoHwpProviderRegistry;
}
