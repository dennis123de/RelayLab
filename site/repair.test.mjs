import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Test against built dist/site/repair.js so module paths match browser execution exactly
const {
  buildRepairViewModel,
  formatValueForDisplay,
  isEligibleForRepairReview,
  maskSensitiveValue,
} = await import("../dist/site/repair.js");

const readJson = (rel) => JSON.parse(readFileSync(resolve(rel), "utf8"));
const callers = [
  "2e60b89778581302c86fd14620dbb7afb1832eee",
  "7c2644a643f9ff324f49e7bef6d560f985208f3a",
  "7d00d2bb923befe3646601a513a8fcd0c816bb74",
];

const dupReport = {
  callers,
  runs: [
    [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    [
      { verdict: "Breaks", reason: "Duplicate website tool", error: "Duplicate website tool: website_get_tours_state" },
      { verdict: "Pass" },
      { verdict: "Pass" },
    ],
    [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
  ],
};

// 1. Eligibility gate: only reproduced duplicate regressions where baseline passed
assert.equal(isEligibleForRepairReview(dupReport), true);
assert.equal(
  isEligibleForRepairReview({
    callers,
    runs: [
      [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    ],
  }),
  false,
);
assert.equal(
  isEligibleForRepairReview({
    callers,
    runs: [
      [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
      [{ verdict: "Breaks", reason: "Duplicate website tool" }, { verdict: "Pass" }, { verdict: "Pass" }],
    ],
  }),
  false,
);
assert.equal(
  isEligibleForRepairReview({
    callers,
    runs: [
      [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      [{ verdict: "Breaks", reason: "Insufficient results" }, { verdict: "Pass" }, { verdict: "Pass" }],
    ],
  }),
  false,
);

// 2. Masking sensitive values by default
assert.equal(maskSensitiveValue("my-super-secret", "api_key"), "•••••• (masked)");
assert.equal(maskSensitiveValue("sk-1234567890abcdef", "note"), "•••••• (masked)");
assert.equal(maskSensitiveValue("https://user:pass@example.com/a", "url"), "•••••• (masked)");
assert.equal(maskSensitiveValue("Bearer eyJhbGciOi", "header"), "•••••• (masked)");
assert.equal(
  formatValueForDisplay({ token: "secret-123", name: "website_read" }, { mask: true }),
  '{"token":"•••••• (masked)","name":"website_read"}',
);
assert.equal(
  formatValueForDisplay({ token: "secret-123", name: "website_read" }, { mask: false }),
  '{"token":"secret-123","name":"website_read"}',
);

// 3. Loading state
{
  const vm = buildRepairViewModel({ report: dupReport, loading: true, isDemo: true });
  assert.equal(vm.state, "loading");
  assert.equal(vm.noAutoDeploy, true);
}

// 4. Unsupported state on real Harbor Tours demo (shared declarations + sub-agent feature loss noted on rollback)
{
  const harborPrev = readJson("dist/publisher/previous.json");
  const harborUpd = readJson("dist/publisher/marrow_point_harbor_tours.network.json");
  const vm = buildRepairViewModel({
    report: dupReport,
    previousConfig: harborPrev,
    updateConfig: harborUpd,
    allowedActions: ["get_tours_state"],
    catalogComplete: true,
    isDemo: true,
  });
  assert.equal(vm.state, "unsupported");
  assert.equal(vm.reasonCode, "shared_declaration");
  assert.equal(vm.alternatives.rollback.status, "Pass");
  assert.match(vm.alternatives.rollback.featureLoss, /tours_basket/);
  assert.match(vm.alternatives.rollback.featureLoss, /tours_reservations/);
  assert.equal(vm.alternatives.callerUpgrade.isPublisherFix, false);
  assert.deepEqual(vm.alternatives.callerUpgrade.unsupportedCallers, ["2e60b89"]);
  assert.match(vm.limits, /4 tours, 10 page facts/);
}

// 5. Rejected state when catalog is incomplete
{
  const relayUpdate = readJson("dist/site/relaylab.network.json");
  const vm = buildRepairViewModel({
    report: dupReport,
    updateConfig: relayUpdate,
    allowedActions: ["compare_releases", "release_evidence"],
    catalogComplete: false,
    isDemo: false,
  });
  assert.equal(vm.state, "rejected");
  assert.equal(vm.reasonCode, "incomplete_catalog");
  assert.match(vm.limits, /Registration only/);
}

// 6. Inconclusive state on timeout / unknown evidence and on un-retested candidate
{
  const unknownReport = {
    callers,
    runs: [
      [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      [{ verdict: "Inconclusive" }, { verdict: "Pass" }, { verdict: "Pass" }],
      [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    ],
  };
  assert.equal(buildRepairViewModel({ report: unknownReport }).state, "inconclusive");

  const relayUpdate = readJson("dist/site/relaylab.network.json");
  const unRetested = buildRepairViewModel({
    report: dupReport,
    updateConfig: relayUpdate,
    allowedActions: ["compare_releases", "release_evidence"],
    catalogComplete: true,
    isDemo: false,
  });
  assert.equal(unRetested.state, "inconclusive");
  assert.ok(unRetested.diff.length >= 4);
  assert.ok(unRetested.candidateMatrix.length === 3);
}

// 7. Verified state with side-by-side matrix and diff
{
  const relayUpdate = readJson("dist/site/relaylab.network.json");
  const vm = buildRepairViewModel({
    report: dupReport,
    updateConfig: relayUpdate,
    allowedActions: ["compare_releases", "release_evidence"],
    catalogComplete: true,
    isDemo: false,
    retestResult: {
      status: "verified",
      safe: true,
      registrationOnly: true,
      perRuntime: Object.fromEntries(
        callers.map((c) => [c, { candidate: { verdict: "Pass" } }]),
      ),
    },
  });
  assert.equal(vm.state, "verified");
  assert.match(vm.headline, /registration only/i);
  assert.ok(vm.candidateMatrix.every((r) => r.candidate === "Pass"));
}

// 8. Blocked retest maps to rejected state
{
  const relayUpdate = readJson("dist/site/relaylab.network.json");
  const vm = buildRepairViewModel({
    report: dupReport,
    updateConfig: relayUpdate,
    allowedActions: ["compare_releases", "release_evidence"],
    catalogComplete: true,
    isDemo: false,
    retestResult: {
      status: "blocked",
      safe: false,
      blockingReasons: [{ message: "Candidate regressed working caller." }],
    },
  });
  assert.equal(vm.state, "rejected");
  assert.match(vm.explanation, /regressed/);
}

// 9. XSS / escaping safety: no innerHTML / outerHTML / document.write sinks in site/repair.js
{
  const src = readFileSync(resolve("site/repair.js"), "utf8");
  assert.ok(!/\.innerHTML\b|\.outerHTML\b|\bdocument\.write\s*\(/.test(src));
}

console.log(
  "AutoFix #21 repair review UI tests passed: eligibility, masking, all 5 states (loading, unsupported, rejected, inconclusive, verified), Harbor rollback feature-loss, caller-upgrade separation, test limits, and XSS-safe rendering.",
);
