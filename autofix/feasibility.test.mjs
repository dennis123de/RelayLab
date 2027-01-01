import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import {
  PINNED_CALLERS,
  SAFE_TRANSFORMS,
  analyzeFeasibility,
  diffToolTables,
  inspectNetwork,
} from "./feasibility.mjs";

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
const harborPrev = readJson("dist/publisher/previous.json");
const harborUpd = readJson("dist/publisher/marrow_point_harbor_tours.network.json");
const harborManifest = readJson("dist/publisher/agent-manifest.json");

const harborPrevSnap = JSON.stringify(harborPrev);
const harborUpdSnap = JSON.stringify(harborUpd);

// 1. Harbor Tours single-read bridge: reproduces collision on 2e60b89, rollback passes, no safe narrow patch
{
  const res = await analyzeFeasibility({
    previous: harborPrev,
    update: harborUpd,
    runtimes,
    manifest: harborManifest,
    actionsCatalog: [{ name: "get_tours_state", availability: "bridge", effect: "read" }],
    catalogComplete: true,
    isTop: false,
    targetAgent: "harbor_tours_assistant",
    targetTool: "website_get_tours_state",
  });
  assert.equal(res.status, "unsupported");
  assert.equal(res.reason, "no_safe_minimal_patch");
  assert.equal(res.rollbackPasses, true);
  assert.deepEqual(res.safeTransforms, []);
  assert.equal(res.diagnosis.affectedAgent, "harbor_tours_assistant");
  assert.equal(res.diagnosis.collidingTool, "website_get_tours_state");
  assert.equal(res.diagnosis.failingEvent, "Duplicate website tool: website_get_tours_state");
  assert.deepEqual(res.diagnosis.failingCallers, [PINNED_CALLERS[0]]);
  assert.deepEqual(
    res.diagnosis.declaration.sharedByAgents,
    ["harbor_tours_assistant", "tours_basket"],
  );
  // Every candidate probe must be rejected with concrete reasons
  const byId = Object.fromEntries(res.probeResults.map((p) => [p.id, p]));
  assert.equal(byId.remove_colliding_ref.safe, false);
  assert.ok(byId.remove_colliding_ref.blockingReasons.includes("lost_tools"));
  assert.equal(byId.remove_colliding_ref_and_decl.safe, false);
  assert.ok(byId.remove_colliding_ref_and_decl.blockingReasons.includes("shared_declaration"));
  assert.ok(byId.remove_colliding_ref_and_decl.blockingReasons.includes("dangling_reference"));
  assert.ok(byId.remove_colliding_ref_and_decl.blockingReasons.includes("lost_tools"));
  assert.equal(byId.rename_colliding_decl_alias.safe, false);
  assert.ok(byId.rename_colliding_decl_alias.blockingReasons.includes("alias_or_phantom_tool"));
  assert.ok(byId.rename_colliding_decl_alias.blockingReasons.includes("lost_tools"));
  assert.equal(byId.strip_redundant_website_toolboxes.safe, false);
  assert.ok(byId.strip_redundant_website_toolboxes.blockingReasons.includes("newly_exposed_actions"));
  // Verify inputs were never mutated
  assert.equal(JSON.stringify(harborPrev), harborPrevSnap);
  assert.equal(JSON.stringify(harborUpd), harborUpdSnap);
}

// 2. Harbor Tours full 5-action upstream bridge: also unsupported; newly exposed actions on sub-agents
{
  const upstreamBridge = [
    "get_tours_state",
    "get_good_to_know",
    "find_departures",
    "book_departure",
    "cancel_tour_booking",
  ].map((name) => ({ name, availability: "bridge", effect: "read" }));
  const res = await analyzeFeasibility({
    previous: harborPrev,
    update: harborUpd,
    runtimes,
    manifest: harborManifest,
    actionsCatalog: upstreamBridge,
    catalogComplete: true,
    isTop: false,
    targetAgent: "harbor_tours_assistant",
    targetTool: "website_get_tours_state",
  });
  assert.equal(res.status, "unsupported");
  assert.equal(res.rollbackPasses, true);
  const strip = res.probeResults.find((p) => p.id === "strip_redundant_website_toolboxes");
  assert.equal(strip.safe, false);
  assert.ok(strip.blockingReasons.includes("newly_exposed_actions"));
  // Verify tours_reservations gained all 5 bridge actions
  const trDiff = strip.diffsByCaller[PINNED_CALLERS[2]].tours_reservations;
  assert.equal(trDiff.newlyExposed.length, 5);
}

// 3. Harbor Tours without targetAgent: detects ambiguous multi-agent ownership
{
  const res = await analyzeFeasibility({
    previous: harborPrev,
    update: harborUpd,
    runtimes,
    manifest: harborManifest,
    actionsCatalog: [{ name: "get_tours_state", availability: "bridge", effect: "read" }],
    catalogComplete: true,
    isTop: false,
  });
  assert.equal(res.status, "unsupported");
  assert.equal(res.reason, "ambiguous_ownership");
  assert.deepEqual(
    res.details.affectedAgents.sort(),
    ["harbor_tours_assistant", "tours_basket"],
  );
}

// 4. Positive case: single-agent network listing full allowed catalog (RelayLab shape)
const relayManifest = readJson("dist/site/agent-manifest.json");
const relayUpdate = readJson("dist/site/relaylab.network.json");
const relayPrev = structuredClone(relayUpdate);
relayPrev.tools = [{ ...relayUpdate.tools[0], tools: [] }];
{
  const res = await analyzeFeasibility({
    previous: relayPrev,
    update: relayUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"].map((name) => ({
      name,
      availability: "bridge",
      effect: "read",
    })),
    catalogComplete: true,
    isTop: false,
    networkName: "relaylab",
  });
  assert.equal(res.status, "repairable");
  assert.deepEqual(res.safeTransforms, ["strip_redundant_website_toolboxes"]);
  assert.ok(res.assumptions.length >= 4);
  const strip = res.probeResults.find((p) => p.id === "strip_redundant_website_toolboxes");
  assert.equal(strip.safe, true);
  assert.deepEqual(strip.blockingReasons, []);
  for (const caller of PINNED_CALLERS) {
    assert.equal(strip.diffsByCaller[caller].release_guide.exactMatch, true);
  }
}

// 5. Incomplete catalog blocks strip_redundant_website_toolboxes even on single-agent network
{
  const res = await analyzeFeasibility({
    previous: relayPrev,
    update: relayUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"].map((name) => ({
      name,
      availability: "bridge",
      effect: "read",
    })),
    catalogComplete: false,
    isTop: false,
    networkName: "relaylab",
  });
  assert.equal(res.status, "unsupported");
  const strip = res.probeResults.find((p) => p.id === "strip_redundant_website_toolboxes");
  assert.equal(strip.safe, false);
  assert.ok(strip.blockingReasons.includes("incomplete_catalog"));
}

// 6. Negative test: missing baseline
{
  for (const badPrev of [null, undefined, {}, { tools: [] }]) {
    const res = await analyzeFeasibility({
      previous: badPrev,
      update: relayUpdate,
      runtimes,
      manifest: relayManifest,
      actionsCatalog: ["compare_releases", "release_evidence"],
      networkName: "relaylab",
    });
    assert.equal(res.status, "unsupported");
    assert.equal(res.reason, "missing_baseline");
    assert.equal(res.rollbackPasses, false);
  }
}

// 7. Negative test: unrelated duplicate (repeated ref in agent.tools / baseline already colliding / wrong target)
{
  const repeatedUpdate = structuredClone(relayPrev);
  repeatedUpdate.tools[0].tools = ["website_compare_releases", "website_compare_releases"];
  repeatedUpdate.tools.push({ name: "website_compare_releases", toolbox: "website_compare_releases" });
  const resRepeated = await analyzeFeasibility({
    previous: relayPrev,
    update: repeatedUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"],
    networkName: "relaylab",
  });
  assert.equal(resRepeated.status, "unsupported");
  assert.equal(resRepeated.reason, "unrelated_duplicate");

  const resWrongTarget = await analyzeFeasibility({
    previous: relayPrev,
    update: relayUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"],
    networkName: "relaylab",
    targetTool: "website_nonexistent",
  });
  assert.equal(resWrongTarget.status, "unsupported");
  assert.equal(resWrongTarget.reason, "unrelated_duplicate");

  const resBadBaseline = await analyzeFeasibility({
    previous: relayUpdate,
    update: relayUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"],
    networkName: "relaylab",
  });
  assert.equal(resBadBaseline.status, "unsupported");
  assert.equal(resBadBaseline.reason, "baseline_not_passing");
}

// 8. Negative test: ambiguous ownership (duplicate declaration names + alias collision + two declarations same toolbox)
{
  const dupDeclUpdate = structuredClone(relayUpdate);
  dupDeclUpdate.tools.push({ name: "website_compare_releases", toolbox: "website_compare_releases" });
  const res1 = await analyzeFeasibility({
    previous: relayPrev,
    update: dupDeclUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"],
    networkName: "relaylab",
  });
  assert.equal(res1.status, "unsupported");
  assert.equal(res1.reason, "ambiguous_ownership");

  const aliasTargetUpdate = structuredClone(relayUpdate);
  aliasTargetUpdate.tools.push({ name: "other_alias", toolbox: "website_compare_releases" });
  const res2 = await analyzeFeasibility({
    previous: relayPrev,
    update: aliasTargetUpdate,
    runtimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"],
    networkName: "relaylab",
  });
  assert.equal(res2.status, "unsupported");
  assert.equal(res2.reason, "ambiguous_ownership");

  const info = inspectNetwork({
    tools: [
      { name: "agent_a", tools: ["alias_x"] },
      { name: "alias_x", toolbox: "website_read" },
    ],
  });
  assert.equal(info.aliases.length, 1);
  assert.equal(info.aliases[0].isAlias, true);
}

// 9. Negative test: timeout
{
  const hangingRuntimes = [
    {
      id: "hang_runtime",
      AgentNetwork: runtimes[0].AgentNetwork,
      buildToolTable: () => new Promise(() => {}),
    },
  ];
  const res = await analyzeFeasibility({
    previous: relayPrev,
    update: relayUpdate,
    runtimes: hangingRuntimes,
    manifest: relayManifest,
    actionsCatalog: ["compare_releases", "release_evidence"],
    networkName: "relaylab",
    timeoutMs: 40,
  });
  assert.equal(res.status, "unsupported");
  assert.equal(res.reason, "timeout");
  assert.equal(res.rollbackPasses, false);
}

// 10. Direct tool table diff check (lost, newlyExposed, kindChanged, aliases)
{
  const diff = diffToolTables(
    {
      entries: {
        website_a: { kind: "website", ref: "a" },
        website_b: { kind: "website", ref: "b" },
      },
    },
    {
      entries: {
        website_a: { kind: "toolbox", ref: "a" },
        alias_c: { kind: "website", ref: "c" },
      },
      duplicateSchemas: ["alias_c"],
    },
  );
  assert.equal(diff.exactMatch, false);
  assert.deepEqual(diff.lost, ["website_b"]);
  assert.deepEqual(diff.newlyExposed, ["alias_c"]);
  assert.equal(diff.kindChanged.length, 1);
  assert.equal(diff.aliases.length, 1);
  assert.deepEqual(diff.duplicateSchemas, ["alias_c"]);
}

// 11. SAFE_TRANSFORMS documents safe & unsafe transforms explicitly
assert.equal(SAFE_TRANSFORMS.strip_redundant_website_toolboxes.provenSafe, true);
assert.equal(SAFE_TRANSFORMS.remove_colliding_ref.provenSafe, false);
assert.equal(SAFE_TRANSFORMS.remove_colliding_ref_and_decl.provenSafe, false);
assert.equal(SAFE_TRANSFORMS.rename_colliding_decl_alias.provenSafe, false);

console.log(
  "AutoFix #18 feasibility tests passed: Harbor Tours (single-read, 5-action bridge, auto-ownership), RelayLab positive case, incomplete catalog, missing baseline, unrelated duplicate, ambiguous ownership, alias/shared detection, timeout, and non-mutation.",
);
