// AutoFix #22: Separate private local downloads from shareable sanitized evidence.
// Zero Node-only imports and zero network calls; never puts raw diffs or secrets in shared reports.

import { aliases, bundle } from "../site/evidence.js";
import { digestJson, stableStringify } from "./patch.mjs";
import { isRetestValid } from "./retest.mjs";

export const PRIVATE_DOWNLOAD_WARNING =
  "Private local download: may contain secrets, credentials, internal paths, or private tool names. Review locally before sharing or committing. Never attach these files to public issues.";

export function canDownloadPrivateArtifacts({
  patchResult,
  retestResult,
  isStale = false,
  expectedCandidateDigest = null,
} = {}) {
  if (isStale) {
    return { allowed: false, reason: "stale_result" };
  }
  if (!patchResult || patchResult.status !== "generated" || !patchResult.candidate) {
    return { allowed: false, reason: "no_generated_patch" };
  }
  if (!retestResult || retestResult.status !== "verified" || retestResult.safe !== true) {
    return { allowed: false, reason: "candidate_not_verified" };
  }
  const testedDigest = retestResult.candidateIdentity?.digest;
  if (typeof testedDigest !== "string" || !testedDigest) {
    return { allowed: false, reason: "missing_candidate_identity" };
  }
  if (expectedCandidateDigest && expectedCandidateDigest !== testedDigest) {
    return { allowed: false, reason: "candidate_digest_mismatch" };
  }
  return { allowed: true, reason: "verified" };
}

export async function buildPrivateDownloads({
  patchResult,
  retestResult,
  currentInputs = null,
  candidateFilename = "candidate.network.json",
  patchFilename = "repair.rfc6902.json",
  inverseFilename = "restore.rfc6902.json",
} = {}) {
  let isStale = false;
  if (currentInputs) {
    const freshness = await isRetestValid(retestResult, currentInputs);
    if (!freshness.valid) isStale = true;
  }

  let candidateDigest = null;
  if (patchResult?.candidate) {
    candidateDigest = await digestJson(patchResult.candidate);
  }

  const gate = canDownloadPrivateArtifacts({
    patchResult,
    retestResult,
    isStale,
    expectedCandidateDigest: candidateDigest,
  });
  if (!gate.allowed) {
    return { status: "disabled", reason: gate.reason, warning: PRIVATE_DOWNLOAD_WARNING };
  }

  return {
    status: "ready",
    warning: PRIVATE_DOWNLOAD_WARNING,
    candidateDigest,
    candidate: {
      filename: candidateFilename,
      mime: "application/json",
      content: stableStringify(patchResult.candidate, 2),
      algorithm: "sha256",
      digest: candidateDigest,
    },
    patch: {
      filename: patchFilename,
      mime: "application/json",
      content: stableStringify(patchResult.patch, 2),
    },
    inverse: {
      filename: inverseFilename,
      mime: "application/json",
      content: stableStringify(patchResult.inverse, 2),
    },
  };
}

export async function verifyDownloadedCandidate(downloadedJsonText, expectedDigest) {
  let parsed;
  try {
    parsed = JSON.parse(downloadedJsonText);
  } catch (err) {
    return { matches: false, reason: "invalid_json", actualDigest: null, expectedDigest };
  }
  const actualDigest = await digestJson(parsed);
  return {
    matches: actualDigest === expectedDigest,
    reason: actualDigest === expectedDigest ? "matched" : "digest_mismatch",
    actualDigest,
    expectedDigest,
  };
}

function buildMarkdownReport(sanitized) {
  const rs = sanitized.repairSummary;
  const lines = [
    "# RelayLab sanitized replay report",
    "",
    `- Mode: ${sanitized.mode}`,
    `- Generated: ${sanitized.time || "unspecified"}`,
    `- Runtime pins: ${sanitized.callers.map((c) => `\`${c}\``).join(", ")}`,
    `- Scope: ${rs.scope}`,
    `- Rollback status: ${rs.rollbackStatus}`,
    `- Repair status: ${rs.state}`,
  ];
  if (rs.candidateDigest) {
    lines.push(`- Tested candidate SHA-256: \`${rs.candidateDigest}\``);
  }
  if (rs.transform) {
    lines.push(`- Transform: \`${rs.transform}\``);
  }
  lines.push(
    `- Raw diffs included: no`,
    `- Private config included: no`,
    "",
    "## Outcome differences",
    "",
    "| Caller | Previous | Update | Rollback | Change | Recovery |",
    "|---|---|---|---|---|---|",
    ...sanitized.changes.map(
      (x, i) =>
        "| " +
        [
          x.caller.slice(0, 7),
          ...sanitized.runs.map((row) => row[i]?.verdict || "Inconclusive"),
          x.update,
          x.rollback,
        ].join(" | ") +
        " |",
    ),
    "",
    "## Limitations",
    "",
    ...rs.limitations.map((item) => `- ${item}`),
    "",
    "## Reproduction steps",
    "",
    ...rs.reproductionSteps.map((step, i) => `${i + 1}. ${step}`),
  );
  return lines.join("\n");
}

export function buildSanitizedReplayReport({
  report,
  patchResult = null,
  retestResult = null,
  projectionInputs = null,
  isDemo = false,
  time = new Date().toISOString(),
} = {}) {
  // Reuse #12 bundle() so raw messages, paths, credentials, and tool names are stripped/aliased.
  const baseInput = {
    time,
    mode: isDemo ? "Harbor Tours read" : "Projected registration",
    callers: report.callers,
    columns: report.columns || ["Previous", "Update", "Rollback"],
    runs: report.runs,
    ...(projectionInputs ? { inputs: projectionInputs } : {}),
  };
  const safe = bundle(baseInput);

  // Double-check aliased inputs carry no raw names even if caller supplied report.inputs
  if (projectionInputs) {
    safe.inputs = aliases(projectionInputs);
  }

  const registrationOnly = !isDemo;
  const scope = isDemo
    ? "Controlled synthetic Harbor Tours read (get_tours_state: 4 tours, 10 page facts)."
    : "Registration only (aliased projection in simulated bridge; no private configuration required).";

  const limitations = isDemo
    ? [
        "Tests a single synthetic read action on pinned runtimes; does not test writes or arbitrary production sites.",
        "Raw diffs and full configuration files are excluded from this shareable report.",
      ]
    : [
        "Checks tool registration topology using stable aliases only; execution and live permissions are not verified.",
        "Raw diffs, original tool names, credentials, paths, and private messages are excluded from this shareable report.",
      ];

  const reproductionSteps = [
    "Build a clean checkout with `node build.mjs`.",
    "Save this JSON report as `relaylab-report.json`.",
    "Run `node cli.mjs replay relaylab-report.json` to reproduce verdicts without the private file.",
  ];

  const safeRollbackStatus =
    retestResult?.rollbackStatus ||
    (report.runs?.[2]?.every((r) => r?.verdict === "Pass")
      ? "passed"
      : report.runs?.[2]?.some((r) => r?.verdict === "Inconclusive")
        ? "inconclusive"
        : "failed");

  const safeState =
    retestResult?.status || (patchResult?.status === "generated" ? "inconclusive" : "unsupported");

  // Only allow safe allowlisted fields inside repairSummary — NEVER raw diffs or messages
  safe.repairSummary = {
    state: ["verified", "unverified", "blocked", "inconclusive", "unsupported", "rejected"].includes(safeState)
      ? safeState
      : "inconclusive",
    transform:
      patchResult?.transform === "strip_redundant_website_toolboxes"
        ? "strip_redundant_website_toolboxes"
        : null,
    candidateDigest:
      typeof retestResult?.candidateIdentity?.digest === "string" &&
      /^[0-9a-f]{64}$/.test(retestResult.candidateIdentity.digest)
        ? retestResult.candidateIdentity.digest
        : null,
    rollbackStatus: ["passed", "failed", "inconclusive", "not_tested"].includes(safeRollbackStatus)
      ? safeRollbackStatus
      : "not_tested",
    removedDeclarationCount:
      Number.isInteger(patchResult?.summary?.removedDeclarations)
        ? patchResult.summary.removedDeclarations
        : 0,
    removedReferenceCount:
      Number.isInteger(patchResult?.summary?.removedReferences)
        ? patchResult.summary.removedReferences
        : 0,
    registrationOnly,
    includesRawDiff: false,
    includesPrivateConfig: false,
    scope,
    limitations,
    reproductionSteps,
  };

  safe.markdown = buildMarkdownReport(safe);

  return {
    json: safe,
    jsonText: JSON.stringify(safe, null, 2),
    markdown: safe.markdown,
  };
}
