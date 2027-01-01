import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { assess } from "../site/evidence.js";
const root = resolve(process.argv[2]);
const cases = {};
const expected = {
  action: "get_tours_state",
  expect: { field: "pageFacts", minimum: 1 },
};
for (const pair of ["baseline", "broken", "fixed", "control"]) {
  const e = JSON.parse(
    readFileSync(resolve(root, pair, "cases/C9-gh-to-tours.json")),
  );
  if (e.error || e.outcome !== "ended")
    throw Error("Browser failure in " + pair);
  const calls = e.router.filter((x) => x.kind === "chat");
  const allowed = e.timeline.some(
    (x) => x.what === "consent card answered: allow",
  );
  const events = calls.map(({ time, role, reply, lastToolResult }) => {
    let receipt;
    try {
      const raw = JSON.parse(lastToolResult);
      if (raw?.action)
        receipt = {
          action: raw.action.endsWith("#get_tours_state")
            ? "get_tours_state"
            : "unexpected",
          receipt: raw.status,
          fields: {
            pageFacts: Object.keys(raw.result?.pageFacts || {}).length,
          },
        };
    } catch {}
    return {
      at: time,
      role,
      decision: reply?.tool || "respond",
      receipt,
      duplicate: lastToolResult?.includes("Duplicate website tool:") || false,
    };
  });
  const traceStatus = e.trace.tools.find(
    (x) => x.toolKind === "remote network",
  )?.status;
  const receipt = events.find((x) => x.receipt)?.receipt;
  const duplicate = events.some((x) => x.duplicate);
  const result = assess(expected, {
    ...receipt,
    consent: allowed,
    traceStatus,
    duplicate,
  });
  assert.equal(result.verdict, pair === "broken" ? "Breaks" : "Pass");
  if (duplicate) assert.ok(!receipt);
  assert.equal(allowed, true);
  assert.ok(e.timing.consentAnsweredAt && e.timing.endedAt && e.finalAnswer);
  const final = e.finalAnswer.includes("Duplicate website tool:")
    ? "duplicate tool reported"
    : e.finalAnswer.includes("status succeeded")
      ? "success reported"
      : "other";
  cases[pair] = {
    timing: e.timing,
    consent: "allow",
    events,
    traceStatus,
    final,
    ...result,
  };
}
function first(a, b) {
  const left = cases[a].events,
    right = cases[b].events;
  const comparable = ({ at, ...rest }) => JSON.stringify(rest);
  const i = right.findIndex(
    (e, i) => !left[i] || comparable(left[i]) !== comparable(e),
  );
  if (i < 0) return null;
  return {
    eventIndex: i,
    at: right[i].at,
    previousDecision: left[i]?.decision,
    currentDecision: right[i].decision,
    duplicate: right[i].duplicate,
  };
}
const diff = first("baseline", "broken");
assert.ok(diff?.duplicate);
assert.equal(first("baseline", "control"), null);
writeFileSync(
  "router-proof.json",
  JSON.stringify(
    {
      mode: "Official scripted router C9, synthetic data",
      firstDifference: diff,
      cases,
    },
    null,
    2,
  ),
);
