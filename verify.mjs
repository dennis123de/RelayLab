import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "./sdk/validate.mjs";
import { assess, bundle, changes } from "./site/evidence.js";
const json = (file) =>
  JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const s = validate(json("examples/harbor.json"));
for (const invalid of [
  { version: 2 },
  { consent: "yes" },
  { action: "delete" },
  { action: "reserve_unit" },
  { callers: [] },
  { site: "https://example.com" },
  { extra: "x" },
])
  assert.throws(() => validate({ ...s, ...invalid }));
const receipt = {
  action: s.action,
  receipt: "succeeded",
  fields: { tours: 4 },
};
for (const [patch, verdict] of [
  [{}, "Pass"],
  [{ consent: false }, "Inconclusive"],
  [{ duplicate: true, traceStatus: "ok" }, "Breaks"],
  [{ action: "wrong" }, "Breaks"],
  [{ fields: {} }, "Breaks"],
  [{ fields: { tours: 0 } }, "Breaks"],
  [{ receipt: null, answer: "Success" }, "Inconclusive"],
  [{ fields: undefined }, "Inconclusive"],
])
  assert.equal(assess(s, { ...receipt, ...patch }).verdict, verdict);
assert.equal(
  changes(
    [
      [{ verdict: "Pass" }],
      [{ verdict: "Inconclusive" }],
      [{ verdict: "Pass" }],
    ],
    ["caller"],
  )[0].update,
  "Inconclusive",
);
const temp = mkdtempSync(join(tmpdir(), "relaylab-tests-"));
const output = [];
function check(cmd, file, expected, env = {}) {
  const run = spawnSync(process.execPath, ["cli.mjs", cmd, file], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  assert.equal(run.status, expected, run.stderr + " " + run.stdout.slice(-450));
  return JSON.parse(run.stdout);
}
try {
  const test = join(temp, "case.json");
  for (const name of ["harbor", "missing", "inventory"]) {
    const data = check("compare", "examples/" + name + ".json", 1);
    const expected =
      name === "harbor"
        ? ["Breaks", "Pass", "Pass"]
        : ["Breaks", "Breaks", "Breaks"];
    assert.deepEqual(
      data.runs.map((r) => r.map((x) => x.verdict)),
      [Array(3).fill("Pass"), expected, Array(3).fill("Pass")],
    );
    assert.ok(
      data.changes.every((x) =>
        x.update === "Newly broken"
          ? x.rollback === "Recovered"
          : x.update === "Unchanged",
      ),
    );
    output.push(data);
    writeFileSync(test, JSON.stringify(data));
    assert.equal(check("replay", test, 1).matches, true);
    console.log(name, data.elapsedMs, "ms, replay matched");
  }
  const data = output[0];
  const secret = "PRIVATE_CANARY";
  const f = { action: "website_" + secret, defs: [], refs: [] };
  const def = { name: f.action, toolbox: f.action };
  const report = bundle({
    ...data,
    inputs: [f, { ...f, defs: [def], refs: [def.name] }],
    agent: secret,
    cookie: secret,
    token: secret,
    privateMessage: secret,
    path: secret,
    runs: data.runs.map((row) =>
      row.map((e) => ({
        ...e,
        error: "Duplicate website tool: " + secret,
        message: secret,
      })),
    ),
  });
  assert.ok(!JSON.stringify(report).includes(secret));
  writeFileSync(test, JSON.stringify(report));
  assert.equal(check("replay", test, 1).matches, true);
  writeFileSync(test, JSON.stringify({ ...s, callers: ["7d00d2b"] }));
  check("run", test, 0);
  writeFileSync(test, JSON.stringify({ ...s, consent: false }));
  assert.ok(
    check("run", test, 2)
      .runs.flat()
      .every((r) => !r.requests.length),
  );
  writeFileSync(test, "{}");
  assert.equal(check("compare", test, 2).stage, "Setup");
  const profiles = join(temp, "profiles");
  mkdirSync(profiles);
  assert.equal(
    check("compare", "examples/harbor.json", 2, {
      RELAYLAB_TIMEOUT_MS: "1",
      TMP: profiles,
      TEMP: profiles,
      TMPDIR: profiles,
    }).stage,
    "Browser",
  );
  assert.equal(
    readdirSync(profiles).filter((x) => x.includes("profile")).length,
    0,
  );
  writeFileSync("dist/benchmarks.json", JSON.stringify(output, null, 2));
  console.log(
    "27 fixture verdicts verified, 3 clean replays, redaction, consent, exit codes and timeout passed",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
