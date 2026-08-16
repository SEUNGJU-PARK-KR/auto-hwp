import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const layoutPath = new URL("../src/app/layout.tsx", import.meta.url);
const designPath = new URL("../DESIGN.md", import.meta.url);
const packagePath = new URL("../package.json", import.meta.url);
const licensePolicyPath = new URL("../../../docs/LICENSE-POLICY.md", import.meta.url);
const noticePath = new URL("../../../NOTICE", import.meta.url);
const diagnosticsPath = new URL("../src/components/devtools/DevelopmentDiagnostics.tsx", import.meta.url);
const licenseCheckPath = new URL("./check-model-licenses.mjs", import.meta.url);
const nextConfigPath = new URL("../next.config.mjs", import.meta.url);
const layout = await readFile(layoutPath, "utf8");
const manifest = JSON.parse(await readFile(packagePath, "utf8"));

const expectedRuntimeDependencies = {
  "@github/copilot-sdk": "1.0.11",
  "@github/copilot": "1.0.80",
  "@openai/codex": "0.147.0",
  ky: "1.10.0",
  zod: "4.4.3",
};
const expectedDevDependencies = {
  "react-grab": "0.1.50",
  "react-scan": "0.5.7",
  "react-doctor": "0.9.12",
};

// Given: the model-runtime dependency policy.
// When: the app manifest is read.
// Then: every approved package is exact-pinned in its runtime class.
for (const [packageName, version] of Object.entries(expectedRuntimeDependencies)) {
  assert.equal(manifest.dependencies?.[packageName], version, `${packageName} must be runtime-pinned to ${version}`);
}
for (const [packageName, version] of Object.entries(expectedDevDependencies)) {
  assert.equal(manifest.devDependencies?.[packageName], version, `${packageName} must be dev-pinned to ${version}`);
}
assert.equal(manifest.scripts?.["check:model-licenses"], "node scripts/check-model-licenses.mjs");

// Given: a production root layout.
// When: diagnostics are wired.
// Then: the loader is dynamic and exclusively environment-gated.
for (const diagnosticPackage of ["react-grab", "react-scan", "react-doctor"]) {
  assert.equal(
    layout.includes(diagnosticPackage),
    false,
    `production layout must not statically import ${diagnosticPackage}`,
  );
}
assert.match(layout, /DevelopmentDiagnostics/);

const diagnostics = await readFile(diagnosticsPath, "utf8");
assert.match(diagnostics, /process\.env\.NODE_ENV !== "development"/);
assert.match(diagnostics, /https:\/\/unpkg\.com\/react-grab@0\.1\.50/);
assert.match(diagnostics, /https:\/\/unpkg\.com\/react-scan@0\.5\.7/);
assert.match(diagnostics, /data-ah-dev-diagnostics/);

// Given: redistributable Copilot CLI content.
// When: the license policy and notice are inspected.
// Then: the unmodified bundled CLI attribution is explicit and checkable.
const [design, licensePolicy, notice, licenseCheck, nextConfig] = await Promise.all([
  readFile(designPath, "utf8"),
  readFile(licensePolicyPath, "utf8"),
  readFile(noticePath, "utf8"),
  readFile(licenseCheckPath, "utf8"),
  readFile(nextConfigPath, "utf8"),
]);
assert.match(design, /--ah-bg/);
assert.match(design, /SiteHeader/);
assert.match(design, /privacy-card/);
assert.match(licensePolicy, /@github\/copilot@1\.0\.80/);
assert.match(licensePolicy, /unmodified bundled redistribution/i);
assert.match(notice, /GitHub Copilot CLI/);
assert.match(licenseCheck, /@github\/copilot/);
assert.match(licenseCheck, /LICENSE\.md/);

// Given: the development-only diagnostics CDN.
// When: the CSP is assembled.
// Then: it is allowed only by the existing development branch, never production.
assert.match(nextConfig, /isDevelopment \? " https:\/\/unpkg\.com" : ""/);

// Given: pinned native provider runtimes.
// When: Next prepares the production server bundle.
// Then: it externalizes and traces the exact runtime packages instead of placing them in client code.
for (const packageName of [
  "@github/copilot-sdk",
  "@github/copilot",
  "@github/copilot-win32-x64",
  "@github/copilot-win32-arm64",
  "@github/copilot-darwin-x64",
  "@github/copilot-darwin-arm64",
  "@github/copilot-linux-x64",
  "@github/copilot-linux-arm64",
  "@github/copilot-linuxmusl-x64",
  "@github/copilot-linuxmusl-arm64",
  "@openai/codex",
]) {
  assert.equal(nextConfig.includes(`"${packageName}"`), true, `${packageName} must be server-external`);
}
assert.match(nextConfig, /outputFileTracingIncludes/);
assert.match(nextConfig, /@github\/copilot-\*\/\*\*/);
assert.match(nextConfig, /@openai\/codex\/\*\*/);

console.log(`model-runtime baseline passed for ${appRoot}`);
