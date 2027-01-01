import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
export function detect(e) {
  const trace = e.trace?.tools?.find((x) => x.toolKind === "remote network");
  const served = (path) =>
    e.partnerLog?.some((x) => x.path === path && x.status === 200);
  const posted = e.router?.filter((x) => x.kind === "chat") ?? [];
  const returned =
    posted.filter((x) => x.role === "caller").at(-1)?.lastToolResult ?? "";
  const receipts = [];
  for (const x of posted.filter((x) => x.role === "partner")) {
    try {
      const a = JSON.parse(x.lastToolResult);
      if (
        a.action ===
        "http://localhost:8081/marrow_point_harbor_tours#get_tours_state"
      )
        receipts.push(a);
    } catch {}
  }
  const r = receipts[0];
  const facts = Object.keys(r?.result?.pageFacts ?? {}).length;
  const evidence = {
    traceStatus: trace?.status,
    partnerPage: !!served("/index.html"),
    receipts: receipts.length,
    facts,
    answer: e.finalAnswer,
  };
  let verdict = "INCONCLUSIVE";
  if (
    !e.error &&
    e.outcome === "ended" &&
    e.cards === 1 &&
    served("/bridge/action-bridge.html")
  ) {
    if (returned.includes("Duplicate website tool:") && !receipts.length)
      verdict = "DUPLICATE_TOOL";
    else if (
      receipts.length === 1 &&
      r.status === "succeeded" &&
      facts > 0 &&
      evidence.partnerPage
    )
      verdict = "PASS";
  }
  return { verdict, ...evidence };
}
const root = resolve(process.argv[2]),
  rows = {};
for (const id of ["baseline", "broken", "fixed", "control"]) {
  const e = JSON.parse(
    readFileSync(resolve(root, id, "cases/C9-gh-to-tours.json")),
  );
  rows[id] = detect(e);
  if (id === "fixed") {
    assert.equal(
      detect({ ...e, router: e.router.filter((x) => x.role !== "partner") })
        .verdict,
      "INCONCLUSIVE",
    );
    assert.equal(detect({ ...e, partnerLog: [] }).verdict, "INCONCLUSIVE");
  }
}
console.table(rows);
const verified =
  rows.baseline.verdict === "PASS" &&
  rows.broken.verdict === "DUPLICATE_TOOL" &&
  rows.fixed.verdict === "PASS" &&
  rows.control.verdict === "PASS";
writeFileSync(
  resolve(root, "comparison.json"),
  JSON.stringify({ verified, rows }, null, 2),
);
if (!verified) process.exitCode = 1;
