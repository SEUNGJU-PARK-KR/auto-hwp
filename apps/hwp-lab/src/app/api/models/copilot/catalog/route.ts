import { copilotRouteHandlers } from "../productionHandlers";

export async function GET(request: Request): Promise<Response> {
  return copilotRouteHandlers.catalog(request);
}
