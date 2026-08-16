import { createHash } from "node:crypto";
import { dirname, relative, resolve } from "node:path";
import { ModelRuntimeError } from "../../runtime/errors";

export function deriveCodexSessionHome(root: string, sessionId: string): string {
  if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId)) throw new ModelRuntimeError("invalid_request");
  const resolvedRoot = resolve(root);
  const home = resolve(resolvedRoot, createHash("sha256").update(sessionId, "utf8").digest("hex"));
  if (dirname(home) !== resolvedRoot || relative(resolvedRoot, home).startsWith("..")) throw new ModelRuntimeError("invalid_request");
  return home;
}
