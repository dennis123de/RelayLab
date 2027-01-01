import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
function stable() {
  const raw = JSON.parse(readFileSync("proof/router-proof.json", "utf8"));
  return Object.fromEntries(
    Object.entries(raw.cases).map(([name, { timing, events, ...other }]) => [
      name,
      { ...other, events: events.map(({ at, ...rest }) => rest) },
    ]),
  );
}
const previous = stable();
execFileSync(process.execPath, ["proof/browser.mjs"], { stdio: "inherit" });
assert.deepEqual(stable(), previous);
console.log(
  "Scripted C9 decisions, receipt counts and responses reproduced across four isolated pairs.",
);
