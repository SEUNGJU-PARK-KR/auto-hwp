import { describe, expect, it } from "vitest";
import { resolveBundledCopilotRuntime } from "./runtime";

describe("bundled Copilot platform resolution", () => {
  it.each([
    ["win32", "x64", "gnu", "@github/copilot-win32-x64"],
    ["linux", "x64", "gnu", "@github/copilot-linux-x64"],
    ["linux", "arm64", "musl", "@github/copilot-linuxmusl-arm64"],
  ] as const)("resolves the app-local loader and exact %s/%s package", (platform, architecture, libc, packageName) => {
    const requested: string[] = [];
    const runtime = resolveBundledCopilotRuntime(platform, architecture, libc, (id) => { requested.push(id); return `resolved:${id}`; });

    expect(runtime).toEqual({ loaderPath: "resolved:@github/copilot/npm-loader.js", executablePath: `resolved:${packageName}`, packageName });
    expect(requested).toEqual(["@github/copilot/npm-loader.js", packageName]);
  });
});
