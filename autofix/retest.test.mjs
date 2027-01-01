import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { PINNED_CALLERS, runConfigOnRuntimes } from "./feasibility.mjs";
import { generateLocalPatch } from "./patch.mjs";
import {
  HARBOR_EXPECTED,
  computeInputFingerprint,
  evaluateCandidateMatrix,
  isRetestValid,
  retestCandidate,
} from "./retest.mjs";

const readJson = (rel) => JSON.parse(readFileSync(resolve(rel), "utf8"));

async function loadRuntimes() {
  const runtimes = [];
  for (let i = 0; i < PINNED_CALLERS.length; i++) {
    const dir = resolve(`dist/caller${i}/runtime`);
    const { AgentNetwork } = await import(pathToFileURL(resolve(dir, "kernel.js")));
    const { buildToolTable } = await import(pathToFileURL(resolve(dir, "runner.js")));
    runtimes.push({ id: PINNED_CALLERS[i], AgentNetwork, buildToolTable });
  }
  return runtimes;
}

const runtimes = await loadRuntimes();
const relayManifest = readJson("dist/site/agent-manifest.json");
const relayUpdate = readJson("dist/site/relaylab.network.json");
const relayPrev = structuredClone(relayUpdate);
relayPrev.tools = [{ ...relayUpdate.tools[0], tools: [] }];
const relayActions = ["compare_releases", "release_evidence"].map((name) => ({
  name,
  availability: "bridge",
  effect: "read",
}));

function makeRuntimeAdapter(manifest, actionsCatalog, networkName, requiredTool) {
  return async ({ caller, callerIndex, config }) => {
    const [run] = await runConfigOnRuntimes({
      config,
      runtimes: [runtimes[callerIndex]],
      manifest,
      actionsCatalog,
      networkName,
      isTop: false,
      timeoutMs: 5000,
    });
    const hasRequired =
      !requiredTool ||
      (run.status === "pass" &&
        Object.values(run.agents).some(
          (t) => t?.entries?.[requiredTool]?.kind === "website",
        ));
    return {
      verdict:
        run.status === "pass" && hasRequired
          ? "Pass"
          : run.status === "duplicate" || (run.status === "pass" && !hasRequired)
            ? "Breaks"
            : "Inconclusive",
      status: run.status,
      step: "Tool registration",
      toolTables: run.agents,
    };
  };
}

// 1. Positive end-to-end retest using exact #19 patch candidate against all 3 pinned runtimes
{
  const patchRes = generateLocalPatch({
    update: relayUpdate,
    allowedActions: ["compare_releases", "release_evidence"],
    catalogComplete: true,
  });
  assert.equal(patchRes.status, "generated");

  const retest = await retestCandidate({
    previous: relayPrev,
    update: relayUpdate,
    candidate: patchRes.candidate,
    mode: "projection",
    consent: true,
    permissionsChecked: true,
    runCell: makeRuntimeAdapter(relayManifest, relayActions, "relaylab"),
  });
  assert.equal(retest.status, "verified");
  assert.equal(retest.safe, true);
  assert.equal(retest.registrationOnly, true);
  assert.match(retest.scopeLabel, /Registration only/i);
  assert.equal(retest.rollbackStatus, "passed");
  assert.equal(retest.candidateIdentity.algorithm, "sha256");
  assert.equal(retest.candidateIdentity.digest.length, 64);
  for (const caller of PINNED_CALLERS) {
    assert.equal(retest.perRuntime[caller].freshFrame, undefined);
    assert.equal(retest.perRuntime[caller].previous.freshFrame, true);
    assert.equal(retest.perRuntime[caller].update.freshFrame, true);
    assert.equal(retest.perRuntime[caller].candidate.freshFrame, true);
    assert.equal(retest.perRuntime[caller].rollback.freshFrame, true);
  }
  assert.equal(retest.perRuntime[PINNED_CALLERS[0]].update.verdict, "Breaks");
  assert.equal(retest.perRuntime[PINNED_CALLERS[0]].candidate.verdict, "Pass");

  // Input invalidation: editing ANY input immediately invalidates the retest result
  const inputs = {
    previous: relayPrev,
    update: relayUpdate,
    candidate: patchRes.candidate,
    callers: PINNED_CALLERS,
    mode: "projection",
    consent: true,
    permissionsChecked: true,
  };
  assert.equal((await isRetestValid(retest, inputs)).valid, true);
  const editedCand = structuredClone(patchRes.candidate);
  editedCand.metadata.description += " edited";
  assert.equal(
    (await isRetestValid(retest, { ...inputs, candidate: editedCand })).reason,
    "stale_input_edited",
  );
  assert.equal(
    (await isRetestValid(retest, { ...inputs, consent: false })).reason,
    "stale_input_edited",
  );
  assert.equal(
    (await isRetestValid(retest, { ...inputs, callers: [PINNED_CALLERS[0]] })).reason,
    "stale_input_edited",
  );
}

// 2. Plausible edit that FIXES one caller (2e60b89) and BREAKS working callers (7c2644a, 7d00d2b)
{
  // Single-action network with an explicit toolbox entry that causes duplicate on 2e60b89.
  // Plausible naive edit: remove the ref from the agent while leaving the declaration in config.tools.
  // Result: 2e60b89 stops colliding and auto-registers (PASS!), while 7c2644a & 7d00d2b see namesWebsiteToolbox() === true and lose the tool!
  const oneToolManifest = structuredClone(relayManifest);
  oneToolManifest.actions.agentTools = ["compare_releases"];
  const oneToolActions = [{ name: "compare_releases", availability: "bridge", effect: "read" }];
  const oneToolUpdate = {
    metadata: { description: "Single tool" },
    tools: [
      { name: "release_guide", instructions: "Read.", tools: ["website_compare_releases"] },
      { name: "website_compare_releases", toolbox: "website_compare_releases" },
    ],
  };
  const oneToolPrev = {
    metadata: { description: "Single tool" },
    tools: [{ name: "release_guide", instructions: "Read.", tools: [] }],
  };
  const plausibleBadEdit = structuredClone(oneToolUpdate);
  plausibleBadEdit.tools[0].tools = []; // leaves toolbox declaration intact!

  const retest = await retestCandidate({
    previous: oneToolPrev,
    update: oneToolUpdate,
    candidate: plausibleBadEdit,
    mode: "projection",
    consent: true,
    permissionsChecked: true,
    runCell: makeRuntimeAdapter(oneToolManifest, oneToolActions, "relaylab", "website_compare_releases"),
  });
  assert.equal(retest.status, "blocked");
  assert.equal(retest.safe, false);
  // Confirm the exact "fixes one, breaks another" pattern happened on real runtimes
  assert.equal(retest.perRuntime[PINNED_CALLERS[0]].update.verdict, "Breaks");
  assert.equal(retest.perRuntime[PINNED_CALLERS[0]].candidate.verdict, "Pass");
  assert.equal(retest.perRuntime[PINNED_CALLERS[1]].update.verdict, "Pass");
  assert.equal(retest.perRuntime[PINNED_CALLERS[1]].candidate.verdict, "Breaks");
  assert.equal(retest.perRuntime[PINNED_CALLERS[2]].update.verdict, "Pass");
  assert.equal(retest.perRuntime[PINNED_CALLERS[2]].candidate.verdict, "Breaks");
  assert.ok(retest.blockingReasons.some((r) => r.code === "new_regression_on_working_caller"));
  assert.ok(retest.blockingReasons.some((r) => r.code === "lost_capabilities"));
}

// 3. Pure matrix test for explicit "fixes caller 0, breaks caller 1" verdict
{
  const matrix = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    update: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
    candidate: [{ verdict: "Pass" }, { verdict: "Breaks" }, { verdict: "Pass" }],
    rollback: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    mode: "projection",
    consent: true,
    permissionsChecked: true,
  });
  assert.equal(matrix.status, "blocked");
  assert.equal(matrix.safe, false);
  assert.equal(matrix.rollbackStatus, "passed");
  assert.ok(matrix.blockingReasons.some((r) => r.code === "new_regression_on_working_caller"));
}

// 4. Permissions unchecked MUST NEVER label candidate safe (even if all callers pass!)
{
  const matrix = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    update: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
    candidate: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    mode: "projection",
    consent: true,
    permissionsChecked: false,
  });
  assert.equal(matrix.status, "unverified");
  assert.equal(matrix.safe, false);
  assert.ok(matrix.blockingReasons.some((r) => r.code === "permissions_unchecked"));
}

// 5. Controlled Harbor Tours read verifies EXACTLY 4 tours and 10 page facts
{
  const okRead = {
    action: "get_tours_state",
    receipt: "succeeded",
    fields: { tours: 4, pageFacts: 10 },
    tours: 4,
    facts: 10,
  };
  const passMatrix = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [okRead, okRead, okRead],
    update: [{ duplicate: true, error: "Duplicate website tool: website_get_tours_state" }, okRead, okRead],
    candidate: [okRead, okRead, okRead],
    rollback: [okRead, okRead, okRead],
    mode: "harbor_read",
    consent: true,
    permissionsChecked: true,
  });
  assert.equal(passMatrix.status, "verified");
  assert.equal(passMatrix.safe, true);
  assert.equal(passMatrix.registrationOnly, false);
  assert.equal(passMatrix.rollbackStatus, "passed");

  // Fewer than 4 tours or 10 page facts MUST fail closed
  const badRead = { ...okRead, tours: 3, fields: { tours: 3, pageFacts: 10 } };
  const badMatrix = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [okRead, okRead, okRead],
    update: [{ duplicate: true }, okRead, okRead],
    candidate: [badRead, okRead, okRead],
    mode: "harbor_read",
    consent: true,
    permissionsChecked: true,
  });
  assert.equal(badMatrix.status, "blocked");
  assert.equal(badMatrix.safe, false);
  assert.ok(badMatrix.blockingReasons.some((r) => r.code === "incomplete_read_outcome"));
}

// 6. Fail-closed negative matrix tests: timeout, missing evidence, consent changed/declined, exposure, lost tools, baseline/regression/unrepaired
{
  // Timeout
  const timedOut = await retestCandidate({
    previous: relayPrev,
    update: relayUpdate,
    candidate: relayPrev,
    mode: "projection",
    consent: true,
    permissionsChecked: true,
    timeoutMs: 30,
    runCell: () => new Promise(() => {}),
  });
  assert.equal(timedOut.status, "inconclusive");
  assert.equal(timedOut.safe, false);
  assert.ok(timedOut.blockingReasons.some((r) => r.code === "timeout"));

  // Consent changed
  const consentChanged = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    update: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
    candidate: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    mode: "projection",
    consent: true,
    baselineConsent: false,
    permissionsChecked: true,
  });
  assert.equal(consentChanged.status, "blocked");
  assert.ok(consentChanged.blockingReasons.some((r) => r.code === "consent_changed"));

  // Unexpected tool exposure & lost capabilities
  const exposed = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    update: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
    candidate: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    mode: "projection",
    consent: true,
    permissionsChecked: true,
    toolDiffs: {
      [PINNED_CALLERS[2]]: {
        agent_a: { newlyExposed: ["website_extra"], lost: ["website_keep"] },
      },
    },
  });
  assert.equal(exposed.status, "blocked");
  assert.ok(exposed.blockingReasons.some((r) => r.code === "unexpected_tool_exposure"));
  assert.ok(exposed.blockingReasons.some((r) => r.code === "lost_capabilities"));

  // Missing evidence
  const missing = evaluateCandidateMatrix({
    callers: PINNED_CALLERS,
    previous: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
    update: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
    candidate: [{}, { verdict: "Pass" }, { verdict: "Pass" }],
    mode: "projection",
    consent: true,
    permissionsChecked: true,
  });
  assert.equal(missing.status, "inconclusive");
  assert.ok(missing.blockingReasons.some((r) => r.code === "missing_evidence"));

  // Baseline not passing & no reproduced regression & unrepaired
  assert.ok(
    evaluateCandidateMatrix({
      callers: PINNED_CALLERS,
      previous: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
      update: [{ verdict: "Breaks" }, { verdict: "Pass" }, { verdict: "Pass" }],
      candidate: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      mode: "projection",
      consent: true,
      permissionsChecked: true,
    }).blockingReasons.some((r) => r.code === "baseline_not_passing"),
  );
  assert.ok(
    evaluateCandidateMatrix({
      callers: PINNED_CALLERS,
      previous: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      update: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      candidate: [{ verdict: "Pass" }, { verdict: "Pass" }, { verdict: "Pass" }],
      mode: "projection",
      consent: true,
      permissionsChecked: true,
    }).blockingReasons.some((r) => r.code === "no_reproduced_regression"),
  );
}

// 7. Browser-local guarantee: retest.mjs has no Node imports or network calls
{
  const src = readFileSync(resolve("autofix/retest.mjs"), "utf8");
  assert.ok(!src.includes("node:"));
  assert.ok(!/\bfetch\s*\(/.test(src));
  assert.ok(!/\bXMLHttpRequest\b/.test(src));
  assert.equal(HARBOR_EXPECTED.tours, 4);
  assert.equal(HARBOR_EXPECTED.facts, 10);
  // Sanity check fingerprint helper is deterministic
  const f1 = await computeInputFingerprint({ previous: relayPrev, update: relayUpdate, candidate: relayPrev });
  const f2 = await computeInputFingerprint({ previous: relayPrev, update: relayUpdate, candidate: relayPrev });
  assert.equal(f1, f2);
}

console.log(
  "AutoFix #20 candidate retest tests passed: exact-candidate identity, fresh frames, fixes-one-breaks-another, Harbor 4-tours/10-facts check, unchecked permissions block, timeout, consent, exposure/loss, invalidation, and distinct rollback.",
);
