import { createRequire } from "node:module";

type Platform = "win32" | "linux" | "darwin";
type Architecture = "x64" | "arm64";
type LinuxLibc = "gnu" | "musl";
type Resolver = (id: string) => string;

export type BundledCopilotRuntime = { readonly loaderPath: string; readonly executablePath: string; readonly packageName: string };

function platformPackage(platform: Platform, architecture: Architecture, libc: LinuxLibc): string {
  switch (platform) {
    case "win32":
      return `@github/copilot-win32-${architecture}`;
    case "darwin":
      return `@github/copilot-darwin-${architecture}`;
    case "linux":
      return `@github/copilot-${libc === "musl" ? "linuxmusl" : "linux"}-${architecture}`;
  }
}

export function resolveBundledCopilotRuntime(platform: Platform, architecture: Architecture, libc: LinuxLibc, resolvePackage: Resolver): BundledCopilotRuntime {
  const packageName = platformPackage(platform, architecture, libc);
  return { loaderPath: resolvePackage("@github/copilot/npm-loader.js"), executablePath: resolvePackage(packageName), packageName };
}

export function resolveCurrentBundledCopilotRuntime(): BundledCopilotRuntime {
  const platform = process.platform;
  const architecture = process.arch;
  if ((platform !== "win32" && platform !== "linux" && platform !== "darwin") || (architecture !== "x64" && architecture !== "arm64")) {
    throw new RangeError("unsupported Copilot bundled platform");
  }
  const report = process.report?.getReport();
  const header = report !== undefined && typeof report === "object" && "header" in report ? report.header : undefined;
  const libc: LinuxLibc = header !== null && header !== undefined && typeof header === "object" && "glibcVersionRuntime" in header ? "gnu" : "musl";
  return resolveBundledCopilotRuntime(platform, architecture, libc, createRequire(import.meta.url).resolve);
}
