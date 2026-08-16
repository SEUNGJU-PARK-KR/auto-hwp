import { z } from "zod";
import { ModelRuntimeError } from "../../runtime/errors";
import type { CodexCli } from "./service";

const EXPECTED_VERSION = "0.147.0";
const packageSchema = z.object({ version: z.literal(EXPECTED_VERSION), bin: z.object({ codex: z.literal("bin/codex.js") }).strict() }).passthrough();

export type CodexLoaderDependencies = {
  readonly resolvePackage: (specifier: string) => string;
  readonly read: (path: string) => Promise<string>;
  readonly realpath: (path: string) => Promise<string>;
  readonly dirname: (path: string) => string;
  readonly resolve: (...parts: readonly string[]) => string;
  readonly relative: (from: string, to: string) => string;
  readonly isAbsolute: (path: string) => boolean;
  readonly node: string;
};

export async function resolveAppLocalCodex(dependencies: CodexLoaderDependencies): Promise<CodexCli> {
  try {
    const packagePath = dependencies.resolvePackage("@openai/codex/package.json");
    const packageRoot = dependencies.dirname(await dependencies.realpath(packagePath));
    const parsed = packageSchema.safeParse(JSON.parse(await dependencies.read(packagePath)));
    if (!parsed.success) throw new ModelRuntimeError("runtime_unavailable");
    const bin = await dependencies.realpath(dependencies.resolve(packageRoot, parsed.data.bin.codex));
    const relativeBin = dependencies.relative(packageRoot, bin);
    if (relativeBin === "" || relativeBin.startsWith("..") || dependencies.isAbsolute(relativeBin)) throw new ModelRuntimeError("runtime_unavailable");
    return { node: dependencies.node, bin, version: parsed.data.version };
  } catch (error) {
    if (error instanceof ModelRuntimeError) throw error;
    throw new ModelRuntimeError("runtime_unavailable");
  }
}
