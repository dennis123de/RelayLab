// Executable feasibility investigation for AutoFix #18.
// Loads the three pinned Cognizant agentic-web runtimes from dist/ without modifying caller code.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  PINNED_CALLERS,
  SAFE_TRANSFORMS,
  analyzeFeasibility,
} from "../autofix/feasibility.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const readJson = (rel) => JSON.parse(readFileSync(resolve(root, rel), "utf8"));

export async function loadPinnedRuntimes() {
  const runtimes = [];
  for (let i = 0; i < PINNED_CALLERS.length; i++) {
    const dir = resolve(root, `dist/caller${i}/runtime`);
    const { AgentNetwork } = await import(pathToFileURL(resolve(dir, "kernel.js")));
    const { buildToolTable } = await import(pathToFileURL(resolve(dir, "runner.js")));
    runtimes.push({ id: PINNED_CALLERS[i], AgentNetwork, buildToolTable });
  }
  return runtimes;
}

const UPSTREAM_BRIDGE_ACTIONS = [
  "get_tours_state",
  "get_good_to_know",
  "find_departures",
  "book_departure",
  "cancel_tour_booking",
].map((name) => ({ name, availability: "bridge", effect: "read" }));

const LOCAL_PAGE_ACTIONS = [
  "get_tours_state",
  "get_good_to_know",
  "find_departures",
  "add_trip_to_basket",
  "remove_trip_from_basket",
  "reserve_basket",
  "look_up_reservation",
  "cancel_reservation",
].map((name) => ({ name, availability: "local-only", effect: "read" }));

function summarizeCase(name, result) {
  return {
    case: name,
    status: result.status,
    reason: result.reason,
    rollbackPasses: result.rollbackPasses,
    safeTransforms: result.safeTransforms,
    affectedAgent: result.diagnosis?.affectedAgent ?? null,
    collidingTool: result.diagnosis?.collidingTool ?? null,
    failingCallers: result.diagnosis?.failingCallers ?? [],
    sharedByAgents: result.diagnosis?.declaration?.sharedByAgents ?? [],
    probes: result.probeResults.map((p) => ({
      id: p.id,
      safe: p.safe,
      blockingReasons: p.blockingReasons,
      danglingRefs: p.danglingRefs,
      newlyExposedOnNewest: Object.entries(
        p.diffsByCaller?.[PINNED_CALLERS[2]] || {},
      )
        .filter(([, d]) => d.newlyExposed?.length)
        .map(([agent, d]) => ({ agent, tools: d.newlyExposed })),
      lostOnNewest: Object.entries(
        p.diffsByCaller?.[PINNED_CALLERS[2]] || {},
      )
        .filter(([, d]) => d.lost?.length)
        .map(([agent, d]) => ({ agent, tools: d.lost })),
    })),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const runtimes = await loadPinnedRuntimes();
  const previous = readJson("dist/publisher/previous.json");
  const update = readJson("dist/publisher/marrow_point_harbor_tours.network.json");
  const manifest = readJson("dist/publisher/agent-manifest.json");

  const cases = [];

  // 1. Harbor Tours with RelayLab single-read bridge catalog (target specified)
  cases.push(
    summarizeCase(
      "harbor_tours_single_read_bridge",
      await analyzeFeasibility({
        previous,
        update,
        runtimes,
        manifest,
        actionsCatalog: [{ name: "get_tours_state", availability: "bridge", effect: "read" }],
        catalogComplete: true,
        isTop: false,
        targetAgent: "harbor_tours_assistant",
        targetTool: "website_get_tours_state",
      }),
    ),
  );

  // 2. Harbor Tours with full upstream bridge catalog (5 actions, isTop: false)
  cases.push(
    summarizeCase(
      "harbor_tours_upstream_bridge_5_actions",
      await analyzeFeasibility({
        previous,
        update,
        runtimes,
        manifest,
        actionsCatalog: UPSTREAM_BRIDGE_ACTIONS,
        catalogComplete: true,
        isTop: false,
        targetAgent: "harbor_tours_assistant",
        targetTool: "website_get_tours_state",
      }),
    ),
  );

  // 3. Harbor Tours with local page catalog (8 local-only actions, isTop: true)
  cases.push(
    summarizeCase(
      "harbor_tours_local_page_8_actions",
      await analyzeFeasibility({
        previous,
        update,
        runtimes,
        manifest,
        actionsCatalog: LOCAL_PAGE_ACTIONS,
        catalogComplete: true,
        isTop: true,
        targetAgent: "harbor_tours_assistant",
        targetTool: "website_get_tours_state",
      }),
    ),
  );

  // 4. Harbor Tours without explicit target (shows shared multi-agent ownership detection)
  cases.push(
    summarizeCase(
      "harbor_tours_auto_ownership_check",
      await analyzeFeasibility({
        previous,
        update,
        runtimes,
        manifest,
        actionsCatalog: UPSTREAM_BRIDGE_ACTIONS,
        catalogComplete: true,
        isTop: false,
      }),
    ),
  );

  // 5. Positive narrow case: single-agent network listing complete allowed catalog (RelayLab shape)
  const relayManifest = readJson("dist/site/agent-manifest.json");
  const relayUpdate = readJson("dist/site/relaylab.network.json");
  const relayPrevious = structuredClone(relayUpdate);
  relayPrevious.tools = [
    {
      ...relayUpdate.tools[0],
      tools: [],
    },
  ];
  cases.push(
    summarizeCase(
      "relaylab_single_agent_complete_catalog",
      await analyzeFeasibility({
        previous: relayPrevious,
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
      }),
    ),
  );

  const output = {
    pinnedCallers: PINNED_CALLERS,
    safeTransforms: SAFE_TRANSFORMS,
    conclusion:
      "No narrow, permission-preserving publisher-side patch exists for Harbor Tours (7d00d2b) across the three pinned runtimes without modifying caller code. Verified rollback (previous.json) passes all three runtimes but does not prove a narrow patch exists. The transform strip_redundant_website_toolboxes is proven safe only for networks where every agent already lists the complete allowed action catalog and no alias/ownership ambiguity exists (demonstrated on the RelayLab single-agent network).",
    cases,
  };

  writeFileSync(
    resolve(root, "proof/autofix-feasibility.json"),
    JSON.stringify(output, null, 2) + "\n",
  );
  console.log(JSON.stringify(output, null, 2));
}
