import { getCopilotService } from "@/lib/models/providers/copilot/server";
import { createCopilotRouteHandlers } from "./handlers";
import { apiError, mutationAllowed, noStoreJson, readAllowed, sessionFor } from "./http";

export const copilotRouteHandlers = createCopilotRouteHandlers({
  service: getCopilotService,
  mutationAllowed,
  readAllowed,
  sessionFor,
  apiError,
  noStoreJson,
});
