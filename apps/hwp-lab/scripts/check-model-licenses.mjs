import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appRoot = new URL("..", import.meta.url);
const repositoryRoot = new URL("../../..", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", appRoot), "utf8"));
const lock = JSON.parse(await readFile(new URL("package-lock.json", appRoot), "utf8"));

const expectedRuntimePackages = {
  "@github/copilot-sdk": { version: "1.0.11", license: "MIT" },
  "@github/copilot": { version: "1.0.80", license: "SEE LICENSE IN LICENSE.md" },
  "@openai/codex": { version: "0.147.0", license: "Apache-2.0" },
  ky: { version: "1.10.0", license: "MIT" },
  zod: { version: "4.4.3", license: "MIT" },
};

assert.equal(manifest.engines?.node, ">=20.19", "the app must declare its supported Node floor");

for (const [packageName, expected] of Object.entries(expectedRuntimePackages)) {
  assert.equal(manifest.dependencies?.[packageName], expected.version, `${packageName} must be exact-pinned`);
  const resolved = lock.packages?.[`node_modules/${packageName}`];
  assert.equal(resolved?.version, expected.version, `${packageName} lock version must match the manifest`);
  assert.equal(resolved?.license, expected.license, `${packageName} license metadata must match the approved license`);
}

const [copilotLicense, notice, policy] = await Promise.all([
  readFile(new URL("node_modules/@github/copilot/LICENSE.md", appRoot), "utf8"),
  readFile(new URL("NOTICE", repositoryRoot), "utf8"),
  readFile(new URL("docs/LICENSE-POLICY.md", repositoryRoot), "utf8"),
]);

assert.match(copilotLicense, /^GitHub Copilot CLI License/m, "the installed Copilot CLI license must be present");
assert.ok(notice.includes(copilotLicense), "NOTICE must retain the complete unmodified Copilot CLI license");
assert.match(policy, /@github\/copilot@1\.0\.80/);
assert.match(policy, /unmodified bundled redistribution/i);

console.log("model-runtime licenses and exact pins verified");
