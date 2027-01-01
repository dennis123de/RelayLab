// AutoFix #19: Browser-local minimal reversible RFC 6902 JSON patch generator.
// Implements ONLY transformations proven safe by the #18 feasibility investigation.
// Zero Node-only imports and zero network/agent/provider I/O; all configs stay local.

import { SAFE_TRANSFORMS, inspectNetwork, isWebsiteToolboxSpec } from "./feasibility.mjs";

const ALLOWED_TRANSFORM = "strip_redundant_website_toolboxes";
const MAX_TOOLS = 500;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_TOOLBOX_KEYS = new Set(["name", "toolbox"]);

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertJsonValue(value, path = "$", seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Non-finite number at ${path}`);
    return;
  }
  if (typeof value !== "object") {
    throw new Error(`Unsupported value type "${typeof value}" at ${path}`);
  }
  if (seen.has(value)) throw new Error(`Circular reference at ${path}`);
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertJsonValue(item, `${path}[${i}]`, seen));
  } else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new Error(`Forbidden key "${key}" at ${path}`);
      }
      assertJsonValue(value[key], `${path}.${key}`, seen);
    }
  } else {
    throw new Error(`Non-plain object at ${path}`);
  }
  seen.delete(value);
}

function clone(value) {
  assertJsonValue(value);
  return JSON.parse(JSON.stringify(value));
}

export function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    if (keysA[i] !== keysB[i]) return false;
    if (!deepEqual(a[keysA[i]], b[keysB[i]])) return false;
  }
  return true;
}

export function stableStringify(value, space = 2) {
  function canonicalize(node) {
    if (Array.isArray(node)) return node.map(canonicalize);
    if (isPlainObject(node)) {
      const out = {};
      for (const key of Object.keys(node).sort()) {
        out[key] = canonicalize(node[key]);
      }
      return out;
    }
    return node;
  }
  assertJsonValue(value);
  return JSON.stringify(canonicalize(value), null, space);
}

export async function digestJson(value) {
  const bytes = new TextEncoder().encode(stableStringify(value, 0));
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function escapePointer(segment) {
  return String(segment).replaceAll("~", "~0").replaceAll("/", "~1");
}

function unescapePointer(segment) {
  if (/~(?![01])/.test(segment)) {
    throw new Error(`Invalid JSON Pointer escape in "${segment}"`);
  }
  return segment.replaceAll("~1", "/").replaceAll("~0", "~");
}

export function parsePointer(pointer) {
  if (typeof pointer !== "string") throw new Error("JSON Pointer must be a string");
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) {
    throw new Error(`JSON Pointer must start with "/": "${pointer}"`);
  }
  const segments = pointer.slice(1).split("/").map(unescapePointer);
  for (const seg of segments) {
    if (FORBIDDEN_KEYS.has(seg)) {
      throw new Error(`Forbidden JSON Pointer segment "${seg}"`);
    }
  }
  return segments;
}

function parseArrayIndex(segment, length, allowEnd = false) {
  if (segment === "-") {
    if (allowEnd) return length;
    throw new Error('Array index "-" is not valid here');
  }
  if (!/^(?:0|[1-9][0-9]*)$/.test(segment)) {
    throw new Error(`Invalid array index "${segment}"`);
  }
  const index = Number(segment);
  const max = allowEnd ? length : length - 1;
  if (index < 0 || index > max) {
    throw new Error(`Array index ${index} out of bounds (length ${length})`);
  }
  return index;
}

function getParent(root, segments) {
  let curr = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (Array.isArray(curr)) {
      const idx = parseArrayIndex(seg, curr.length, false);
      curr = curr[idx];
    } else if (isPlainObject(curr)) {
      if (!Object.hasOwn(curr, seg)) {
        throw new Error(`Missing path segment "${seg}"`);
      }
      curr = curr[seg];
    } else {
      throw new Error(`Cannot traverse non-container at segment "${seg}"`);
    }
  }
  return { parent: curr, key: segments[segments.length - 1] };
}

export function getAtPointer(doc, pointer) {
  const segments = parsePointer(pointer);
  if (!segments.length) return doc;
  const { parent, key } = getParent(doc, segments);
  if (Array.isArray(parent)) {
    return parent[parseArrayIndex(key, parent.length, false)];
  }
  if (isPlainObject(parent) && Object.hasOwn(parent, key)) {
    return parent[key];
  }
  throw new Error(`Pointer target not found: "${pointer}"`);
}

export function applyPatch(doc, ops) {
  if (!Array.isArray(ops)) throw new Error("RFC 6902 patch must be an array of operations");
  let next = clone(doc);

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!isPlainObject(op) || typeof op.op !== "string" || typeof op.path !== "string") {
      throw new Error(`Invalid patch operation at index ${i}`);
    }
    const segments = parsePointer(op.path);

    if (op.op === "test") {
      if (!Object.hasOwn(op, "value")) {
        throw new Error(`Missing "value" for test op at index ${i}`);
      }
      const actual = getAtPointer(next, op.path);
      if (!deepEqual(actual, op.value)) {
        const err = new Error(`Precondition test failed at "${op.path}" (op ${i})`);
        err.code = "PRECONDITION_FAILED";
        throw err;
      }
      continue;
    }

    if (op.op === "remove") {
      if (!segments.length) throw new Error("Cannot remove root document");
      const { parent, key } = getParent(next, segments);
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(key, parent.length, false);
        parent.splice(idx, 1);
      } else if (isPlainObject(parent)) {
        if (!Object.hasOwn(parent, key)) {
          throw new Error(`Cannot remove missing key "${op.path}"`);
        }
        delete parent[key];
      } else {
        throw new Error(`Cannot remove from non-container at "${op.path}"`);
      }
      continue;
    }

    if (op.op === "add") {
      if (!Object.hasOwn(op, "value")) {
        throw new Error(`Missing "value" for add op at index ${i}`);
      }
      const value = clone(op.value);
      if (!segments.length) {
        next = value;
        continue;
      }
      const { parent, key } = getParent(next, segments);
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(key, parent.length, true);
        parent.splice(idx, 0, value);
      } else if (isPlainObject(parent)) {
        parent[key] = value;
      } else {
        throw new Error(`Cannot add to non-container at "${op.path}"`);
      }
      continue;
    }

    if (op.op === "replace") {
      if (!Object.hasOwn(op, "value")) {
        throw new Error(`Missing "value" for replace op at index ${i}`);
      }
      const value = clone(op.value);
      if (!segments.length) {
        next = value;
        continue;
      }
      const { parent, key } = getParent(next, segments);
      if (Array.isArray(parent)) {
        const idx = parseArrayIndex(key, parent.length, false);
        parent[idx] = value;
      } else if (isPlainObject(parent)) {
        if (!Object.hasOwn(parent, key)) {
          throw new Error(`Cannot replace missing key "${op.path}"`);
        }
        parent[key] = value;
      } else {
        throw new Error(`Cannot replace inside non-container at "${op.path}"`);
      }
      continue;
    }

    throw new Error(`Unsupported RFC 6902 operation "${op.op}" at index ${i}`);
  }

  return next;
}

export function validateNetworkConfig(config) {
  const errors = [];
  try {
    assertJsonValue(config);
  } catch (err) {
    return { valid: false, errors: [err.message] };
  }
  if (!isPlainObject(config)) {
    return { valid: false, errors: ["Network configuration must be a JSON object"] };
  }
  if (!Array.isArray(config.tools)) {
    return { valid: false, errors: ["Network configuration must have a tools array"] };
  }
  if (config.tools.length === 0 || config.tools.length > MAX_TOOLS) {
    return {
      valid: false,
      errors: [`Expected 1–${MAX_TOOLS} entries in tools (got ${config.tools.length})`],
    };
  }
  const names = new Set();
  for (let i = 0; i < config.tools.length; i++) {
    const entry = config.tools[i];
    if (!isPlainObject(entry)) {
      errors.push(`tools[${i}] must be a plain object`);
      continue;
    }
    if (typeof entry.name !== "string" || !entry.name.trim()) {
      errors.push(`tools[${i}].name must be a non-empty string`);
      continue;
    }
    if (names.has(entry.name)) {
      errors.push(`Duplicate tool name "${entry.name}" at tools[${i}]`);
    }
    names.add(entry.name);
    if (Object.hasOwn(entry, "tools") && !Array.isArray(entry.tools)) {
      errors.push(`tools[${i}].tools must be an array when present`);
    } else if (Array.isArray(entry.tools)) {
      for (let j = 0; j < entry.tools.length; j++) {
        const ref = entry.tools[j];
        if (typeof ref !== "string" && !isPlainObject(ref)) {
          errors.push(`tools[${i}].tools[${j}] must be a string or MCP object`);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

function comparePreservedFields(original, candidate) {
  const errors = [];
  const origKeys = Object.keys(original).filter((k) => k !== "tools").sort();
  const candKeys = Object.keys(candidate).filter((k) => k !== "tools").sort();
  if (!deepEqual(origKeys, candKeys)) {
    errors.push("Top-level configuration keys changed");
  } else {
    for (const key of origKeys) {
      if (!deepEqual(original[key], candidate[key])) {
        errors.push(`Unrelated top-level field "${key}" changed`);
      }
    }
  }

  const origWebsiteNames = new Set(
    original.tools.filter(isWebsiteToolboxSpec).map((t) => t.name),
  );
  const origNonWebsite = original.tools.filter((t) => !isWebsiteToolboxSpec(t));
  const candAll = candidate.tools;

  if (origNonWebsite.length !== candAll.length) {
    errors.push("Non-website tool count changed");
    return { ok: false, errors };
  }

  for (let i = 0; i < origNonWebsite.length; i++) {
    const a = origNonWebsite[i];
    const b = candAll[i];
    if (a.name !== b.name) {
      errors.push(`Tool entry order or name changed at index ${i}`);
      continue;
    }
    const keysA = Object.keys(a).filter((k) => k !== "tools").sort();
    const keysB = Object.keys(b).filter((k) => k !== "tools").sort();
    if (!deepEqual(keysA, keysB)) {
      errors.push(`Fields changed on "${a.name}"`);
      continue;
    }
    for (const key of keysA) {
      if (!deepEqual(a[key], b[key])) {
        errors.push(`Preserved field "${key}" changed on "${a.name}"`);
      }
    }
    if (Array.isArray(a.tools)) {
      const expectedRefs = a.tools.filter(
        (ref) => !(typeof ref === "string" && origWebsiteNames.has(ref)),
      );
      if (!deepEqual(expectedRefs, b.tools)) {
        errors.push(`Non-website tool references changed on "${a.name}"`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function reject(reason, message, details = undefined) {
  return {
    status: "rejected",
    reason,
    message,
    ...(details ? { details } : {}),
  };
}

export function restoreFromPatch(candidate, inverse) {
  return applyPatch(candidate, inverse);
}

export function generateLocalPatch({
  update,
  transform = ALLOWED_TRANSFORM,
  allowedActions,
  catalogComplete = false,
  feasibility,
} = {}) {
  // 1. Enforce feasibility-proven transform allowlist
  if (!Object.hasOwn(SAFE_TRANSFORMS, transform) || SAFE_TRANSFORMS[transform]?.provenSafe !== true) {
    return reject(
      "transform_not_proven_safe",
      `Transform "${transform}" is not proven safe by the #18 feasibility investigation.`,
    );
  }

  if (
    feasibility !== undefined &&
    (feasibility?.status !== "repairable" ||
      !Array.isArray(feasibility?.safeTransforms) ||
      !feasibility.safeTransforms.includes(transform))
  ) {
    return reject(
      "feasibility_not_proven",
      "Provided feasibility report does not prove this transform safe.",
      { feasibilityStatus: feasibility?.status, safeTransforms: feasibility?.safeTransforms },
    );
  }

  // 2. Validate input network JSON
  const inputValidation = validateNetworkConfig(update);
  if (!inputValidation.valid) {
    return reject("invalid_input", "Invalid network configuration.", {
      errors: inputValidation.errors,
    });
  }

  const original = clone(update);
  const info = inspectNetwork(original);

  // 3. Idempotency: if no website_* toolbox declarations exist, make no repeated edit
  if (!info.hasWebsiteToolboxes) {
    return reject(
      "no_changes_needed",
      "No website_* toolbox declarations remain; no patch is needed.",
    );
  }

  // 4. Reject ambiguous or unsafe toolbox structures
  if (info.duplicateDeclNames.length > 0 || info.duplicateToolboxTargets.length > 0) {
    return reject("ambiguous_ownership", "Duplicate declaration names or toolbox targets found.", {
      duplicateDeclNames: info.duplicateDeclNames,
      duplicateToolboxTargets: info.duplicateToolboxTargets,
    });
  }

  if (info.aliases.length > 0) {
    return reject(
      "alias_declaration",
      "Website toolbox declarations using aliases (name !== toolbox) cannot be safely stripped.",
      { aliases: info.aliases.map((a) => ({ name: a.name, toolbox: a.toolbox })) },
    );
  }

  const nonTrivialDecls = original.tools.filter((spec) => {
    if (!isWebsiteToolboxSpec(spec)) return false;
    return Object.keys(spec).some((k) => !ALLOWED_TOOLBOX_KEYS.has(k));
  });
  if (nonTrivialDecls.length > 0) {
    return reject(
      "non_trivial_toolbox_declaration",
      "Website toolbox declarations contain extra fields (e.g. allow, args, instructions, or policy).",
      { declarations: nonTrivialDecls.map((d) => d.name) },
    );
  }

  if (info.sharedDeclarations.length > 0) {
    return reject(
      "shared_declaration",
      "Website toolbox declarations are shared across multiple agents; removing them could widen agent permissions.",
      {
        shared: info.sharedDeclarations.map((d) => ({
          name: d.name,
          referencedBy: d.referencedBy,
        })),
      },
    );
  }

  if (info.unreferencedWebsiteDecls.length > 0) {
    return reject(
      "unreferenced_declaration",
      "Unreferenced website_* toolbox declarations exist; removing them changes network-wide auto-registration.",
      { declarations: info.unreferencedWebsiteDecls.map((d) => d.name) },
    );
  }

  const repeatedRefs = info.agents.filter((a) =>
    a.repeatedRefs.some((ref) => info.websiteDecls.some((d) => d.name === ref)),
  );
  if (repeatedRefs.length > 0) {
    return reject(
      "repeated_reference",
      "An agent lists a colliding website_* tool reference more than once.",
      {
        agents: repeatedRefs.map((a) => ({ agent: a.name, repeatedRefs: a.repeatedRefs })),
      },
    );
  }

  // 5. Require complete action catalog and prove zero permission/scope change on EVERY agent
  if (
    !catalogComplete ||
    !Array.isArray(allowedActions) ||
    allowedActions.length === 0 ||
    allowedActions.some((a) => typeof a !== "string" || !a.trim())
  ) {
    return reject(
      "incomplete_catalog",
      "A complete allowed action catalog is required before stripping website_* toolbox declarations.",
    );
  }

  const expectedWebsiteSet = new Set(
    allowedActions.map((a) => (a.startsWith("website_") ? a : `website_${a}`)),
  );
  const scopeMismatches = [];
  for (const agent of info.agents) {
    const actualSet = new Set(agent.websiteRefs);
    const missingFromAgent = [...expectedWebsiteSet].filter((n) => !actualSet.has(n)).sort();
    const extraOnAgent = [...actualSet].filter((n) => !expectedWebsiteSet.has(n)).sort();
    if (missingFromAgent.length > 0 || extraOnAgent.length > 0) {
      scopeMismatches.push({
        agent: agent.name,
        missingFromAgent,
        extraOnAgent,
      });
    }
  }
  if (scopeMismatches.length > 0) {
    return reject(
      "permission_scope_mismatch",
      "Stripping website_* toolbox declarations would expose new actions or drop tools on at least one agent.",
      { scopeMismatches },
    );
  }

  // 6. Build deterministic RFC 6902 forward patch with precondition tests
  const websiteNames = new Set(info.websiteDecls.map((d) => d.name));
  const declRemovals = info.websiteDecls
    .map((d) => ({ index: d.index, name: d.name, value: clone(original.tools[d.index]) }))
    .sort((a, b) => a.index - b.index);

  const refRemovals = [];
  for (const agent of info.agents) {
    const rawTools = original.tools[agent.index].tools;
    rawTools.forEach((ref, refIndex) => {
      if (typeof ref === "string" && websiteNames.has(ref)) {
        refRemovals.push({
          agentIndex: agent.index,
          agentName: agent.name,
          refIndex,
          ref,
        });
      }
    });
  }
  refRemovals.sort(
    (a, b) => a.agentIndex - b.agentIndex || a.refIndex - b.refIndex,
  );

  const patch = [];
  const changedPaths = [];

  // Forward tests (ascending order against original unmodified document)
  const touchedAgents = [...new Set(refRemovals.map((r) => r.agentIndex))].sort((a, b) => a - b);
  for (const agentIndex of touchedAgents) {
    patch.push({
      op: "test",
      path: `/tools/${agentIndex}/name`,
      value: original.tools[agentIndex].name,
    });
  }
  for (const r of refRemovals) {
    const path = `/tools/${r.agentIndex}/tools/${r.refIndex}`;
    patch.push({ op: "test", path, value: r.ref });
    changedPaths.push({
      path,
      op: "remove",
      value: r.ref,
      reason: `Remove explicit website tool reference "${r.ref}" from "${r.agentName}" so automatic registration provides it without colliding on older runtimes.`,
    });
  }
  for (const d of declRemovals) {
    const path = `/tools/${d.index}`;
    patch.push({ op: "test", path, value: d.value });
    changedPaths.push({
      path,
      op: "remove",
      value: d.name,
      reason: `Remove redundant website toolbox declaration "${d.name}" so newer runtimes fall back to automatic registration with the identical tool set.`,
    });
  }

  // Forward removals: agent refs first (descending refIndex), then declarations (descending index)
  for (const r of [...refRemovals].sort(
    (a, b) => b.agentIndex - a.agentIndex || b.refIndex - a.refIndex,
  )) {
    patch.push({
      op: "remove",
      path: `/tools/${r.agentIndex}/tools/${r.refIndex}`,
    });
  }
  for (const d of [...declRemovals].sort((a, b) => b.index - a.index)) {
    patch.push({
      op: "remove",
      path: `/tools/${d.index}`,
    });
  }

  // 7. Apply forward patch to produce candidate (original remains untouched)
  const candidate = applyPatch(original, patch);

  // 8. Validate candidate output and preserved fields (consent, permissions, unrelated changes)
  const outputValidation = validateNetworkConfig(candidate);
  if (!outputValidation.valid) {
    return reject("invalid_output", "Generated candidate failed validation.", {
      errors: outputValidation.errors,
    });
  }
  const preserved = comparePreservedFields(original, candidate);
  if (!preserved.ok) {
    return reject("preserved_field_violation", "Generated candidate modified preserved fields.", {
      errors: preserved.errors,
    });
  }

  // 9. Build exact RFC 6902 inverse patch with post-patch precondition test
  const inverse = [
    { op: "test", path: "/tools", value: clone(candidate.tools) },
  ];
  // Restore declarations first in ascending original index order so every agent returns to its exact original index
  for (const d of declRemovals) {
    inverse.push({
      op: "add",
      path: `/tools/${d.index}`,
      value: clone(d.value),
    });
  }
  // Restore agent refs in ascending original refIndex order
  for (const r of refRemovals) {
    inverse.push({
      op: "add",
      path: `/tools/${r.agentIndex}/tools/${r.refIndex}`,
      value: r.ref,
    });
  }

  // 10. Prove exact round-trip restoration and idempotency (no repeated edits)
  const restored = applyPatch(candidate, inverse);
  if (!deepEqual(restored, original)) {
    return reject("round_trip_failed", "Inverse patch did not restore the exact original file.");
  }
  // Also verify strict array/key ordering via JSON serialization
  if (JSON.stringify(restored) !== JSON.stringify(original)) {
    return reject("round_trip_order_failed", "Inverse patch did not restore exact ordering.");
  }
  const secondPass = generateLocalPatch({
    update: candidate,
    transform,
    allowedActions,
    catalogComplete,
  });
  if (secondPass.status !== "rejected" || secondPass.reason !== "no_changes_needed") {
    return reject("idempotency_failed", "Generated candidate was not idempotent on second pass.");
  }

  return {
    status: "generated",
    transform,
    localOnly: true,
    restoreMethod: "inverse_rfc6902",
    candidate,
    patch,
    inverse,
    changedPaths,
    summary: {
      removedDeclarations: declRemovals.length,
      removedReferences: refRemovals.length,
      preservedNonWebsiteTools: candidate.tools.length,
      forwardOps: patch.length,
      inverseOps: inverse.length,
      roundTripVerified: true,
      idempotent: true,
    },
  };
}
