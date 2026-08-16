import { copilotRouteHandlers } from "../productionHandlers";

export function GET(request: Request): Response {
  return copilotRouteHandlers.status(request);
}
