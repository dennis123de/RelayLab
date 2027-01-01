import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  applyPatch,
  deepEqual,
  digestJson,
  escapePointer,
  generateLocalPatch,
  parsePointer,
  restoreFromPatch,
  stableStringify,
  validateNetworkConfig,
} from "./patch.mjs";

const readJson = (rel) => JSON.parse(readFileSync(resolve(rel), "utf8"));

const relayUpdate = readJson("dist/site/relaylab.network.json");
const relayCatalog = ["compare_releases", "release_evidence"];
const harborUpdate = readJson("dist/publisher/marrow_point_harbor_tours.network.json");
const harborCatalog = readJson("dist/publisher/agent-manifest.json").actions.agentTools;

// 1. Happy path on RelayLab single-agent complete-catalog network
{
  const snap = JSON.stringify(relayUpdate);
  const res = generateLocalPatch({
    update: relayUpdate,
    allowedActions: relayCatalog,
    catalogComplete: true,
  });
  assert.equal(res.status, "generated");
  assert.equal(res.localOnly, true);
  assert.equal(res.transform, "strip_redundant_website_toolboxes");
  assert.equal(res.restoreMethod, "inverse_rfc6902");
  assert.equal(res.summary.removedDeclarations, 2);
  assert.equal(res.summary.removedReferences, 2);
  assert.equal(res.summary.roundTripVerified, true);
  assert.equal(res.summary.idempotent, true);
  // Original update must remain immutable
  assert.equal(JSON.stringify(relayUpdate), snap);

  // Patch applies cleanly to original and produces exact candidate
  const applied = applyPatch(relayUpdate, res.patch);
  assert.ok(deepEqual(applied, res.candidate));
  assert.equal(res.candidate.tools.length, 1);
  assert.deepEqual(res.candidate.tools[0].tools, []);

  // Inverse restores exact original file including ordering
  const restored = restoreFromPatch(res.candidate, res.inverse);
  assert.equal(JSON.stringify(restored), snap);

  // Forward patch contains precondition tests
  assert.ok(res.patch.some((op) => op.op === "test"));
  assert.ok(res.inverse.some((op) => op.op === "test"));

  // Idempotency: running again on candidate makes no repeated edits
  const second = generateLocalPatch({
    update: res.candidate,
    allowedActions: relayCatalog,
    catalogComplete: true,
  });
  assert.equal(second.status, "rejected");
  assert.equal(second.reason, "no_changes_needed");
}

// 2. Determinism: identical inputs produce byte-identical candidate, patch, inverse, and digest
{
  const a = generateLocalPatch({
    update: relayUpdate,
    allowedActions: relayCatalog,
    catalogComplete: true,
  });
  const b = generateLocalPatch({
    update: relayUpdate,
    allowedActions: relayCatalog,
    catalogComplete: true,
  });
  assert.equal(stableStringify(a.candidate), stableStringify(b.candidate));
  assert.equal(stableStringify(a.patch), stableStringify(b.patch));
  assert.equal(stableStringify(a.inverse), stableStringify(b.inverse));
  assert.equal(await digestJson(a.candidate), await digestJson(b.candidate));
}

// 3. Declarations placed BEFORE agent still restore exact original indices and order
{
  const reordered = {
    metadata: { release: "2.0.0", consentPolicy: "explicit" },
    llm_config: { model_name: "test-model" },
    link_labels: { "https://partner.example/a": "Partner A" },
    tools: [
      { name: "website_read_a", toolbox: "website_read_a" },
      {
        name: "front_agent",
        instructions: "Read via website_read_a.",
        allow: { to_upstream: { sly_data: ["session_note"] } },
        tools: ["website_read_a", "https://partner.example/a", "helper_agent"],
      },
      { name: "helper_agent", instructions: "Helper", tools: [] },
    ],
  };
  const snap = JSON.stringify(reordered);
  // Note: helper_agent doesn't list website_read_a, so include it to prove preservation of multi-agent release changes
  reordered.tools[2].tools = ["website_read_a"];
  // Wait — shared declaration MUST be rejected! Test that directly first:
  const sharedRes = generateLocalPatch({
    update: reordered,
    allowedActions: ["read_a"],
    catalogComplete: true,
  });
  assert.equal(sharedRes.status, "rejected");
  assert.equal(sharedRes.reason, "shared_declaration");

  // Single-agent with declaration before agent + unrelated release fields preserved
  const singleBefore = {
    metadata: { release: "2.0.0", consentPolicy: "explicit" },
    llm_config: { model_name: "test-model" },
    link_labels: { "https://partner.example/a": "Partner A" },
    tools: [
      { name: "website_read_a", toolbox: "website_read_a" },
      {
        name: "front_agent",
        instructions: "Keep me intact.",
        allow: { to_upstream: { sly_data: ["session_note"] } },
        tools: ["website_read_a", "https://partner.example/a"],
      },
    ],
  };
  const singleSnap = JSON.stringify(singleBefore);
  const res = generateLocalPatch({
    update: singleBefore,
    allowedActions: ["read_a"],
    catalogComplete: true,
  });
  assert.equal(res.status, "generated");
  assert.deepEqual(res.candidate.metadata, singleBefore.metadata);
  assert.deepEqual(res.candidate.llm_config, singleBefore.llm_config);
  assert.deepEqual(res.candidate.link_labels, singleBefore.link_labels);
  assert.deepEqual(res.candidate.tools[0].allow, singleBefore.tools[1].allow);
  assert.deepEqual(res.candidate.tools[0].tools, ["https://partner.example/a"]);
  assert.equal(JSON.stringify(restoreFromPatch(res.candidate, res.inverse)), singleSnap);
  assert.equal(JSON.stringify(singleBefore), singleSnap);
  // Suppress unused variable lint
  assert.ok(snap.length > 0);
}

// 4. Rejects un-proven transforms from #18
{
  for (const bad of [
    "remove_colliding_ref",
    "remove_colliding_ref_and_decl",
    "rename_colliding_decl_alias",
    "unknown_transform",
  ]) {
    const res = generateLocalPatch({
      update: relayUpdate,
      transform: bad,
      allowedActions: relayCatalog,
      catalogComplete: true,
    });
    assert.equal(res.status, "rejected");
    assert.equal(res.reason, "transform_not_proven_safe");
  }
}

// 5. Rejects Harbor Tours (shared declarations + scoped multi-agent permissions)
{
  const res = generateLocalPatch({
    update: harborUpdate,
    allowedActions: harborCatalog,
    catalogComplete: true,
  });
  assert.equal(res.status, "rejected");
  assert.equal(res.reason, "shared_declaration");
}

// 6. Rejects feasibility mismatch, alias, non-trivial declaration, unreferenced decl, repeated ref, incomplete catalog, scope mismatch
{
  assert.equal(
    generateLocalPatch({
      update: relayUpdate,
      allowedActions: relayCatalog,
      catalogComplete: true,
      feasibility: { status: "unsupported", safeTransforms: [] },
    }).reason,
    "feasibility_not_proven",
  );

  assert.equal(
    generateLocalPatch({
      update: relayUpdate,
      allowedActions: relayCatalog,
      catalogComplete: false,
    }).reason,
    "incomplete_catalog",
  );

  assert.equal(
    generateLocalPatch({
      update: relayUpdate,
      allowedActions: ["compare_releases"],
      catalogComplete: true,
    }).reason,
    "permission_scope_mismatch",
  );

  const withAlias = structuredClone(relayUpdate);
  withAlias.tools[0].tools[0] = "alias_compare";
  withAlias.tools[1].name = "alias_compare";
  assert.equal(
    generateLocalPatch({
      update: withAlias,
      allowedActions: relayCatalog,
      catalogComplete: true,
    }).reason,
    "alias_declaration",
  );

  const withExtraField = structuredClone(relayUpdate);
  withExtraField.tools[1].allow = { to_upstream: { sly_data: ["x"] } };
  assert.equal(
    generateLocalPatch({
      update: withExtraField,
      allowedActions: relayCatalog,
      catalogComplete: true,
    }).reason,
    "non_trivial_toolbox_declaration",
  );

  const withUnref = structuredClone(relayUpdate);
  withUnref.tools.push({ name: "website_extra", toolbox: "website_extra" });
  assert.equal(
    generateLocalPatch({
      update: withUnref,
      allowedActions: [...relayCatalog, "extra"],
      catalogComplete: true,
    }).reason,
    "unreferenced_declaration",
  );

  const withRepeated = structuredClone(relayUpdate);
  withRepeated.tools[0].tools.push("website_compare_releases");
  assert.equal(
    generateLocalPatch({
      update: withRepeated,
      allowedActions: relayCatalog,
      catalogComplete: true,
    }).reason,
    "repeated_reference",
  );
}

// 7. Precondition failure blocks applying forward or inverse patch to stale/edited files
{
  const res = generateLocalPatch({
    update: relayUpdate,
    allowedActions: relayCatalog,
    catalogComplete: true,
  });
  const stale = structuredClone(relayUpdate);
  stale.tools[0].name = "renamed_agent";
  assert.throws(() => applyPatch(stale, res.patch), /Precondition test failed/);

  const driftedCandidate = structuredClone(res.candidate);
  driftedCandidate.tools.push({ name: "unexpected", instructions: "x", tools: [] });
  assert.throws(() => restoreFromPatch(driftedCandidate, res.inverse), /Precondition test failed/);
}

// 8. Input validation & JSON pointer safety
{
  assert.equal(validateNetworkConfig(null).valid, false);
  assert.equal(validateNetworkConfig({ tools: [] }).valid, false);
  assert.equal(validateNetworkConfig({ tools: [{ name: "a" }, { name: "a" }] }).valid, false);
  assert.equal(escapePointer("a/b~c"), "a~1b~0c");
  assert.deepEqual(parsePointer("/a~1b~0c/0"), ["a/b~c", "0"]);
  assert.throws(() => parsePointer("/__proto__/polluted"), /Forbidden/);
  assert.throws(() => parsePointer("/bad~2escape"), /Invalid JSON Pointer escape/);
  assert.equal(
    generateLocalPatch({
      update: { tools: [] },
      allowedActions: relayCatalog,
      catalogComplete: true,
    }).reason,
    "invalid_input",
  );
}

// 9. Browser-local guarantee: patch.mjs has no Node imports or network/provider calls
{
  const src = readFileSync(resolve("autofix/patch.mjs"), "utf8");
  assert.ok(!src.includes("node:"));
  assert.ok(!/\bfetch\s*\(/.test(src));
  assert.ok(!/\bXMLHttpRequest\b/.test(src));
}

console.log(
  "AutoFix #19 local RFC 6902 patch tests passed: immutability, preconditions, exact round-trip, determinism, idempotency, preserved fields, rejections, pointer safety, and zero network/Node I/O.",
);
