import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { z } from "zod";
import { ModelRuntimeError } from "../../runtime/errors";

type Platform = "win32" | "linux" | "darwin";
type Architecture = "x64" | "arm64";
type LinuxLibc = "gnu" | "musl";
type Resolver = (id: string) => string;
type PlatformPackageContract = { readonly packageName: string; readonly directoryName: string; readonly binName: string; readonly binaryFile: string };

const EXPECTED_VERSION = "1.0.80";
const copilotPackageSchema = z.object({ version: z.literal(EXPECTED_VERSION), bin: z.object({ copilot: z.literal("npm-loader.js") }).strict() }).passthrough();

export type BundledCopilotRuntime = { readonly loaderPath: string; readonly executablePath: string; readonly packageName: string };
export type CopilotPackageLocator = {
  readonly cwd: () => string;
  readonly exists: (path: string) => boolean;
  readonly resolve: (...parts: readonly string[]) => string;
};
export type CopilotRuntimeDependencies = CopilotPackageLocator & {
  readonly read: (path: string) => string;
  readonly realpath: (path: string) => string;
  readonly dirname: (path: string) => string;
  readonly resolve: (...parts: readonly string[]) => string;
  readonly relative: (from: string, to: string) => string;
  readonly isAbsolute: (path: string) => boolean;
};

function platformContract(platform: Platform, architecture: Architecture, libc: LinuxLibc): PlatformPackageContract {
  const suffix = platform === "linux" ? `${libc === "musl" ? "linuxmusl" : "linux"}-${architecture}` : `${platform}-${architecture}`;
  const directoryName = `copilot-${suffix}`;
  return { packageName: `@github/${directoryName}`, directoryName, binName: directoryName, binaryFile: platform === "win32" ? "copilot.exe" : "copilot" };
}

function platformPackageSchema(contract: PlatformPackageContract) {
  return z.object({
    name: z.literal(contract.packageName),
    version: z.literal(EXPECTED_VERSION),
    bin: z.object({ [contract.binName]: z.literal(contract.binaryFile) }).strict(),
    exports: z.object({ ".": z.literal(`./${contract.binaryFile}`), "./sdk": z.object({ types: z.literal("./sdk/index.d.ts"), import: z.literal("./sdk/index.js") }).strict() }).strict(),
  }).passthrough();
}

function assertContained(dependencies: CopilotRuntimeDependencies, root: string, child: string, expectedRelative: string | undefined = undefined): void {
  const candidate = dependencies.relative(root, child);
  if (candidate === "" || candidate.startsWith("..") || dependencies.isAbsolute(candidate) || (expectedRelative !== undefined && candidate !== expectedRelative)) {
    throw new ModelRuntimeError("runtime_unavailable");
  }
}

export function findAppLocalCopilotPackage(locator: CopilotPackageLocator): string {
  const cwd = locator.cwd();
  const candidates = [
    locator.resolve(cwd, "node_modules", "@github", "copilot", "package.json"),
    locator.resolve(cwd, "apps", "hwp-lab", "node_modules", "@github", "copilot", "package.json"),
  ];
  const selected = candidates.find((candidate) => locator.exists(candidate));
  if (selected === undefined) throw new ModelRuntimeError("runtime_unavailable");
  return selected;
}

export function resolveBundledCopilotRuntime(platform: Platform, architecture: Architecture, libc: LinuxLibc, resolvePackage: Resolver): BundledCopilotRuntime {
  const contract = platformContract(platform, architecture, libc);
  return { loaderPath: resolvePackage("@github/copilot/npm-loader.js"), executablePath: resolvePackage(contract.packageName), packageName: contract.packageName };
}

export function resolveVerifiedCopilotRuntime(platform: Platform, architecture: Architecture, libc: LinuxLibc, dependencies: CopilotRuntimeDependencies): BundledCopilotRuntime {
  try {
    const copilotPackagePath = dependencies.realpath(findAppLocalCopilotPackage(dependencies));
    const copilotRoot = dependencies.dirname(copilotPackagePath);
    const githubRoot = dependencies.dirname(copilotRoot);
    assertContained(dependencies, githubRoot, copilotRoot, "copilot");
    assertContained(dependencies, copilotRoot, copilotPackagePath, "package.json");
    const copilotPackage = copilotPackageSchema.safeParse(JSON.parse(dependencies.read(copilotPackagePath)));
    if (!copilotPackage.success) throw new ModelRuntimeError("runtime_unavailable");
    const loaderPath = dependencies.realpath(dependencies.resolve(copilotRoot, copilotPackage.data.bin.copilot));
    assertContained(dependencies, copilotRoot, loaderPath);
    const contract = platformContract(platform, architecture, libc);
    const platformRoot = dependencies.realpath(dependencies.resolve(githubRoot, contract.directoryName));
    assertContained(dependencies, githubRoot, platformRoot, contract.directoryName);
    const platformPackage = platformPackageSchema(contract).safeParse(JSON.parse(dependencies.read(dependencies.resolve(platformRoot, "package.json"))));
    if (!platformPackage.success) throw new ModelRuntimeError("runtime_unavailable");
    const executablePath = dependencies.realpath(dependencies.resolve(platformRoot, contract.binaryFile));
    assertContained(dependencies, platformRoot, executablePath);
    return { loaderPath, executablePath, packageName: contract.packageName };
  } catch (error) {
    if (error instanceof ModelRuntimeError) throw error;
    throw new ModelRuntimeError("runtime_unavailable");
  }
}

export function resolveCurrentBundledCopilotRuntime(): BundledCopilotRuntime {
  const platform = process.platform;
  const architecture = process.arch;
  if ((platform !== "win32" && platform !== "linux" && platform !== "darwin") || (architecture !== "x64" && architecture !== "arm64")) throw new ModelRuntimeError("runtime_unavailable");
  const report = process.report?.getReport();
  const header = report !== undefined && typeof report === "object" && "header" in report ? report.header : undefined;
  const libc: LinuxLibc = header !== null && header !== undefined && typeof header === "object" && "glibcVersionRuntime" in header ? "gnu" : "musl";
  return resolveVerifiedCopilotRuntime(platform, architecture, libc, {
    cwd: () => process.cwd(),
    exists: (path) => existsSync(path),
    read: (path) => readFileSync(path, "utf8"),
    realpath: (path) => realpathSync(path),
    dirname,
    resolve,
    relative,
    isAbsolute,
  });
}
