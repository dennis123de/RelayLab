// AutoFix #18: Collision detection, diagnostic probe edits, and repairability classification.
// Pure analysis module; never mutates input configs, commits files, or alters caller runtimes.

export const PINNED_CALLERS = [
  "2e60b89778581302c86fd14620dbb7afb1832eee",
  "7c2644a643f9ff324f49e7bef6d560f985208f3a",
  "7d00d2bb923befe3646601a513a8fcd0c816bb74",
];

export const SAFE_TRANSFORMS = Object.freeze({
  strip_redundant_website_toolboxes: Object.freeze({
    description:
      "Remove all website_* toolbox declarations and their matching agent tool references, returning the network to automatic website tool registration while preserving non-website release changes.",
    provenSafe: true,
    assumptions: Object.freeze([
      "Baseline passes without duplicate registration errors on every pinned runtime.",
      "Update reproduces a unique 'Duplicate website tool: <name>' error caused by explicit website_* toolbox registration colliding with automatic registration on an older caller.",
      "The complete allowed action catalog (manifest agentTools and bridge/page actions) is known for the target execution mode (isTop).",
      "No website_* toolbox declaration is an alias (name !== toolbox), has args.url, or shares ambiguous ownership.",
      "Every agent in the update network already has the exact same allowed website tool set under explicit registration as it would receive under automatic registration (zero newly exposed actions and zero lost tools).",
      "All three pinned runtimes pass without changing caller code and produce identical tool tables (names and kinds) to the publisher's intended tool contract on the newest runtime.",
    ]),
  }),
  remove_colliding_ref: Object.freeze({
    description:
      "Remove only the colliding website_* tool reference from the affected agent while leaving toolbox declarations in config.tools.",
    provenSafe: false,
    reason:
      "Newer runtimes check namesWebsiteToolbox(network) globally; leaving any website_* toolbox declaration disables auto-registration and drops the tool.",
  }),
  remove_colliding_ref_and_decl: Object.freeze({
    description:
      "Remove the colliding website_* tool reference and its declaration while leaving other website_* toolbox declarations.",
    provenSafe: false,
    reason:
      "If any other website_* toolbox declaration remains, newer runtimes keep auto-registration disabled and the removed tool is lost (and any other agent referencing it gets a dangling reference).",
  }),
  rename_colliding_decl_alias: Object.freeze({
    description:
      "Rename the colliding toolbox declaration name to avoid matching website_<action> while keeping its toolbox field.",
    provenSafe: false,
    reason:
      "Older runtimes expose a phantom broken toolbox entry alongside the auto-registered website tool, and newer runtimes expose the action under the renamed alias instead of the expected website_<action> name.",
  }),
});

const DUP_PREFIX = "Duplicate website tool: ";

function clone(value) {
  return typeof structuredClone === "function"
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export function isWebsiteToolboxSpec(spec) {
  if (!spec || typeof spec !== "object") return false;
  if (typeof spec.toolbox !== "string" || spec.args?.url) return false;
  return spec.toolbox.startsWith("website_");
}

function actionNameFromToolbox(toolbox) {
  return typeof toolbox === "string" && toolbox.startsWith("website_")
    ? toolbox.slice("website_".length)
    : null;
}

function isAgentSpec(spec) {
  return Boolean(
    spec &&
      typeof spec === "object" &&
      typeof spec.name === "string" &&
      !spec.toolbox &&
      !spec.class &&
      Array.isArray(spec.tools),
  );
}

export function inspectNetwork(config) {
  const tools = Array.isArray(config?.tools) ? config.tools : [];
  const agents = [];
  const websiteDecls = [];
  const declByName = new Map();
  const declsByToolbox = new Map();
  const nonWebsiteDecls = [];

  tools.forEach((spec, index) => {
    if (!spec || typeof spec !== "object") return;
    if (isWebsiteToolboxSpec(spec)) {
      const entry = {
        index,
        name: spec.name,
        toolbox: spec.toolbox,
        action: actionNameFromToolbox(spec.toolbox),
        isAlias: spec.name !== spec.toolbox,
        referencedBy: [],
      };
      websiteDecls.push(entry);
      if (typeof spec.name === "string") {
        if (!declByName.has(spec.name)) declByName.set(spec.name, []);
        declByName.get(spec.name).push(entry);
      }
      if (!declsByToolbox.has(spec.toolbox)) declsByToolbox.set(spec.toolbox, []);
      declsByToolbox.get(spec.toolbox).push(entry);
    } else if (isAgentSpec(spec)) {
      agents.push({
        index,
        name: spec.name,
        tools: [...spec.tools],
      });
    } else if (typeof spec.name === "string") {
      nonWebsiteDecls.push({ index, name: spec.name, kind: spec.class ? "coded" : spec.toolbox ? "toolbox" : "other" });
    }
  });

  const duplicateDeclNames = [...declByName.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([name]) => name);

  const duplicateToolboxTargets = [...declsByToolbox.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([toolbox, list]) => ({ toolbox, names: list.map((d) => d.name) }));

  const refsByDeclName = new Map();
  for (const agent of agents) {
    const seen = new Set();
    const repeatedRefs = [];
    for (const ref of agent.tools) {
      if (typeof ref !== "string") continue;
      if (seen.has(ref)) repeatedRefs.push(ref);
      seen.add(ref);
      const decls = declByName.get(ref);
      if (decls) {
        for (const decl of decls) {
          if (!decl.referencedBy.includes(agent.name)) decl.referencedBy.push(agent.name);
        }
        if (!refsByDeclName.has(ref)) refsByDeclName.set(ref, []);
        if (!refsByDeclName.get(ref).includes(agent.name)) refsByDeclName.get(ref).push(agent.name);
      }
    }
    agent.repeatedRefs = repeatedRefs;
    agent.websiteRefs = agent.tools.filter((ref) => typeof ref === "string" && declByName.has(ref));
  }

  const aliases = websiteDecls.filter((d) => d.isAlias);
  const sharedDeclarations = websiteDecls.filter((d) => d.referencedBy.length > 1);
  const unreferencedWebsiteDecls = websiteDecls.filter((d) => d.referencedBy.length === 0);

  return {
    hasToolsArray: Array.isArray(config?.tools),
    hasWebsiteToolboxes: websiteDecls.length > 0,
    agents,
    websiteDecls,
    nonWebsiteDecls,
    aliases,
    sharedDeclarations,
    unreferencedWebsiteDecls,
    duplicateDeclNames,
    duplicateToolboxTargets,
    refsByDeclName,
  };
}

function normalizeTable(toolByName, toolSchemas) {
  const entries = {};
  for (const [name, entry] of toolByName.entries()) {
    entries[name] = {
      kind: entry?.kind || "unknown",
      ref:
        typeof entry?.ref === "string"
          ? entry.ref
          : entry?.ref && typeof entry.ref === "object"
            ? entry.ref.name || "object"
            : null,
    };
  }
  const schemaCounts = {};
  for (const s of toolSchemas || []) {
    const name = s?.function?.name;
    if (!name) continue;
    schemaCounts[name] = (schemaCounts[name] || 0) + 1;
  }
  const duplicateSchemas = Object.entries(schemaCounts)
    .filter(([, count]) => count > 1)
    .map(([name]) => name);
  return {
    entries,
    toolNames: Object.keys(entries).sort(),
    duplicateSchemas,
  };
}

export function diffToolTables(before, after, { expectedWebsiteActions } = {}) {
  const beforeEntries = before?.entries || {};
  const afterEntries = after?.entries || {};
  const beforeNames = new Set(Object.keys(beforeEntries));
  const afterNames = new Set(Object.keys(afterEntries));

  const newlyExposed = [...afterNames].filter((n) => !beforeNames.has(n)).sort();
  const lost = [...beforeNames].filter((n) => !afterNames.has(n)).sort();
  const kindChanged = [];
  for (const name of beforeNames) {
    if (!afterNames.has(name)) continue;
    if (beforeEntries[name].kind !== afterEntries[name].kind) {
      kindChanged.push({
        name,
        before: beforeEntries[name].kind,
        after: afterEntries[name].kind,
      });
    }
  }

  const aliases = [];
  for (const [name, entry] of Object.entries(afterEntries)) {
    if (entry.kind === "website" && entry.ref && name !== `website_${entry.ref}`) {
      aliases.push({ name, action: entry.ref, expectedName: `website_${entry.ref}` });
    } else if (expectedWebsiteActions && entry.kind === "toolbox" && name.startsWith("website_")) {
      aliases.push({ name, action: name.slice(8), kind: "toolbox" });
    }
  }

  const duplicateSchemas = after?.duplicateSchemas || [];
  const exactMatch =
    newlyExposed.length === 0 &&
    lost.length === 0 &&
    kindChanged.length === 0 &&
    aliases.length === 0 &&
    duplicateSchemas.length === 0;

  return {
    newlyExposed,
    lost,
    kindChanged,
    aliases,
    duplicateSchemas,
    exactMatch,
  };
}

function withTimeout(promise, timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`Probe timeout after ${timeoutMs}ms`);
        err.code = "TIMEOUT";
        reject(err);
      }, timeoutMs);
    }),
  ]);
}

function makeStubActions(actionsCatalog, { baseOrigin, networkName }) {
  const list = actionsCatalog.map((item) =>
    typeof item === "string"
      ? {
          name: item,
          ref: item,
          effect: "read",
          availability: "bridge",
          description: `Stub action ${item}`,
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
        }
      : {
          name: item.name,
          ref: item.ref ?? item.name,
          effect: item.effect || "read",
          availability: item.availability || "bridge",
          description: item.description || `Stub action ${item.name}`,
          inputSchema: item.inputSchema || {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
        },
  );
  return {
    catalog: ({ base, network } = {}) => {
      if (base && base !== baseOrigin) return [];
      if (network && network !== networkName) return [];
      return list;
    },
  };
}

export async function runConfigOnRuntimes({
  config,
  runtimes,
  manifest,
  actionsCatalog,
  networkName = "marrow_point_harbor_tours",
  baseOrigin = "https://partner.example",
  isTop = false,
  timeoutMs = 5000,
}) {
  const results = [];
  const agents = (config?.tools || []).filter(isAgentSpec).map((a) => a.name);
  const actions = makeStubActions(actionsCatalog, { baseOrigin, networkName });

  for (const rt of runtimes) {
    const agentResults = {};
    for (const agentName of agents) {
      try {
        const out = await withTimeout(
          (async () => {
            const network = new rt.AgentNetwork(clone(config), networkName);
            const spec = network.getAgentSpec(agentName);
            if (!spec) throw new Error(`Agent missing: ${agentName}`);
            const ctx = {
              network,
              manifest: clone(manifest),
              actions,
              baseOrigin,
              displayOrigin: new URL(baseOrigin).host,
              isTop,
              trace: { note() {} },
            };
            const table = await rt.buildToolTable(ctx, spec, [], null);
            return normalizeTable(table.toolByName, table.toolSchemas);
          })(),
          timeoutMs,
        );
        agentResults[agentName] = { status: "pass", ...out };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (err?.code === "TIMEOUT" || /timeout/i.test(msg)) {
          agentResults[agentName] = { status: "timeout", error: msg };
        } else if (msg.startsWith(DUP_PREFIX)) {
          agentResults[agentName] = {
            status: "duplicate",
            error: msg,
            duplicateTool: msg.slice(DUP_PREFIX.length),
          };
        } else {
          agentResults[agentName] = { status: "error", error: msg };
        }
      }
    }
    const statuses = Object.values(agentResults).map((r) => r.status);
    const overall = statuses.includes("timeout")
      ? "timeout"
      : statuses.includes("error")
        ? "error"
        : statuses.includes("duplicate")
          ? "duplicate"
          : "pass";
    results.push({
      caller: rt.id,
      status: overall,
      agents: agentResults,
    });
  }
  return results;
}

export function diagnoseCollision({
  previous,
  update,
  previousResults,
  updateResults,
  targetAgent,
  targetTool,
}) {
  if (!previous || typeof previous !== "object" || !Array.isArray(previous.tools) || !previous.tools.length) {
    return { status: "unsupported", reason: "missing_baseline" };
  }
  if (!update || typeof update !== "object" || !Array.isArray(update.tools) || !update.tools.length) {
    return { status: "unsupported", reason: "missing_update" };
  }
  if (!Array.isArray(previousResults) || !previousResults.length || !Array.isArray(updateResults) || !updateResults.length) {
    return { status: "unsupported", reason: "missing_evidence" };
  }

  const allRuns = [...previousResults, ...updateResults];
  if (allRuns.some((r) => r.status === "timeout")) {
    return { status: "unsupported", reason: "timeout" };
  }
  if (allRuns.some((r) => r.status === "error")) {
    return { status: "unsupported", reason: "runtime_error" };
  }
  if (previousResults.some((r) => r.status !== "pass")) {
    return { status: "unsupported", reason: "baseline_not_passing" };
  }

  const prevInfo = inspectNetwork(previous);
  const updInfo = inspectNetwork(update);

  const failingEvents = [];
  for (const run of updateResults) {
    for (const [agentName, res] of Object.entries(run.agents || {})) {
      if (res.status === "duplicate") {
        failingEvents.push({
          caller: run.caller,
          agent: agentName,
          tool: res.duplicateTool,
          event: res.error,
        });
      }
    }
  }

  if (!failingEvents.length) {
    return { status: "unsupported", reason: "not_duplicate_collision" };
  }

  if (updInfo.duplicateDeclNames.length > 0 || updInfo.duplicateToolboxTargets.length > 0) {
    return {
      status: "unsupported",
      reason: "ambiguous_ownership",
      details: {
        duplicateDeclNames: updInfo.duplicateDeclNames,
        duplicateToolboxTargets: updInfo.duplicateToolboxTargets,
      },
    };
  }

  const uniqueTools = [...new Set(failingEvents.map((e) => e.tool))];
  const uniqueAgents = [...new Set(failingEvents.map((e) => e.agent))];

  const resolvedTool = targetTool || (uniqueTools.length === 1 ? uniqueTools[0] : null);
  const resolvedAgent = targetAgent || (uniqueAgents.length === 1 ? uniqueAgents[0] : null);

  if (!resolvedTool) {
    return {
      status: "unsupported",
      reason: "ambiguous_ownership",
      details: { collidingTools: uniqueTools, affectedAgents: uniqueAgents },
    };
  }
  if (!resolvedAgent) {
    return {
      status: "unsupported",
      reason: "ambiguous_ownership",
      details: { collidingTool: resolvedTool, affectedAgents: uniqueAgents },
    };
  }

  const matchingEvents = failingEvents.filter(
    (e) => e.agent === resolvedAgent && e.tool === resolvedTool,
  );
  if (!matchingEvents.length) {
    return {
      status: "unsupported",
      reason: "unrelated_duplicate",
      details: { targetAgent: resolvedAgent, targetTool: resolvedTool, failingEvents },
    };
  }

  const unrelatedEvents = failingEvents.filter(
    (e) => !(e.agent === resolvedAgent && e.tool === resolvedTool),
  );
  // Multiple distinct colliding tools can happen naturally in one agent (e.g. Harbor Tours has 6),
  // but collisions on OTHER agents or non-website duplicates indicate unrelated/multi-site scope.
  const otherAgentEvents = unrelatedEvents.filter((e) => e.agent !== resolvedAgent);
  const agentSpec = updInfo.agents.find((a) => a.name === resolvedAgent);
  const decl = updInfo.websiteDecls.find((d) => d.name === resolvedTool);

  if (!agentSpec || !decl || !agentSpec.tools.includes(resolvedTool)) {
    return {
      status: "unsupported",
      reason: "unrelated_duplicate",
      details: {
        targetAgent: resolvedAgent,
        targetTool: resolvedTool,
        hasAgent: Boolean(agentSpec),
        hasWebsiteDecl: Boolean(decl),
        agentListsTool: Boolean(agentSpec?.tools.includes(resolvedTool)),
      },
    };
  }

  if (agentSpec.repeatedRefs.includes(resolvedTool)) {
    return {
      status: "unsupported",
      reason: "unrelated_duplicate",
      details: { reason: "repeated_ref_in_agent_tools", tool: resolvedTool, agent: resolvedAgent },
    };
  }

  if (decl.isAlias) {
    return {
      status: "unsupported",
      reason: "ambiguous_ownership",
      details: { reason: "alias_declaration", declaration: decl },
    };
  }

  return {
    status: "diagnosed",
    affectedAgent: resolvedAgent,
    collidingTool: resolvedTool,
    actionName: decl.action,
    declaration: {
      index: decl.index,
      name: decl.name,
      toolbox: decl.toolbox,
      isAlias: decl.isAlias,
      sharedByAgents: decl.referencedBy,
    },
    failingEvent: matchingEvents[0].event,
    failingCallers: [...new Set(matchingEvents.map((e) => e.caller))],
    otherAgentCollisions: otherAgentEvents,
    registrationComparison: {
      previousUsesExplicitToolboxes: prevInfo.hasWebsiteToolboxes,
      updateUsesExplicitToolboxes: updInfo.hasWebsiteToolboxes,
      previousAgentCount: prevInfo.agents.length,
      updateAgentCount: updInfo.agents.length,
      updateWebsiteDeclarations: updInfo.websiteDecls.map((d) => ({
        name: d.name,
        toolbox: d.toolbox,
        referencedBy: d.referencedBy,
      })),
      aliases: updInfo.aliases,
      sharedDeclarations: updInfo.sharedDeclarations,
      unreferencedWebsiteDecls: updInfo.unreferencedWebsiteDecls,
    },
  };
}

export function generateProbeEdits(config, diagnosis) {
  const toolName = diagnosis.collidingTool;
  const agentName = diagnosis.affectedAgent;
  const edits = [];

  // 1. Remove colliding ref from affected agent only (keep declaration)
  {
    const candidate = clone(config);
    const agent = candidate.tools.find((t) => t.name === agentName);
    agent.tools = agent.tools.filter((ref) => ref !== toolName);
    edits.push({
      id: "remove_colliding_ref",
      description: `Remove "${toolName}" reference from "${agentName}" while keeping toolbox declarations.`,
      candidate,
    });
  }

  // 2. Remove colliding ref and its declaration (keep other website_* declarations)
  {
    const candidate = clone(config);
    const agent = candidate.tools.find((t) => t.name === agentName);
    agent.tools = agent.tools.filter((ref) => ref !== toolName);
    candidate.tools = candidate.tools.filter(
      (t) => !(isWebsiteToolboxSpec(t) && t.name === toolName),
    );
    edits.push({
      id: "remove_colliding_ref_and_decl",
      description: `Remove "${toolName}" reference from "${agentName}" and its declaration (keep other website_* declarations).`,
      candidate,
    });
  }

  // 3. Rename colliding declaration name to an alias (keep toolbox)
  {
    const aliasName = `alias_${diagnosis.actionName || toolName}`;
    const candidate = clone(config);
    const decl = candidate.tools.find(
      (t) => isWebsiteToolboxSpec(t) && t.name === toolName,
    );
    if (decl) decl.name = aliasName;
    const agent = candidate.tools.find((t) => t.name === agentName);
    agent.tools = agent.tools.map((ref) => (ref === toolName ? aliasName : ref));
    edits.push({
      id: "rename_colliding_decl_alias",
      description: `Rename declaration "${toolName}" to "${aliasName}" while keeping toolbox "${diagnosis.declaration.toolbox}".`,
      candidate,
    });
  }

  // 4. Strip ALL website_* toolbox declarations and matching refs (return to auto-registration)
  {
    const candidate = clone(config);
    const websiteNames = new Set(
      candidate.tools.filter(isWebsiteToolboxSpec).map((t) => t.name),
    );
    candidate.tools = candidate.tools
      .filter((t) => !isWebsiteToolboxSpec(t))
      .map((t) =>
        isAgentSpec(t)
          ? { ...t, tools: t.tools.filter((ref) => !websiteNames.has(ref)) }
          : t,
      );
    edits.push({
      id: "strip_redundant_website_toolboxes",
      description:
        "Remove all website_* toolbox declarations and matching agent references to use automatic registration while preserving non-website release changes.",
      candidate,
    });
  }

  return edits;
}

export async function analyzeFeasibility({
  previous,
  update,
  runtimes,
  manifest,
  actionsCatalog,
  catalogComplete = true,
  isTop = false,
  networkName = "marrow_point_harbor_tours",
  baseOrigin = "https://partner.example",
  targetAgent,
  targetTool,
  timeoutMs = 5000,
}) {
  if (!previous || typeof previous !== "object" || !Array.isArray(previous.tools) || !previous.tools.length) {
    return {
      status: "unsupported",
      reason: "missing_baseline",
      rollbackPasses: false,
      safeTransforms: [],
      probeResults: [],
    };
  }
  if (!update || typeof update !== "object" || !Array.isArray(update.tools) || !update.tools.length) {
    return {
      status: "unsupported",
      reason: "missing_update",
      rollbackPasses: false,
      safeTransforms: [],
      probeResults: [],
    };
  }

  const [previousResults, updateResults] = await Promise.all([
    runConfigOnRuntimes({
      config: previous,
      runtimes,
      manifest,
      actionsCatalog,
      networkName,
      baseOrigin,
      isTop,
      timeoutMs,
    }),
    runConfigOnRuntimes({
      config: update,
      runtimes,
      manifest,
      actionsCatalog,
      networkName,
      baseOrigin,
      isTop,
      timeoutMs,
    }),
  ]);

  const rollbackPasses = previousResults.every((r) => r.status === "pass");

  const diagnosis = diagnoseCollision({
    previous,
    update,
    previousResults,
    updateResults,
    targetAgent,
    targetTool,
  });

  if (diagnosis.status !== "diagnosed") {
    return {
      status: "unsupported",
      reason: diagnosis.reason,
      details: diagnosis.details,
      rollbackPasses,
      previousResults,
      updateResults,
      safeTransforms: [],
      probeResults: [],
    };
  }

  // The newest pinned runtime (7d00d2b) defines the publisher's intended per-agent tool contract on `update`.
  const referenceRun = updateResults[updateResults.length - 1];
  const expectedWebsiteActions = actionsCatalog.map((a) => (typeof a === "string" ? a : a.name));
  const edits = generateProbeEdits(update, diagnosis);
  const probeResults = [];
  const updInfo = inspectNetwork(update);

  for (const edit of edits) {
    const runs = await runConfigOnRuntimes({
      config: edit.candidate,
      runtimes,
      manifest,
      actionsCatalog,
      networkName,
      baseOrigin,
      isTop,
      timeoutMs,
    });

    const reasons = new Set();
    const diffsByCaller = {};

    if (edit.id === "strip_redundant_website_toolboxes" && !catalogComplete) {
      reasons.add("incomplete_catalog");
    }
    if (edit.id === "remove_colliding_ref_and_decl" && diagnosis.declaration.sharedByAgents.length > 1) {
      reasons.add("shared_declaration");
    }
    if (updInfo.aliases.length > 0) {
      reasons.add("alias_declaration");
    }

    // Check for dangling references introduced inside agent.tools
    const candDeclNames = new Set(
      edit.candidate.tools.filter((t) => typeof t?.name === "string").map((t) => t.name),
    );
    const danglingRefs = [];
    for (const agent of edit.candidate.tools.filter(isAgentSpec)) {
      for (const ref of agent.tools) {
        if (typeof ref === "string" && ref.startsWith("website_") && !candDeclNames.has(ref)) {
          danglingRefs.push({ agent: agent.name, ref });
        }
      }
    }
    if (danglingRefs.length > 0) {
      reasons.add("dangling_reference");
    }

    for (const run of runs) {
      diffsByCaller[run.caller] = {};
      if (run.status === "timeout") {
        reasons.add("timeout");
        continue;
      }
      if (run.status === "error") {
        reasons.add("runtime_error");
        continue;
      }
      if (run.status === "duplicate") {
        reasons.add("collision_remains");
      }
      for (const [agentName, actual] of Object.entries(run.agents)) {
        const expected = referenceRun.agents?.[agentName];
        if (!expected || expected.status !== "pass") {
          reasons.add("missing_reference_table");
          continue;
        }
        if (actual.status !== "pass") {
          diffsByCaller[run.caller][agentName] = { status: actual.status, error: actual.error };
          continue;
        }
        const diff = diffToolTables(expected, actual, { expectedWebsiteActions });
        diffsByCaller[run.caller][agentName] = diff;
        if (diff.lost.length > 0) reasons.add("lost_tools");
        if (diff.newlyExposed.length > 0) reasons.add("newly_exposed_actions");
        if (diff.kindChanged.length > 0) reasons.add("kind_changed");
        if (diff.aliases.length > 0) reasons.add("alias_or_phantom_tool");
        if (diff.duplicateSchemas.length > 0) reasons.add("duplicate_schema");
      }
    }

    const meta = SAFE_TRANSFORMS[edit.id];
    const safe =
      reasons.size === 0 &&
      runs.every((r) => r.status === "pass") &&
      meta?.provenSafe === true;

    probeResults.push({
      id: edit.id,
      description: edit.description,
      safe,
      blockingReasons: [...reasons].sort(),
      danglingRefs,
      diffsByCaller,
    });
  }

  const safeTransforms = probeResults.filter((p) => p.safe).map((p) => p.id);

  return {
    status: safeTransforms.length > 0 ? "repairable" : "unsupported",
    reason: safeTransforms.length > 0 ? "proven_safe_transform" : "no_safe_minimal_patch",
    rollbackPasses,
    rollbackNote: rollbackPasses
      ? "Rollback passes all pinned runtimes but does not prove a narrow patch exists."
      : "Rollback did not pass all pinned runtimes.",
    diagnosis,
    safeTransforms,
    assumptions: safeTransforms.flatMap((id) => SAFE_TRANSFORMS[id]?.assumptions || []),
    probeResults,
    previousResults,
    updateResults,
  };
}
