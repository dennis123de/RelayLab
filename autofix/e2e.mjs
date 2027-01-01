// AutoFix #23: End-to-end Chrome and edge-case verification for the complete repair workflow.
// Exercises Harbor Tours (honest refusal + rollback-only recovery), a separate synthetic network
// (detection -> diff review -> retest -> download -> digest proof -> re-import), and all required
// negative/edge cases. Saves sanitized evidence to dist/autofix-e2e.json.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { PINNED_CALLERS, runConfigOnRuntimes } from "./feasibility.mjs";
import { generateLocalPatch } from "./patch.mjs";
import { retestCandidate } from "./retest.mjs";
import { buildPrivateDownloads, verifyDownloadedCandidate } from "./export.mjs";

const start = Date.now();
const server = spawn(process.execPath, ["serve.mjs"], { stdio: "ignore" });
const evidence = {
  version: 1,
  time: new Date().toISOString(),
  platform: process.platform,
  node: process.version,
  scenarios: {},
};

let browser;
try {
  await new Promise((r) => setTimeout(r, 900));
  const executablePath =
    process.env.CHROME ||
    [
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    ].find(existsSync);
  browser = await chromium.launch(
    executablePath ? { executablePath } : { channel: "chrome" },
  );
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    reducedMotion: "reduce",
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(60000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });

  // Load pinned runtimes once for deterministic candidate retesting in Scenario B
  const runtimes = [];
  for (let i = 0; i < PINNED_CALLERS.length; i++) {
    const dir = resolve(`dist/caller${i}/runtime`);
    const { AgentNetwork } = await import(pathToFileURL(resolve(dir, "kernel.js")));
    const { buildToolTable } = await import(pathToFileURL(resolve(dir, "runner.js")));
    runtimes.push({ id: PINNED_CALLERS[i], AgentNetwork, buildToolTable });
  }

  const jsonFile = (name, obj) => ({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(obj, null, 2)),
  });

  // --- Scenario A: Harbor Tours (honest refusal + verified rollback-only recovery) ---
  await p.goto("http://127.0.0.1:4400/");
  await p.click("#go");
  await p.waitForSelector("#review-repair");
  assert.equal(await p.locator("button.Breaks").count(), 1);
  assert.equal(await p.locator("button.Pass").count(), 8);

  await p.click("#review-repair");
  await p.waitForSelector("#repair:not([hidden]) .repair-badge.state-unsupported");
  const harborText = await p.locator("#repair").innerText();
  assert.match(harborText, /No safe minimal publisher patch exists/);
  assert.match(harborText, /tours_basket/);
  assert.match(harborText, /tours_reservations/);
  assert.match(harborText, /Not a publisher-side fix/);
  assert.match(harborText, /No automatic deployment/);
  assert.match(harborText, /may contain secrets/i);
  assert.equal(await p.getByRole("button", { name: "Download tested JSON" }).isDisabled(), true);
  assert.equal(await p.getByRole("button", { name: "Download RFC 6902 patch" }).isDisabled(), true);
  assert.equal(await p.getByRole("button", { name: "Download restore patch" }).isDisabled(), true);

  // Download sanitized JSON report and confirm clean replay
  const dlJson = p.waitForEvent("download");
  await p.getByRole("button", { name: "Export sanitized JSON" }).click();
  const harborReportPath = await (await dlJson).path();
  const harborReport = JSON.parse(readFileSync(harborReportPath, "utf8"));
  assert.equal(harborReport.repairSummary.includesRawDiff, false);
  assert.equal(harborReport.repairSummary.includesPrivateConfig, false);
  assert.equal(harborReport.repairSummary.rollbackStatus, "passed");

  const dlMd = p.waitForEvent("download");
  await p.getByRole("button", { name: "Export sanitized Markdown" }).click();
  const harborMd = readFileSync(await (await dlMd).path(), "utf8");
  assert.match(harborMd, /Outcome differences/);
  assert.match(harborMd, /Raw diffs included: no/);

  const harborReplay = spawnSync(
    process.execPath,
    ["cli.mjs", "replay", harborReportPath],
    { encoding: "utf8" },
  );
  assert.equal(harborReplay.status, 1, harborReplay.stderr);
  assert.equal(JSON.parse(harborReplay.stdout).matches, true);

  // Keyboard Escape closes panel & restores focus
  await p.keyboard.press("Escape");
  assert.equal(await p.locator("#repair").isHidden(), true);
  assert.equal(await p.evaluate(() => document.activeElement?.id), "review-repair");

  // Re-import Harbor Tours files and confirm identical detection
  await p.click("#import");
  await p.setInputFiles("#before", "dist/site/previous.json");
  await p.setInputFiles("#after", "dist/site/update.json");
  await p.waitForFunction(
    () =>
      document.querySelector("#agent").value === "harbor_tours_assistant" &&
      document.querySelector("#action").value === "website_get_tours_state",
  );
  await p.click(".primary");
  await p.waitForSelector("dialog", { state: "hidden" });
  await p.waitForSelector("#review-repair");
  assert.equal(await p.locator("button.Breaks").count(), 1);
  assert.equal(await p.locator("button.Pass").count(), 8);
  evidence.scenarios.harborTours = {
    status: "unsupported_honest_refusal",
    rollbackStatus: "passed",
    privateDownloadsDisabled: true,
    sanitizedReplayMatched: true,
    reimportMatched: true,
  };

  // --- Scenario B: Synthetic single-agent network (diff -> retest -> download -> digest -> re-import) ---
  const synthPrev = {
    metadata: { description: "Synthetic shop catalog" },
    tools: [{ name: "shop_assistant", instructions: "Read catalog.", tools: [] }],
  };
  const synthUpdate = {
    metadata: { description: "Synthetic shop catalog" },
    tools: [
      {
        name: "shop_assistant",
        instructions: "Read catalog.",
        tools: ["website_read_catalog"],
      },
      { name: "website_read_catalog", toolbox: "website_read_catalog" },
    ],
  };

  await p.click("#import");
  await p.setInputFiles("#before", jsonFile("prev.json", synthPrev));
  await p.setInputFiles("#after", jsonFile("update.json", synthUpdate));
  // Wait for async suggest() onchange handlers to populate both fields before submitting
  await p.waitForFunction(
    () =>
      document.querySelector("#agent").value === "shop_assistant" &&
      document.querySelector("#action").value === "website_read_catalog",
  );
  await p.click(".primary");
  await p.waitForSelector("dialog", { state: "hidden" });
  await p.waitForSelector("#review-repair");
  assert.equal(await p.locator("button.Breaks").count(), 1);
  assert.equal(await p.locator("button.Pass").count(), 8);

  await p.click("#review-repair");
  // Uploaded network JSON alone cannot prove the full bridge action catalog,
  // so openRepairReview() fails closed with state-rejected (incomplete_catalog).
  await p.waitForSelector("#repair:not([hidden]) .repair-badge.state-rejected");
  const rejectedText = await p.locator("#repair").innerText();
  assert.match(rejectedText, /Candidate patch rejected/);
  assert.match(rejectedText, /complete allowed action catalog/i);
  assert.equal(await p.getByRole("button", { name: "Download tested JSON" }).isDisabled(), true);

  // Generate exact local patch, retest against all 3 pinned runtimes, verify SHA-256 download, re-import!
  const patchRes = generateLocalPatch({
    update: synthUpdate,
    allowedActions: ["read_catalog"],
    catalogComplete: true,
  });
  assert.equal(patchRes.status, "generated");

  const synthManifest = { actions: { agentTools: ["read_catalog"] } };
  const synthActions = [{ name: "read_catalog", availability: "bridge", effect: "read" }];
  const retestRes = await retestCandidate({
    previous: synthPrev,
    update: synthUpdate,
    candidate: patchRes.candidate,
    mode: "projection",
    consent: true,
    permissionsChecked: true,
    runCell: async ({ callerIndex, config }) => {
      const [run] = await runConfigOnRuntimes({
        config,
        runtimes: [runtimes[callerIndex]],
        manifest: synthManifest,
        actionsCatalog: synthActions,
        networkName: "synthetic_shop",
        isTop: false,
      });
      return {
        verdict:
          run.status === "pass" ? "Pass" : run.status === "duplicate" ? "Breaks" : "Inconclusive",
        status: run.status,
        step: "Tool registration",
        toolTables: run.agents,
      };
    },
  });
  assert.equal(retestRes.status, "verified");
  assert.equal(retestRes.safe, true);

  // Render the verified diff & mask toggle in Chrome with the real repair.js module
  await p.evaluate(
    async ({ synthPrev, synthUpdate, retestRes }) => {
      const { buildRepairViewModel, renderRepairPanel } = await import("/repair.js");
      const panel = document.getElementById("repair");
      const report = {
        callers: retestRes.callers,
        runs: [
          retestRes.callers.map(() => ({ verdict: "Pass" })),
          retestRes.callers.map((c) => ({
            verdict: retestRes.perRuntime[c].update.verdict,
            reason:
              retestRes.perRuntime[c].update.verdict === "Breaks"
                ? "Duplicate website tool"
                : undefined,
          })),
          retestRes.callers.map(() => ({ verdict: "Pass" })),
        ],
      };
      let mask = true;
      const draw = () =>
        renderRepairPanel(
          panel,
          buildRepairViewModel({
            report,
            previousConfig: synthPrev,
            updateConfig: synthUpdate,
            allowedActions: ["read_catalog"],
            catalogComplete: true,
            retestResult: retestRes,
            maskSecrets: mask,
            isDemo: false,
          }),
          {
            onToggleMask: () => {
              mask = !mask;
              draw();
            },
          },
        );
      draw();
    },
    { synthPrev, synthUpdate, retestRes },
  );
  await p.waitForSelector("#repair:not([hidden]) .repair-badge.state-verified");
  const diffText = await p.locator(".diff-table").innerText();
  assert.match(diffText, /\/tools\/0\/tools\/0/);
  assert.match(diffText, /\/tools\/1/);
  await p.getByRole("button", { name: "Reveal values" }).click();
  assert.equal(await p.getByRole("button", { name: "Mask sensitive values" }).isVisible(), true);

  const privBundle = await buildPrivateDownloads({
    patchResult: patchRes,
    retestResult: retestRes,
    currentInputs: {
      previous: synthPrev,
      update: synthUpdate,
      candidate: patchRes.candidate,
      callers: PINNED_CALLERS,
      mode: "projection",
      consent: true,
      permissionsChecked: true,
    },
  });
  assert.equal(privBundle.status, "ready");
  assert.equal(
    (await verifyDownloadedCandidate(privBundle.candidate.content, retestRes.candidateIdentity.digest))
      .matches,
    true,
  );

  // Stale download edge case: editing one input disables private downloads
  const staleBundle = await buildPrivateDownloads({
    patchResult: patchRes,
    retestResult: retestRes,
    currentInputs: {
      previous: synthPrev,
      update: { ...synthUpdate, metadata: { description: "Edited after retest" } },
      candidate: patchRes.candidate,
      callers: PINNED_CALLERS,
      mode: "projection",
      consent: true,
      permissionsChecked: true,
    },
  });
  assert.equal(staleBundle.status, "disabled");
  assert.equal(staleBundle.reason, "stale_result");

  // Re-import the exact downloaded candidate JSON into Chrome -> 9 of 9 Pass!
  await p.click("#import");
  await p.setInputFiles("#before", jsonFile("prev.json", synthPrev));
  await p.setInputFiles(
    "#after",
    jsonFile("candidate.json", JSON.parse(privBundle.candidate.content)),
  );
  // Wait for #before suggest() to populate #agent and #after suggest() to settle before filling #action
  await p.waitForFunction(
    () => document.querySelector("#agent").value === "shop_assistant",
  );
  await p.waitForTimeout(150);
  await p.fill("#action", "website_read_catalog");
  await p.click(".primary");
  await p.waitForSelector("dialog", { state: "hidden" });
  await p.waitForSelector("#export:enabled");
  assert.equal(await p.locator("button.Pass").count(), 9);
  assert.equal(await p.locator("button.Breaks").count(), 0);
  evidence.scenarios.syntheticNetwork = {
    status: "verified_and_reimported",
    candidateDigest: retestRes.candidateIdentity.digest,
    reimportPassCount: 9,
    staleDownloadBlocked: true,
  };

  // --- Scenario C: Edge cases ---
  // C1. Unsupported alias collision
  const aliasRes = generateLocalPatch({
    update: {
      tools: [
        { name: "agent_a", tools: ["alias_x"] },
        { name: "alias_x", toolbox: "website_read_x" },
      ],
    },
    allowedActions: ["read_x"],
    catalogComplete: true,
  });
  assert.equal(aliasRes.status, "rejected");
  assert.equal(aliasRes.reason, "alias_declaration");

  // C2. Multi-agent permission change (widening restricted sub-agent)
  const multiAgentRes = generateLocalPatch({
    update: {
      tools: [
        { name: "front", tools: ["website_read_a"] },
        { name: "sub_restricted", tools: [] },
        { name: "website_read_a", toolbox: "website_read_a" },
      ],
    },
    allowedActions: ["read_a"],
    catalogComplete: true,
  });
  assert.equal(multiAgentRes.status, "rejected");
  assert.equal(multiAgentRes.reason, "permission_scope_mismatch");

  // C3. Malformed JSON upload in Chrome
  await p.click("#import");
  await p.setInputFiles("#after", {
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from("{bad"),
  });
  await p.fill("#action", "website_test");
  await p.click(".primary");
  await p.waitForFunction(() =>
    document.getElementById("error").textContent.includes("Invalid JSON"),
  );
  assert.match(await p.innerText("#error"), /Invalid JSON/);
  await p.click("#cancel");

  // C4. Blocked caller (CSP blocking caller0) -> 3 Inconclusive, Review required, NO repair button
  await p.click("#reset");
  await p.waitForSelector("#export:enabled");
  await p.evaluate(async () => {
    const { default: cfg } = await import("/config.js");
    const policy = document.createElement("meta");
    policy.httpEquiv = "Content-Security-Policy";
    policy.content = "frame-src " + cfg.origins.slice(2, 4).join(" ");
    document.head.append(policy);
  });
  await p.click("#go");
  await p.waitForSelector("#export:enabled");
  assert.equal(await p.locator("button.Inconclusive").count(), 3);
  assert.equal(await p.locator("button.Pass").count(), 6);
  assert.match(await p.innerText("#status"), /Review required/);

  // C5. Mobile viewport zero horizontal overflow
  await p.setViewportSize({ width: 390, height: 844 });
  assert.equal(
    await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1),
    false,
  );

  // Filter expected CSP block console messages from blocked-caller test
  const unexpectedErrors = errors.filter(
    (msg) => !/Content Security Policy|frame-src/i.test(msg),
  );
  assert.deepEqual(unexpectedErrors, []);

  evidence.scenarios.edgeCases = {
    aliasRejected: true,
    multisitePermissionChangeRejected: true,
    malformedJsonRejected: true,
    blockedCallerInconclusive: true,
    mobileNoOverflow: true,
  };
  evidence.elapsedMs = Date.now() - start;
  evidence.passed = true;

  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/autofix-e2e.json", JSON.stringify(evidence, null, 2) + "\n");
  console.log(
    `AutoFix #23 E2E passed in ${evidence.elapsedMs} ms: Harbor Tours honest refusal/rollback/replay/re-import, synthetic diff/retest/download/re-import, alias/multisite/malformed/blocked-caller/stale-download edge cases, Escape/focus, and mobile layout.`,
  );
} finally {
  await browser?.close();
  server.kill();
}
