import { execFile } from "node:child_process";
import { chmod } from "node:fs/promises";
import { promisify } from "node:util";
import { ModelRuntimeError } from "../../runtime/errors";

const executeFile = promisify(execFile);

export async function applyOwnerOnlyPermissions(path: string, mode: 0o700 | 0o600): Promise<void> {
  await chmod(path, mode);
  if (process.platform !== "win32") return;
  const username = process.env.USERNAME;
  if (username === undefined || username === "" || /[\u0000\r\n]/.test(username)) throw new ModelRuntimeError("runtime_permission_denied");
  const grant = mode === 0o700 ? `${username}:(OI)(CI)F` : `${username}:F`;
  try {
    await executeFile("icacls.exe", [path, "/inheritance:r", "/grant:r", grant], { windowsHide: true, timeout: 5_000, maxBuffer: 4_096 });
  } catch {
    throw new ModelRuntimeError("runtime_permission_denied");
  }
}
