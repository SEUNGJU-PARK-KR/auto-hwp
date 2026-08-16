import "server-only";
import { randomBytes } from "node:crypto";
import { getGlobalSessionStore } from "../../runtime/session";
import { createOpenRouterAuth } from "./auth";
import { createOpenRouterCatalog } from "./catalog";
import { createOpenRouterDirectAdapter } from "./direct";
import { createKyOpenRouterHttp } from "./http";
import { createOpenRouterHandlers, type OpenRouterHandlers } from "./routes";

export type OpenRouterServer = {
  readonly handlers: OpenRouterHandlers;
  readonly catalog: ReturnType<typeof createOpenRouterCatalog>;
  readonly direct: ReturnType<typeof createOpenRouterDirectAdapter>;
};

declare global {
  var autoHwpOpenRouterServer: OpenRouterServer | undefined;
}

export function getGlobalOpenRouterServer(): OpenRouterServer {
  globalThis.autoHwpOpenRouterServer ??= (() => {
    const http = createKyOpenRouterHttp();
    const catalog = createOpenRouterCatalog({ http, now: Date.now });
    const sessionStore = getGlobalSessionStore();
    return {
      catalog,
      direct: createOpenRouterDirectAdapter(http),
      handlers: createOpenRouterHandlers({
        sessionStore,
        auth: createOpenRouterAuth({ now: Date.now, randomBytes: () => randomBytes(32) }),
        catalog,
        http,
        environment: {
          nodeEnv: process.env.NODE_ENV === "production" ? "production" : process.env.NODE_ENV === "test" ? "test" : "development",
          localControl: process.env.AUTO_HWP_LOCAL_MODEL_CONTROL,
        },
      }),
    };
  })();
  return globalThis.autoHwpOpenRouterServer;
}
