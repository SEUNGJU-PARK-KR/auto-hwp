import { describe, expect, it } from "vitest";
import { findAppLocalCopilotPackage, resolveBundledCopilotRuntime, resolveVerifiedCopilotRuntime, type CopilotPackageLocator, type CopilotRuntimeDependencies } from "./runtime";

const copilotPackagePath = "C:/app/node_modules/@github/copilot/package.json";
const copilotRoot = "C:/app/node_modules/@github/copilot";
const githubRoot = "C:/app/node_modules/@github";
const platformRoot = "C:/app/node_modules/@github/copilot-win32-x64";

function dependencies(rootManifest: string, platformManifest: string, realpath: (path: string) => string = (path) => path): CopilotRuntimeDependencies {
  return {
    cwd: () => "C:/app",
    exists: (path) => path === copilotPackagePath,
    read: (path) => path === copilotPackagePath ? rootManifest : platformManifest,
    realpath,
    dirname: (path) => {
      if (path === copilotPackagePath) return copilotRoot;
      if (path === copilotRoot) return githubRoot;
      if (path.endsWith("/package.json")) return path.slice(0, -"/package.json".length);
      return path.slice(0, path.lastIndexOf("/"));
    },
    resolve: (...parts) => parts.join("/"),
    relative: (from, to) => to.startsWith(`${from}/`) ? to.slice(from.length + 1) : "../outside",
    isAbsolute: (path) => /^[A-Za-z]:\//.test(path),
  };
}

function pinnedRootManifest(bin = "npm-loader.js"): string {
  return JSON.stringify({ version: "1.0.80", bin: { copilot: bin } });
}

function pinnedPlatformManifest(bin = "copilot.exe"): string {
  return JSON.stringify({
    name: "@github/copilot-win32-x64",
    version: "1.0.80",
    bin: { "copilot-win32-x64": bin },
    exports: { ".": `./${bin}`, "./sdk": { types: "./sdk/index.d.ts", import: "./sdk/index.js" } },
  });
}

describe("bundled Copilot platform resolution", () => {
  it.each([
    ["app cwd", "C:/app", "C:/app/node_modules/@github/copilot/package.json"],
    ["repository cwd", "C:/repo", "C:/repo/apps/hwp-lab/node_modules/@github/copilot/package.json"],
  ])("selects the first bounded %s package candidate", (_name, cwd, expected) => {
    const checked: string[] = [];
    const locator: CopilotPackageLocator = {
      cwd: () => cwd,
      resolve: (...parts) => parts.join("/"),
      exists: (path) => {
        checked.push(path);
        return path === expected;
      },
    };

    expect(findAppLocalCopilotPackage(locator)).toBe(expected);
    expect(checked).toEqual([
      `${cwd}/node_modules/@github/copilot/package.json`,
      ...(expected.startsWith(`${cwd}/apps/`) ? [`${cwd}/apps/hwp-lab/node_modules/@github/copilot/package.json`] : []),
    ]);
  });

  it("rejects a cwd without either allowed package candidate", () => {
    const locator: CopilotPackageLocator = { cwd: () => "C:/empty", resolve: (...parts) => parts.join("/"), exists: () => false };

    let error: unknown;
    try {
      findAppLocalCopilotPackage(locator);
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "runtime_unavailable" });
  });

  it.each([
    ["win32", "x64", "gnu", "@github/copilot-win32-x64"],
    ["linux", "x64", "gnu", "@github/copilot-linux-x64"],
    ["linux", "arm64", "musl", "@github/copilot-linuxmusl-arm64"],
  ] as const)("maps exact %s/%s packages", (platform, architecture, libc, packageName) => {
    const requested: string[] = [];
    const runtime = resolveBundledCopilotRuntime(platform, architecture, libc, (id) => { requested.push(id); return `resolved:${id}`; });

    expect(runtime).toEqual({ loaderPath: "resolved:@github/copilot/npm-loader.js", executablePath: `resolved:${packageName}`, packageName });
    expect(requested).toEqual(["@github/copilot/npm-loader.js", packageName]);
  });

  it("resolves only the pinned app-local loader and native executable metadata", () => {
    const runtime = resolveVerifiedCopilotRuntime("win32", "x64", "gnu", dependencies(pinnedRootManifest(), pinnedPlatformManifest()));

    expect(runtime).toEqual({ loaderPath: `${copilotRoot}/npm-loader.js`, executablePath: `${platformRoot}/copilot.exe`, packageName: "@github/copilot-win32-x64" });
  });

  it.each([
    ["wrong root version", JSON.stringify({ version: "1.0.81", bin: { copilot: "npm-loader.js" } }), pinnedPlatformManifest(), (path: string) => path],
    ["wrong platform bin", pinnedRootManifest(), pinnedPlatformManifest("other.exe"), (path: string) => path],
    ["loader escape", pinnedRootManifest("../desktop/npm-loader.js"), pinnedPlatformManifest(), (path: string) => path],
    ["native realpath escape", pinnedRootManifest(), pinnedPlatformManifest(), (path: string) => path.endsWith("copilot.exe") ? "C:/desktop/copilot.exe" : path],
  ])("rejects %s without a provider fallback", (_name, rootManifest, platformManifest, realpath) => {
    let error: unknown;
    try {
      resolveVerifiedCopilotRuntime("win32", "x64", "gnu", dependencies(rootManifest, platformManifest, realpath));
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({ code: "runtime_unavailable" });
  });
});
