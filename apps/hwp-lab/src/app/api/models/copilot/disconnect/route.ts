import { copilotRouteHandlers } from "../productionHandlers";

export async function POST(request: Request): Promise<Response> {
  return copilotRouteHandlers.disconnect(request);
}
