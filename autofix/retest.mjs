// AutoFix #20: Exact-candidate retest gate and unsafe-recommendation blocker.
// Reuses #4 (assess), #5/#6 (changes & fresh-frame evidence), #18 (tool-table diffs), and #19 (SHA-256 identity).
// Zero Node-only imports and zero network calls; runs identically in Node and the browser.

import { assess, changes } from "../site/evidence.js";
import { PINNED_CALLERS, diffToolTables } from "./feasibility.mjs";
import { digestJson, stableStringify, validateNetworkConfig } from "./patch.mjs";

export const HARBOR_EXPECTED = Object.freeze({
  action: "get_tours_state",
  tours: 4,
  facts: 10,
});

function isKnownVerdict(verdict) {
  return verdict === "Pass" || verdict === "Breaks";
}

function isTimeoutResult(cell) {
  return Boolean(
    cell &&
      (cell.status === "timeout" ||
        cell.verdict === "Timeout" ||
        (typeof cell.error === "string" && /timeout/i.test(cell.error))),
  );
}

function normalizeHarborCell(cell, expected) {
  if (!cell || typeof cell !== "object") {
    return { verdict: "Inconclusive", reason: "Missing evidence" };
  }
  if (isTimeoutResult(cell)) {
    return { verdict: "Inconclusive", reason: "Timeout" };
  }
  if (cell.consent === false) {
    return { verdict: "Inconclusive", reason: "Consent declined" };
  }
  if (cell.duplicate || (typeof cell.error === "string" && cell.error.startsWith("Duplicate website tool:"))) {
    return { verdict: "Breaks", reason: "Duplicate website tool" };
  }
  // Reuse #4 assess() for receipt, action, and minimum checks.
  const base = assess(
    { action: expected.action, expect: { field: "tours", minimum: 1 } },
    cell,
  );
  if (base.verdict !== "Pass") return base;

  const toursCount = Number.isFinite(cell.tours)
    ? cell.tours
    : Number.isFinite(cell.fields?.tours)
      ? cell.fields.tours
      : NaN;
  const factsCount = Number.isFinite(cell.facts)
    ? cell.facts
    : Number.isFinite(cell.fields?.pageFacts)
      ? cell.fields.pageFacts
      : NaN;

  if (!Number.isFinite(toursCount) || !Number.isFinite(factsCount)) {
    return { verdict: "Inconclusive", reason: "Missing evidence" };
  }
  if (toursCount !== expected.tours || factsCount !== expected.facts) {
    return {
      verdict: "Breaks",
      reason: `Expected ${expected.tours} tours and ${expected.facts} page facts (got ${toursCount} tours, ${factsCount} page facts)`,
    };
  }
  return { verdict: "Pass", reason: "Verified", tours: toursCount, facts: factsCount };
}

function normalizeProjectionCell(cell) {
  if (!cell || typeof cell !== "object") {
    return { verdict: "Inconclusive", reason: "Missing evidence" };
  }
  if (isTimeoutResult(cell)) {
    return { verdict: "Inconclusive", reason: "Timeout" };
  }
  if (cell.consent === false) {
    return { verdict: "Inconclusive", reason: "Consent declined" };
  }
  if (!isKnownVerdict(cell.verdict)) {
    return { verdict: "Inconclusive", reason: cell.reason || "Missing evidence" };
  }
  return { verdict: cell.verdict, reason: cell.reason || (cell.verdict === "Pass" ? "Registered" : "Check failed") };
}

function normalizeCell(cell, mode, expected) {
  return mode === "harbor_read"
    ? normalizeHarborCell(cell, expected)
    : normalizeProjectionCell(cell);
}

export async function computeCandidateIdentity(candidate) {
  const canonical = stableStringify(candidate, 0);
  const digest = await digestJson(candidate);
  return {
    algorithm: "sha256",
    digest,
    sizeBytes: new TextEncoder().encode(canonical).byteLength,
  };
}

export async function computeInputFingerprint({
  previous,
  update,
  candidate,
  callers = PINNED_CALLERS,
  mode = "projection",
  consent = true,
  permissionsChecked = false,
}) {
  return digestJson({
    previous: previous ?? null,
    update: update ?? null,
    candidate: candidate ?? null,
    callers: [...callers],
    mode,
    consent: Boolean(consent),
    permissionsChecked: Boolean(permissionsChecked),
  });
}

export async function isRetestValid(record, currentInputs) {
  if (!record || typeof record !== "object" || typeof record.inputFingerprint !== "string") {
    return { valid: false, reason: "missing_retest_record" };
  }
  const expected = await computeInputFingerprint(currentInputs);
  if (record.inputFingerprint !== expected) {
    return { valid: false, reason: "stale_input_edited" };
  }
  if (currentInputs?.candidate !== undefined && record.candidateIdentity?.digest) {
    const currentDigest = await digestJson(currentInputs.candidate);
    if (currentDigest !== record.candidateIdentity.digest) {
      return { valid: false, reason: "candidate_identity_mismatch" };
    }
  }
  return { valid: true, reason: "valid" };
}

export function evaluateCandidateMatrix({
  callers = PINNED_CALLERS,
  previous,
  update,
  candidate,
  rollback,
  mode = "projection",
  consent = true,
  baselineConsent = consent,
  permissionsChecked = false,
  toolDiffs = null,
  expected = HARBOR_EXPECTED,
}) {
  const reasons = [];
  const addReason = (code, message, detail) => {
    reasons.push({ code, message, ...(detail ? { detail } : {}) });
  };

  const registrationOnly = mode !== "harbor_read";
  const scopeLabel = registrationOnly
    ? "Registration only (uploaded projection)"
    : `Controlled Harbor Tours read (${expected.tours} tours, ${expected.facts} page facts)`;

  if (!Array.isArray(callers) || callers.length === 0 || new Set(callers).size !== callers.length) {
    addReason("invalid_callers", "Callers list must be non-empty and unique.");
    return {
      status: "inconclusive",
      safe: false,
      mode,
      registrationOnly,
      scopeLabel,
      rollbackStatus: "not_tested",
      blockingReasons: reasons,
    };
  }

  // Consent checks fail closed
  if (consent !== true) {
    addReason("consent_declined", "Consent was declined; candidate cannot be verified.");
  }
  if (consent !== baselineConsent) {
    addReason("consent_changed", "Consent changed between baseline and candidate test.");
  }

  // Validate column lengths match pinned callers
  for (const [label, rows] of [
    ["previous", previous],
    ["update", update],
    ["candidate", candidate],
  ]) {
    if (!Array.isArray(rows) || rows.length !== callers.length) {
      addReason("missing_evidence", `Missing or misaligned results for column "${label}".`);
    }
  }
  if (reasons.some((r) => r.code === "missing_evidence")) {
    return {
      status: "inconclusive",
      safe: false,
      mode,
      registrationOnly,
      scopeLabel,
      rollbackStatus: "not_tested",
      blockingReasons: reasons,
    };
  }

  const normPrev = previous.map((c) => normalizeCell(c, mode, expected));
  const normUpd = update.map((c) => normalizeCell(c, mode, expected));
  const normCand = candidate.map((c) => normalizeCell(c, mode, expected));
  const normRollback =
    Array.isArray(rollback) && rollback.length === callers.length
      ? rollback.map((c) => normalizeCell(c, mode, expected))
      : null;

  // Separate rollback evaluation — never conflated with candidate safety
  const rollbackStatus = !normRollback
    ? "not_tested"
    : normRollback.some((c) => c.verdict === "Inconclusive")
      ? "inconclusive"
      : normRollback.every((c) => c.verdict === "Pass")
        ? "passed"
        : "failed";

  // Timeout & missing evidence across previous, update, candidate
  const allCells = [
    ...normPrev.map((c, i) => ({ col: "previous", caller: callers[i], cell: c })),
    ...normUpd.map((c, i) => ({ col: "update", caller: callers[i], cell: c })),
    ...normCand.map((c, i) => ({ col: "candidate", caller: callers[i], cell: c })),
  ];
  const timeouts = allCells.filter((x) => x.cell.reason === "Timeout");
  if (timeouts.length > 0) {
    addReason("timeout", "One or more caller probes timed out.", {
      cells: timeouts.map((x) => ({ column: x.col, caller: x.caller })),
    });
  }
  const missing = allCells.filter(
    (x) => !isKnownVerdict(x.cell.verdict) && x.cell.reason !== "Timeout" && x.cell.reason !== "Consent declined",
  );
  if (missing.length > 0) {
    addReason("missing_evidence", "One or more caller probes lacked verifiable evidence.", {
      cells: missing.map((x) => ({ column: x.col, caller: x.caller, reason: x.cell.reason })),
    });
  }
  const declined = allCells.filter((x) => x.cell.reason === "Consent declined");
  if (declined.length > 0 && !reasons.some((r) => r.code === "consent_declined")) {
    addReason("consent_declined", "Consent was declined in one or more caller probes.", {
      cells: declined.map((x) => ({ column: x.col, caller: x.caller })),
    });
  }

  // Require passing baseline (unknowns are reported as timeout / missing_evidence)
  const baselineFailures = callers.filter((_, i) => normPrev[i].verdict === "Breaks");
  if (baselineFailures.length > 0) {
    addReason("baseline_not_passing", "Baseline did not pass on every pinned caller.", {
      callers: baselineFailures,
      details: baselineFailures.map((caller) => {
        const i = callers.indexOf(caller);
        return { caller, verdict: normPrev[i].verdict, reason: normPrev[i].reason };
      }),
    });
  }

  // Require reproduced regression on update
  const failingOnUpdate = callers.filter((_, i) => normUpd[i].verdict === "Breaks");
  if (failingOnUpdate.length === 0 && !timeouts.length && !missing.length) {
    addReason("no_reproduced_regression", "Update did not reproduce a failure on any pinned caller.");
  }

  // Require repaired failing callers (unknowns remain inconclusive)
  const unrepaired = failingOnUpdate.filter((caller) => {
    const i = callers.indexOf(caller);
    return normCand[i].verdict === "Breaks";
  });
  if (unrepaired.length > 0) {
    addReason("failing_caller_unrepaired", "Candidate did not repair all failing callers.", {
      callers: unrepaired,
    });
  }

  // Require no regressions on previously working callers (fixes-one-breaks-another guard)
  const workingOnUpdate = callers.filter((_, i) => normUpd[i].verdict === "Pass");
  const newlyBroken = workingOnUpdate.filter((caller) => {
    const i = callers.indexOf(caller);
    return normCand[i].verdict === "Breaks";
  });
  if (newlyBroken.length > 0) {
    addReason(
      "new_regression_on_working_caller",
      "Candidate regressed at least one previously working caller.",
      { callers: newlyBroken },
    );
  }

  // Verify controlled read counts explicitly (4 tours, 10 page facts)
  if (mode === "harbor_read") {
    const badCounts = callers
      .map((caller, i) => ({ caller, prev: normPrev[i], cand: normCand[i] }))
      .filter(
        (x) =>
          (x.prev.reason && x.prev.reason.startsWith("Expected ")) ||
          (x.cand.reason && x.cand.reason.startsWith("Expected ")),
      );
    if (badCounts.length > 0) {
      addReason(
        "incomplete_read_outcome",
        `Controlled read did not return exact expected counts (${expected.tours} tours, ${expected.facts} page facts).`,
        {
          callers: badCounts.map((x) => ({
            caller: x.caller,
            previous: x.prev.reason,
            candidate: x.cand.reason,
          })),
        },
      );
    }
  }

  // Check tool exposure and lost capabilities if toolDiffs were captured
  if (toolDiffs && typeof toolDiffs === "object") {
    const newlyExposed = [];
    const lost = [];
    const kindOrAlias = [];
    for (const [caller, agentDiffs] of Object.entries(toolDiffs)) {
      for (const [agent, diff] of Object.entries(agentDiffs || {})) {
        if (diff?.newlyExposed?.length) newlyExposed.push({ caller, agent, tools: diff.newlyExposed });
        if (diff?.lost?.length) lost.push({ caller, agent, tools: diff.lost });
        if (diff?.kindChanged?.length || diff?.aliases?.length || diff?.duplicateSchemas?.length) {
          kindOrAlias.push({
            caller,
            agent,
            kindChanged: diff.kindChanged || [],
            aliases: diff.aliases || [],
            duplicateSchemas: diff.duplicateSchemas || [],
          });
        }
      }
    }
    if (newlyExposed.length > 0 || kindOrAlias.length > 0) {
      addReason(
        "unexpected_tool_exposure",
        "Candidate introduced unexpected tool exposure, kind changes, aliases, or duplicate schemas.",
        { newlyExposed, kindOrAlias },
      );
    }
    if (lost.length > 0) {
      addReason(
        "lost_capabilities",
        "Candidate lost one or more expected tools compared to the update contract.",
        { lost },
      );
    }
  }

  // If permissions cannot be checked, NEVER label the candidate safe
  if (permissionsChecked !== true) {
    addReason(
      "permissions_unchecked",
      "Tool permissions could not be verified; candidate cannot be labeled safe.",
    );
  }

  const candidateChanges = changes([normPrev, normUpd, normCand], callers);
  const hardBlocked = reasons.some((r) =>
    [
      "consent_declined",
      "consent_changed",
      "baseline_not_passing",
      "no_reproduced_regression",
      "failing_caller_unrepaired",
      "new_regression_on_working_caller",
      "incomplete_read_outcome",
      "unexpected_tool_exposure",
      "lost_capabilities",
    ].includes(r.code),
  );
  const hasInconclusive = reasons.some((r) => ["timeout", "missing_evidence"].includes(r.code));
  const onlyUnchecked =
    reasons.length > 0 && reasons.every((r) => r.code === "permissions_unchecked");

  const status = hardBlocked
    ? "blocked"
    : hasInconclusive
      ? "inconclusive"
      : onlyUnchecked
        ? "unverified"
        : "verified";
  const safe = status === "verified" && reasons.length === 0;

  return {
    status,
    safe,
    mode,
    registrationOnly,
    scopeLabel,
    rollbackStatus,
    rollbackNote:
      rollbackStatus === "passed" && !safe
        ? "Rollback passed independently, but that does not make the candidate safe."
        : rollbackStatus === "passed"
          ? "Rollback passed independently and remains a separate option from the candidate."
          : undefined,
    candidateChanges,
    normalizedRuns: {
      previous: normPrev,
      update: normUpd,
      candidate: normCand,
      ...(normRollback ? { rollback: normRollback } : {}),
    },
    blockingReasons: reasons,
  };
}

export async function retestCandidate({
  previous,
  update,
  candidate,
  callers = PINNED_CALLERS,
  mode = "projection",
  consent = true,
  baselineConsent = consent,
  permissionsChecked = false,
  includeRollback = true,
  expected = HARBOR_EXPECTED,
  timeoutMs = 18000,
  runCell,
}) {
  if (typeof runCell !== "function") {
    throw new Error("runCell adapter is required to execute fresh-frame probes");
  }

  // Validate config JSONs before running anything (for projection mode)
  if (mode === "projection") {
    for (const [label, cfg] of [
      ["previous", previous],
      ["update", update],
      ["candidate", candidate],
    ]) {
      const check = validateNetworkConfig(cfg);
      if (!check.valid) {
        return {
          status: "inconclusive",
          safe: false,
          mode,
          registrationOnly: true,
          scopeLabel: "Registration only (uploaded projection)",
          rollbackStatus: "not_tested",
          blockingReasons: [
            {
              code: "missing_evidence",
              message: `Invalid "${label}" configuration.`,
              detail: { errors: check.errors },
            },
          ],
        };
      }
    }
  }

  const candidateIdentity = await computeCandidateIdentity(candidate);
  const inputFingerprint = await computeInputFingerprint({
    previous,
    update,
    candidate,
    callers,
    mode,
    consent,
    permissionsChecked,
  });

  const columns = includeRollback
    ? ["previous", "update", "candidate", "rollback"]
    : ["previous", "update", "candidate"];
  const configByColumn = {
    previous,
    update,
    candidate,
    rollback: previous,
  };

  const perRuntime = {};
  const rawRuns = { previous: [], update: [], candidate: [], rollback: [] };

  for (const column of columns) {
    for (let i = 0; i < callers.length; i++) {
      const caller = callers[i];
      const started = Date.now();
      let result;
      if (!consent) {
        result = { verdict: "Inconclusive", consent: false, step: "Consent" };
      } else {
        let timer;
        try {
          result = await Promise.race([
            Promise.resolve(
              runCell({
                column,
                caller,
                callerIndex: i,
                config: configByColumn[column],
                freshFrame: true,
              }),
            ),
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                const err = new Error(`Frame timeout after ${timeoutMs}ms`);
                err.code = "TIMEOUT";
                reject(err);
              }, timeoutMs);
            }),
          ]);
        } catch (err) {
          const isTimeout = err?.code === "TIMEOUT" || /timeout/i.test(err?.message || "");
          result = {
            verdict: "Inconclusive",
            status: isTimeout ? "timeout" : "error",
            error: err instanceof Error ? err.message : String(err),
            step: "Tool registration",
          };
        } finally {
          clearTimeout(timer);
        }
      }
      const recorded = {
        ...result,
        column,
        caller,
        freshFrame: true,
        elapsedMs: Number.isFinite(result?.elapsedMs) ? result.elapsedMs : Date.now() - started,
      };
      rawRuns[column].push(recorded);
      if (!perRuntime[caller]) perRuntime[caller] = {};
      perRuntime[caller][column] = recorded;
    }
  }

  // Compute tool diffs comparing candidate against the newest caller's update tool tables (when available)
  let toolDiffs = null;
  const newestUpdateTables = rawRuns.update[callers.length - 1]?.toolTables;
  if (newestUpdateTables && typeof newestUpdateTables === "object") {
    toolDiffs = {};
    for (let i = 0; i < callers.length; i++) {
      const caller = callers[i];
      const candTables = rawRuns.candidate[i]?.toolTables;
      if (!candTables || typeof candTables !== "object") continue;
      toolDiffs[caller] = {};
      for (const [agentName, refTable] of Object.entries(newestUpdateTables)) {
        const candTable = candTables[agentName];
        if (!candTable) {
          toolDiffs[caller][agentName] = {
            newlyExposed: [],
            lost: refTable.toolNames || Object.keys(refTable.entries || {}),
            kindChanged: [],
            aliases: [],
            duplicateSchemas: [],
            exactMatch: false,
          };
          continue;
        }
        toolDiffs[caller][agentName] = diffToolTables(refTable, candTable);
      }
    }
  }

  const verdict = evaluateCandidateMatrix({
    callers,
    previous: rawRuns.previous,
    update: rawRuns.update,
    candidate: rawRuns.candidate,
    rollback: includeRollback ? rawRuns.rollback : undefined,
    mode,
    consent,
    baselineConsent,
    permissionsChecked,
    toolDiffs,
    expected,
  });

  return {
    ...verdict,
    candidateIdentity,
    inputFingerprint,
    callers: [...callers],
    perRuntime,
    ...(toolDiffs ? { toolDiffs } : {}),
  };
}
