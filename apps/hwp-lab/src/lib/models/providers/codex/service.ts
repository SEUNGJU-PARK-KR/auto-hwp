import type { Intent } from "@auto-hwp/ai-protocol";
import { ModelRuntimeError } from "../../runtime/errors";
import type { PublicModel } from "../../runtime/schemas";
import type { ProcessSupervisor } from "../../runtime/supervisor";
import { codexExecArgv, intentOutputSchema, parseCodexCatalog, parseCodexTerminalEvents, parseTerminalIntents } from "./contracts";

const CATALOG_TTL_MS = 5 * 60 * 1_000;
const CONFIG = 'forced_login_method = "chatgpt"\ncli_auth_credentials_store = "file"\n';

export type CodexCli = { readonly node: string; readonly bin: string; readonly version: string };

type Files = {
  readonly mkdir: (path: string) => Promise<void>;
  readonly write: (path: string, value: string) => Promise<void>;
  readonly read: (path: string) => Promise<string>;
  readonly remove: (path: string) => Promise<void>;
  readonly chmod: (path: string, mode: 0o700 | 0o600) => Promise<void>;
};

type Dependencies = {
  readonly cli: CodexCli;
  readonly appHome: string;
  readonly now: () => number;
  readonly makeTemp: () => Promise<string>;
  readonly join: (path: string, child: string) => string;
  readonly files: Files;
  readonly supervisor: ProcessSupervisor;
};

export type CodexService = {
  readonly login: (signal?: AbortSignal) => Promise<void>;
  readonly status: (signal?: AbortSignal) => Promise<{ readonly connected: boolean }>;
  readonly logout: (signal?: AbortSignal) => Promise<void>;
  readonly catalog: (signal?: AbortSignal) => Promise<readonly PublicModel[]>;
  readonly execute: (input: { readonly modelId: string; readonly prompt: string; readonly signal?: AbortSignal }) => Promise<readonly Intent[]>;
};

function childEnvironment(home: string): Readonly<Record<string, string | undefined>> {
  return { CODEX_HOME: home, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
}

export function createCodexService(dependencies: Dependencies): CodexService {
  let cache: { readonly models: readonly PublicModel[]; readonly at: number } | undefined;

  const configPath = dependencies.join(dependencies.appHome, "config.toml");
  const authPath = dependencies.join(dependencies.appHome, "auth.json");

  async function prepareHome(): Promise<void> {
    await dependencies.files.mkdir(dependencies.appHome);
    await dependencies.files.chmod(dependencies.appHome, 0o700);
    await dependencies.files.write(configPath, CONFIG);
    await dependencies.files.chmod(configPath, 0o600);
  }

  async function run<Result>(input: { readonly argv: readonly string[]; readonly lane: "auth" | "edit"; readonly signal?: AbortSignal; readonly cwd?: string; readonly stdin?: string; readonly parse: (stdout: string) => Result }): Promise<Result> {
    return dependencies.supervisor.run({
      executable: dependencies.cli.node,
      argv: [dependencies.cli.bin, ...input.argv],
      lane: input.lane,
      env: childEnvironment(dependencies.appHome),
      cwd: input.cwd,
      stdin: input.stdin,
      signal: input.signal,
      parse: input.parse,
    });
  }

  return {
    async login(signal) {
      await prepareHome();
      await run({ argv: ["login"], lane: "auth", signal, parse: () => undefined });
    },
    async status(signal) {
      await prepareHome();
      await run({ argv: ["login", "status"], lane: "auth", signal, parse: () => undefined });
      return { connected: true };
    },
    async logout(signal) {
      await prepareHome();
      await run({ argv: ["logout"], lane: "auth", signal, parse: () => undefined });
      await dependencies.files.remove(authPath);
      cache = undefined;
    },
    async catalog(signal) {
      if (cache !== undefined && dependencies.now() - cache.at < CATALOG_TTL_MS) return cache.models;
      await prepareHome();
      let models: readonly PublicModel[];
      try {
        models = await run({ argv: ["debug", "models"], lane: "auth", signal, parse: parseCodexCatalog });
      } catch (error) {
        if (error instanceof ModelRuntimeError && (error.code === "runtime_unavailable" || error.code === "runtime_permission_denied")) throw new ModelRuntimeError("runtime_unavailable");
        throw new ModelRuntimeError("catalog_unavailable");
      }
      cache = { models, at: dependencies.now() };
      return models;
    },
    async execute(input) {
      if (cache === undefined || dependencies.now() - cache.at >= CATALOG_TTL_MS || !cache.models.some((model) => model.id === input.modelId)) {
        throw new ModelRuntimeError("model_unavailable");
      }
      const cwd = await dependencies.makeTemp();
      const outputPath = dependencies.join(cwd, "last.json");
      const schemaPath = dependencies.join(cwd, "schema.json");
      try {
        await dependencies.files.write(schemaPath, intentOutputSchema());
        await run({ argv: codexExecArgv(outputPath, schemaPath, input.modelId), lane: "edit", signal: input.signal, cwd, stdin: input.prompt, parse: parseCodexTerminalEvents });
        return parseTerminalIntents(await dependencies.files.read(outputPath));
      } finally {
        await dependencies.files.remove(cwd);
      }
    },
  };
}
