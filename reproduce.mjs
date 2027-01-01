import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
assert.ok(Number(process.versions.node.split(".")[0]) >= 22, "Install Node 24");
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit" });
if (
  !existsSync("node_modules/playwright-core") ||
  !existsSync("node_modules/ajv") ||
  !existsSync("node_modules/esbuild")
) {
  if (process.platform === "win32") run("cmd.exe", ["/d", "/c", "npm ci"]);
  else run("npm", ["ci"]);
}
if (!existsSync("proof/upstream/.git"))
  run("git", [
    "clone",
    "--no-checkout",
    "https://github.com/cognizant-ai-labs/agentic-web.git",
    "proof/upstream",
  ]);
run(process.execPath, ["build.mjs"]);
const r = spawnSync(
  process.execPath,
  ["cli.mjs", "compare", "examples/harbor.json"],
  { encoding: "utf8" },
);
assert.equal(r.status, 1, r.stderr);
const report = JSON.parse(r.stdout);
assert.deepEqual(
  report.runs.map((row) => row.map((x) => x.verdict)),
  [
    ["Pass", "Pass", "Pass"],
    ["Breaks", "Pass", "Pass"],
    ["Pass", "Pass", "Pass"],
  ],
);
console.log(report.environment, report.markdown);
writeFileSync("dist/reproduction.json", r.stdout);
