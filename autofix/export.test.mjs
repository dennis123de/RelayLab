import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PINNED_CALLERS } from "./feasibility.mjs";
import { generateLocalPatch } from "./patch.mjs";
import { computeInputFingerprint } from "./retest.mjs";
import {
  PRIVATE_DOWNLOAD_WARNING,
  buildPrivateDownloads,
  buildSanitizedReplayReport,
  canDownloadPrivateArtifacts,
  verifyDownloadedCandidate,
} from "./export.mjs";

const readJson = (rel) => JSON.parse(readFileSync(resolve(rel), "utf8"));
const relayUpdate = readJson("dist/site/relaylab.network.json");
const relayCatalog = ["compare_releases", "release_evidence"];
const relayPrev = structuredClone(relayUpdate);
relayPrev.tools = [{ ...relayUpdate.tools[0], tools: [] }];

// Generate a real #19 patch candidate
const patchResult = generateLocalPatch({
  update: relayUpdate,
  allowedActions: relayCatalog,
  catalogComplete: true,
});
assert.equal(patchResult.status, "generated");

const verifiedDigest = (
  await buildPrivateDownloads({
    patchResult,
    retestResult: {
      status: "verified",
      safe: true,
      candidateIdentity: { algorithm: "sha256", digest: "0".repeat(64) },
    },
  })
);
// Mismatched digest MUST be disabled!
assert.equal(verifiedDigest.status, "disabled");
assert.equal(verifiedDigest.reason, "candidate_digest_mismatch");

// Build a matching verified retest record
const { digestJson } = await import("./patch.mjs");
const realDigest = await digestJson(patchResult.candidate);
const inputs = {
  previous: relayPrev,
  update: relayUpdate,
  candidate: patchResult.candidate,
  callers: PINNED_CALLERS,
  mode: "projection",
  consent: true,
  permissionsChecked: true,
};
const fp = await computeInputFingerprint(inputs);
const retestResult = {
  status: "verified",
  safe: true,
  rollbackStatus: "passed",
  candidateIdentity: { algorithm: "sha256", digest: realDigest },
  inputFingerprint: fp,
};

// 1. Private downloads succeed ONLY when verified, fresh, and matching digest
{
  const priv = await buildPrivateDownloads({
    patchResult,
    retestResult,
    currentInputs: inputs,
  });
  assert.equal(priv.status, "ready");
  assert.equal(priv.warning, PRIVATE_DOWNLOAD_WARNING);
  assert.match(priv.warning, /secrets/i);
  assert.equal(priv.candidate.digest, realDigest);

  // Downloaded candidate matches tested file exactly
  const match = await verifyDownloadedCandidate(priv.candidate.content, realDigest);
  assert.equal(match.matches, true);

  // Editing even one field breaks the identity proof
  const tampered = JSON.parse(priv.candidate.content);
  tampered.metadata.description += "!";
  const mismatch = await verifyDownloadedCandidate(JSON.stringify(tampered), realDigest);
  assert.equal(mismatch.matches, false);
  assert.equal(mismatch.reason, "digest_mismatch");

  // Patch & inverse are valid RFC 6902 arrays
  assert.ok(Array.isArray(JSON.parse(priv.patch.content)));
  assert.ok(Array.isArray(JSON.parse(priv.inverse.content)));
}

// 2. Private downloads disabled on stale, unverified, blocked, rejected, or missing patch
{
  assert.equal(
    canDownloadPrivateArtifacts({ patchResult, retestResult, isStale: true }).allowed,
    false,
  );
  assert.equal(
    canDownloadPrivateArtifacts({
      patchResult,
      retestResult: { ...retestResult, status: "blocked", safe: false },
    }).allowed,
    false,
  );
  assert.equal(
    canDownloadPrivateArtifacts({
      patchResult,
      retestResult: { ...retestResult, status: "unverified", safe: false },
    }).allowed,
    false,
  );
  assert.equal(
    canDownloadPrivateArtifacts({
      patchResult: { status: "rejected", reason: "shared_declaration" },
      retestResult,
    }).allowed,
    false,
  );

  // Stale currentInputs disables buildPrivateDownloads automatically
  const staleInputs = { ...inputs, consent: false };
  const stalePriv = await buildPrivateDownloads({
    patchResult,
    retestResult,
    currentInputs: staleInputs,
  });
  assert.equal(stalePriv.status, "disabled");
  assert.equal(stalePriv.reason, "stale_result");
}

// 3. Canary leak test: credentials, paths, private messages, tool/agent names, raw diffs NEVER leak
{
  const CANARIES = [
    "CRED_CANARY_sk-9999999999",
    "TOKEN_CANARY_xyz",
    "COOKIE_CANARY_sid",
    "PASSWORD_CANARY_pw",
    "C:\\Users\\secret\\PATH_CANARY\\config.json",
    "PRIVATE_MESSAGE_CANARY",
    "TOOL_NAME_CANARY",
    "AGENT_NAME_CANARY",
    "RAW_DIFF_CANARY_path",
  ];
  const rawReport = {
    callers: PINNED_CALLERS,
    columns: ["Previous", "Update", "Rollback"],
    agent: "AGENT_NAME_CANARY",
    cookie: "COOKIE_CANARY_sid",
    token: "TOKEN_CANARY_xyz",
    password: "PASSWORD_CANARY_pw",
    credential: "CRED_CANARY_sk-9999999999",
    path: "C:\\Users\\secret\\PATH_CANARY\\config.json",
    privateMessage: "PRIVATE_MESSAGE_CANARY",
    runs: [
      [
        { verdict: "Pass", step: "Tool registration", receipt: "registered", message: "PRIVATE_MESSAGE_CANARY" },
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
      ],
      [
        {
          verdict: "Breaks",
          step: "Tool registration",
          error: "Duplicate website tool: website_TOOL_NAME_CANARY",
          message: "PRIVATE_MESSAGE_CANARY",
          path: "C:\\Users\\secret\\PATH_CANARY\\config.json",
        },
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
      ],
      [
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
        { verdict: "Pass", step: "Tool registration", receipt: "registered" },
      ],
    ],
  };

  const projectionInputs = [
    { action: "website_TOOL_NAME_CANARY", refs: [], defs: [] },
    {
      action: "website_TOOL_NAME_CANARY",
      refs: ["website_TOOL_NAME_CANARY"],
      defs: [{ name: "website_TOOL_NAME_CANARY", toolbox: "website_TOOL_NAME_CANARY" }],
    },
  ];

  const leakyPatch = {
    ...patchResult,
    changedPaths: [{ path: "RAW_DIFF_CANARY_path", value: "CRED_CANARY_sk-9999999999", reason: "PRIVATE_MESSAGE_CANARY" }],
  };

  const sanitized = buildSanitizedReplayReport({
    report: rawReport,
    patchResult: leakyPatch,
    retestResult,
    projectionInputs,
    isDemo: false,
    time: "2027-01-01T00:00:00.000Z",
  });

  for (const canary of CANARIES) {
    assert.ok(!sanitized.jsonText.includes(canary), `Leaked ${canary} in sanitized JSON`);
    assert.ok(!sanitized.markdown.includes(canary), `Leaked ${canary} in sanitized Markdown`);
  }
  assert.equal(sanitized.json.repairSummary.includesRawDiff, false);
  assert.equal(sanitized.json.repairSummary.includesPrivateConfig, false);
  assert.equal(sanitized.json.repairSummary.candidateDigest, realDigest);
  assert.match(sanitized.markdown, /Outcome differences/);
  assert.match(sanitized.markdown, /Limitations/);
  assert.match(sanitized.markdown, /Reproduction steps/);
  assert.match(sanitized.markdown, /cli\.mjs replay/);
  assert.match(sanitized.markdown, /2e60b89778581302c86fd14620dbb7afb1832eee/);

  // 4. Prove sanitized projection replays cleanly with `node cli.mjs replay` WITHOUT any private file!
  const temp = mkdtempSync(join(tmpdir(), "relaylab-export-"));
  try {
    const reportPath = join(temp, "sanitized-report.json");
    writeFileSync(reportPath, sanitized.jsonText);
    const replay = spawnSync(process.execPath, ["cli.mjs", "replay", reportPath], {
      encoding: "utf8",
    });
    assert.equal(replay.status, 1, replay.stderr + " " + replay.stdout.slice(-400));
    const parsed = JSON.parse(replay.stdout);
    assert.equal(parsed.matches, true);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// 5. Browser-local guarantee: export.mjs has no Node imports or network calls
{
  const src = readFileSync(resolve("autofix/export.mjs"), "utf8");
  assert.ok(!src.includes("node:"));
  assert.ok(!/\bfetch\s*\(/.test(src));
  assert.ok(!/\bXMLHttpRequest\b/.test(src));
}

console.log(
  "AutoFix #22 export tests passed: private download gating, secret warnings, SHA-256 identity match/mismatch, all canary checks (credential, token, cookie, password, path, private message, tool/agent name, raw diff), clean cli.mjs replay, and zero Node/network I/O.",
);
