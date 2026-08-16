import { ModelRuntimeError } from "./errors";
import type { PublicErrorCode } from "./schemas";

const OUTPUT_LIMIT_BYTES = 1_048_576;
export const MAX_STDIN_BYTES = 65_536;
const LANE_TIMEOUT_MS = { auth: 600_000, edit: 25_000 } as const;
const CHILD_ENV_KEYS = new Set([
  "APPDATA",
  "CI",
  "CODEX_HOME",
  "HOME",
  "LANG",
  "LC_ALL",
  "LOCALAPPDATA",
  "NO_COLOR",
  "NODE_ENV",
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "TEMP",
  "TERM",
  "TMP",
  "USERPROFILE",
  "WINDIR",
]);

export class RuntimeBoundaryError extends ModelRuntimeError {
  readonly name = "RuntimeBoundaryError";
}

export type SpawnRequest = {
  readonly executable: string;
  readonly argv: readonly string[];
  readonly cwd: string | undefined;
  readonly env: NodeJS.ProcessEnv;
  readonly shell: false;
  readonly windowsHide: true;
  readonly stdin: Uint8Array | undefined;
};

export type SpawnCallbacks = {
  readonly stdout: (chunk: Uint8Array) => void;
  readonly stderr: (chunk: Uint8Array) => void;
  readonly stdinError: (error: Error) => void;
  readonly error: (error: Error) => void;
  readonly exit: (code: number | null) => void;
};

export type SpawnedProcess = { readonly pid: number | undefined; readonly kill: () => void };
export type SpawnAdapter = (request: SpawnRequest, callbacks: SpawnCallbacks) => SpawnedProcess;

type SupervisorDependencies = {
  readonly spawn: SpawnAdapter;
  readonly terminate: (process: SpawnedProcess, platform: NodeJS.Platform) => Promise<void>;
  readonly removeTemp: (path: string) => Promise<void>;
  readonly platform: NodeJS.Platform;
};

export type RunRequest<Result> = {
  readonly executable: string;
  readonly argv: readonly string[];
  readonly lane: "auth" | "edit";
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly tempDirectory?: string;
  readonly signal?: AbortSignal;
  readonly stdin?: string;
  readonly onStdout?: (chunk: Uint8Array) => void;
  readonly parse: (stdout: string) => Result;
};

export interface ProcessSupervisor {
  run<Result>(request: RunRequest<Result>): Promise<Result>;
}

export function childEnvironment(source: Readonly<Record<string, string | undefined>>): NodeJS.ProcessEnv {
  const requestedNodeEnvironment = source.NODE_ENV;
  const nodeEnvironment =
    requestedNodeEnvironment === "development" || requestedNodeEnvironment === "production" || requestedNodeEnvironment === "test"
      ? requestedNodeEnvironment
      : process.env.NODE_ENV;
  const result: NodeJS.ProcessEnv = { NODE_ENV: nodeEnvironment };
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && CHILD_ENV_KEYS.has(key)) result[key] = value;
  }
  return result;
}

function nativeErrorCode(error: Error): "ENOENT" | "EACCES" | undefined {
  if (!("code" in error)) return undefined;
  if (error.code === "ENOENT" || error.code === "EACCES") return error.code;
  return undefined;
}

function mapSpawnError(error: Error): PublicErrorCode {
  switch (nativeErrorCode(error)) {
    case "ENOENT":
      return "runtime_unavailable";
    case "EACCES":
      return "runtime_permission_denied";
    case undefined:
      return "runtime_failed";
    default:
      return "runtime_failed";
  }
}

export function windowsTreeKillSpec(pid: number): { readonly executable: "taskkill.exe"; readonly argv: readonly string[]; readonly shell: false } {
  return { executable: "taskkill.exe", argv: ["/PID", String(pid), "/T", "/F"], shell: false };
}

function encodeStdin(stdin: string | undefined): Uint8Array | undefined {
  if (stdin === undefined) return undefined;
  if (typeof stdin !== "string") throw new RuntimeBoundaryError("invalid_request");
  const bytes = Buffer.from(stdin, "utf8");
  if (bytes.byteLength > MAX_STDIN_BYTES) throw new RuntimeBoundaryError("invalid_request");
  return bytes;
}

export function createProcessSupervisor(dependencies: SupervisorDependencies): ProcessSupervisor {
  return {
    async run<Result>(request: RunRequest<Result>): Promise<Result> {
      try {
        const stdin = encodeStdin(request.stdin);
        return await new Promise<Result>((resolve, reject) => {
          let settled = false;
          let stopping = false;
          let outputBytes = 0;
          const stdout: Uint8Array[] = [];
          let process: SpawnedProcess | undefined;

          const finish = (result: { readonly value: Result } | { readonly error: RuntimeBoundaryError }): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            request.signal?.removeEventListener("abort", onAbort);
            if ("value" in result) resolve(result.value);
            else reject(result.error);
          };
          const stop = (code: PublicErrorCode): void => {
            if (settled || stopping) return;
            if (process === undefined) {
              finish({ error: new RuntimeBoundaryError(code) });
              return;
            }
            stopping = true;
            void dependencies.terminate(process, dependencies.platform).then(
              () => {
                stopping = false;
                finish({ error: new RuntimeBoundaryError(code) });
              },
              () => {
                stopping = false;
                finish({ error: new RuntimeBoundaryError(code) });
              },
            );
          };
          const append = (target: Uint8Array[] | undefined, chunk: Uint8Array): boolean => {
            if (settled || stopping) return false;
            outputBytes += chunk.byteLength;
            if (outputBytes > OUTPUT_LIMIT_BYTES) {
              stop("runtime_output_limit");
              return false;
            }
            target?.push(chunk);
            return true;
          };
          const appendStdout = (chunk: Uint8Array): void => {
            if (!append(undefined, chunk)) return;
            try {
              request.onStdout?.(chunk);
            } catch {
              stop("runtime_failed");
              return;
            }
            stdout.push(chunk);
          };
          const onAbort = (): void => stop("runtime_cancelled");
          const timeout = setTimeout(() => stop("runtime_timeout"), LANE_TIMEOUT_MS[request.lane]);

          if (request.signal?.aborted === true) {
            finish({ error: new RuntimeBoundaryError("runtime_cancelled") });
            return;
          }
          request.signal?.addEventListener("abort", onAbort, { once: true });
          try {
            process = dependencies.spawn(
              {
                executable: request.executable,
                argv: request.argv,
                cwd: request.cwd,
                env: childEnvironment(request.env),
                shell: false,
                windowsHide: true,
                stdin,
              },
              {
                stdout: appendStdout,
                stderr: (chunk) => append(undefined, chunk),
                stdinError: () => stop("runtime_failed"),
                error: (error) => {
                  if (!stopping) finish({ error: new RuntimeBoundaryError(mapSpawnError(error)) });
                },
                exit: (code) => {
                  if (settled || stopping) return;
                  if (code !== 0) {
                    finish({ error: new RuntimeBoundaryError("runtime_failed") });
                    return;
                  }
                  try {
                    finish({ value: request.parse(Buffer.concat(stdout).toString("utf8")) });
                  } catch (error) {
                    if (error instanceof Error) finish({ error: new RuntimeBoundaryError("runtime_failed") });
                    else finish({ error: new RuntimeBoundaryError("runtime_failed") });
                  }
                },
              },
            );
          } catch (error) {
            if (error instanceof Error) finish({ error: new RuntimeBoundaryError(mapSpawnError(error)) });
            else finish({ error: new RuntimeBoundaryError("runtime_failed") });
          }
        });
      } finally {
        if (request.tempDirectory !== undefined) await dependencies.removeTemp(request.tempDirectory);
      }
    },
  };
}
