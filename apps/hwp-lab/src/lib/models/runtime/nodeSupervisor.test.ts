import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createNodeProcessSupervisor } from "./nodeSupervisor";

const childProgram = [
  'const { createHash } = require("node:crypto");',
  "const input = [];",
  'process.stdin.on("data", (chunk) => input.push(chunk));',
  'process.stdin.once("end", () => {',
  "  const bytes = Buffer.concat(input);",
  '  process.stdout.write("progress-one\\n");',
  "  setTimeout(() => {",
  '    process.stdout.write("progress-two\\n");',
  '    process.stdout.end(`end:${bytes.byteLength}:${createHash("sha256").update(bytes).digest("hex")}\\n`);',
  "  }, 25);",
  "});",
].join("\n");

describe("node process supervisor", () => {
  it("writes stdin once through a pipe and reports delayed stdout before completion", async () => {
    const supervisor = createNodeProcessSupervisor();
    const sentinel = "manual-stdin-sentinel-한글-$();&|";
    const expected = `end:${Buffer.byteLength(sentinel, "utf8")}:${createHash("sha256").update(sentinel, "utf8").digest("hex")}`;
    const progress: string[] = [];
    let settled = false;
    let reportFirstProgress: (() => void) | undefined;
    const firstProgress = new Promise<void>((resolve) => {
      reportFirstProgress = resolve;
    });
    const run = supervisor
      .run({
        executable: process.execPath,
        argv: ["-e", childProgram],
        lane: "edit",
        env: { PATH: process.env.PATH },
        stdin: sentinel,
        onStdout: (chunk) => {
          progress.push(Buffer.from(chunk).toString("utf8"));
          reportFirstProgress?.();
        },
        parse: (stdout) => stdout,
      })
      .then((stdout) => {
        settled = true;
        return stdout;
      });

    await firstProgress;
    expect(settled).toBe(false);
    const stdout = await run;
    expect(progress).toEqual(["progress-one\n", "progress-two\n", `${expected}\n`]);
    expect(stdout).toBe(`progress-one\nprogress-two\n${expected}\n`);
    expect(stdout).not.toContain(sentinel);
  });
});
