import { ModelRuntimeError, toPublicError } from "../../../../lib/models/runtime/errors";
import type { CopilotStatus, DeviceInfo, PublicCopilotModel } from "../../../../lib/models/providers/copilot/copilot";
import type { PublicErrorCode } from "../../../../lib/models/runtime/schemas";

type RouteSession = { readonly id: string; readonly cookie: string | undefined };

export type CopilotRouteService = {
  connect(sessionId: string): Promise<DeviceInfo>;
  status(sessionId: string): CopilotStatus;
  catalog(sessionId: string): Promise<readonly PublicCopilotModel[]>;
  disconnect(sessionId: string): Promise<void>;
};

export type CopilotRouteDependencies = {
  readonly service: () => CopilotRouteService;
  readonly mutationAllowed: (request: Request) => Response | undefined;
  readonly readAllowed: (request: Request) => Response | undefined;
  readonly sessionFor: (request: Request, create: boolean) => RouteSession | undefined;
  readonly apiError: (code: PublicErrorCode, status: number) => Response;
  readonly noStoreJson: (value: unknown, cookie?: string) => Response;
};

export function createCopilotRouteHandlers(dependencies: CopilotRouteDependencies) {
  return {
    async connect(request: Request): Promise<Response> {
      const denied = dependencies.mutationAllowed(request);
      if (denied !== undefined) return denied;
      const session = dependencies.sessionFor(request, true);
      if (session === undefined) return dependencies.noStoreJson(toPublicError({}), undefined);
      try {
        return dependencies.noStoreJson({ device: await dependencies.service().connect(session.id) }, session.cookie);
      } catch (error) {
        return dependencies.noStoreJson(toPublicError(error instanceof Error ? error : new ModelRuntimeError("runtime_failed")), session.cookie);
      }
    },
    status(request: Request): Response {
      const denied = dependencies.readAllowed(request);
      if (denied !== undefined) return denied;
      const session = dependencies.sessionFor(request, false);
      return session === undefined ? dependencies.apiError("session_missing", 401) : dependencies.noStoreJson(dependencies.service().status(session.id));
    },
    async catalog(request: Request): Promise<Response> {
      const denied = dependencies.readAllowed(request);
      if (denied !== undefined) return denied;
      const session = dependencies.sessionFor(request, false);
      return session === undefined ? dependencies.apiError("session_missing", 401) : dependencies.noStoreJson({ models: await dependencies.service().catalog(session.id) });
    },
    async disconnect(request: Request): Promise<Response> {
      const denied = dependencies.mutationAllowed(request);
      if (denied !== undefined) return denied;
      const session = dependencies.sessionFor(request, false);
      if (session === undefined) return dependencies.apiError("session_missing", 401);
      await dependencies.service().disconnect(session.id);
      return dependencies.noStoreJson({ disconnected: true, globalRevocation: "Use GitHub or Copilot account settings to revoke global credentials." });
    },
  };
}
