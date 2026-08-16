import "server-only";

import { CopilotClient, RuntimeConnection } from "@github/copilot-sdk";
import type { CopilotClientFactory, CopilotClientOptions, CopilotSessionOptions } from "./copilot";

function sessionOptions(options: CopilotSessionOptions) {
  return {
    model: options.model,
    availableTools: options.availableTools,
    excludedTools: options.excludedTools,
    skipCustomInstructions: options.skipCustomInstructions,
    onPermissionRequest: options.onPermissionRequest,
    systemMessage: options.systemMessage,
  };
}

export const createSdkCopilotClient: CopilotClientFactory = (options: CopilotClientOptions) => {
  const client = new CopilotClient({
    connection: RuntimeConnection.forStdio({ path: options.runtimePath }),
    mode: options.mode,
    workingDirectory: options.workingDirectory,
    baseDirectory: options.baseDirectory,
    env: options.env,
    useLoggedInUser: options.useLoggedInUser,
    logLevel: "none",
  });
  return {
    client: {
      start: () => client.start(),
      listModels: () => client.listModels(),
      createSession: async (config) => {
        const session = await client.createSession(sessionOptions(config));
        return {
          sendAndWait: async (prompt, timeout) => {
            const response = await session.sendAndWait({ prompt }, timeout);
            return response === undefined ? undefined : { content: response.data.content };
          },
          abort: () => session.abort(),
          disconnect: () => session.disconnect(),
        };
      },
      stop: () => client.stop(),
    },
    options,
  };
};
