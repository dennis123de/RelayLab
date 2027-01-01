// AutoFix #21: Repair review view model, secret masking, and safe DOM renderer.
// Escapes all uploaded text via textContent; never uses innerHTML or auto-deploys.

import { inspectNetwork, isWebsiteToolboxSpec } from "./autofix/feasibility.mjs";
import { generateLocalPatch } from "./autofix/patch.mjs";
import {
  PRIVATE_DOWNLOAD_WARNING,
  canDownloadPrivateArtifacts,
} from "./autofix/export.mjs";

const SENSITIVE_KEY_RE =
  /(?:secret|token|password|passwd|api[_-]?key|auth(?:orization)?|cookie|session|credential|private[_-]?key|bearer)/i;
const SENSITIVE_VALUE_RE =
  /(?:\bsk-[A-Za-z0-9_-]{8,}\b|\bgh[pousr]_[A-Za-z0-9_]{8,}\b|\bAKIA[0-9A-Z]{12,}\b|Bearer\s+\S+|\/\/[^/\s:@]+:[^/\s@]+@)/i;

export function maskSensitiveValue(value, keyHint = "") {
  if (typeof value === "string") {
    if (SENSITIVE_KEY_RE.test(String(keyHint))) return "•••••• (masked)";
    if (SENSITIVE_VALUE_RE.test(value)) return "•••••• (masked)";
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskSensitiveValue(item, keyHint));
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY_RE.test(k)
        ? "•••••• (masked)"
        : maskSensitiveValue(v, k);
    }
    return out;
  }
  return value;
}

export function formatValueForDisplay(value, { keyHint = "", mask = true } = {}) {
  const safeVal = mask ? maskSensitiveValue(value, keyHint) : value;
  return typeof safeVal === "string" ? safeVal : JSON.stringify(safeVal);
}

export function isEligibleForRepairReview(report) {
  if (!report || !Array.isArray(report.runs) || report.runs.length < 2) return false;
  if (!Array.isArray(report.callers) || !report.callers.length) return false;
  const prev = report.runs[0];
  const upd = report.runs[1];
  return report.callers.some((_, i) => {
    const p = prev?.[i];
    const u = upd?.[i];
    if (!p || !u) return false;
    const isDup =
      u.verdict === "Breaks" &&
      (u.reason === "Duplicate website tool" ||
        (typeof u.error === "string" && u.error.startsWith("Duplicate website tool:")));
    return p.verdict === "Pass" && isDup;
  });
}

function summarizeFeatureLoss(previousConfig, updateConfig) {
  if (!previousConfig || !updateConfig) {
    return "Restoring the previous configuration reverts all changes introduced in this update.";
  }
  const prevInfo = inspectNetwork(previousConfig);
  const updInfo = inspectNetwork(updateConfig);
  const prevAgents = new Set(prevInfo.agents.map((a) => a.name));
  const droppedAgents = updInfo.agents
    .map((a) => a.name)
    .filter((name) => !prevAgents.has(name));
  const droppedToolboxes = updInfo.websiteDecls
    .filter((d) => !prevInfo.websiteDecls.some((p) => p.name === d.name))
    .map((d) => d.name);
  const parts = [];
  if (droppedAgents.length) {
    parts.push(`removes sub-agent(s): ${droppedAgents.join(", ")}`);
  }
  if (droppedToolboxes.length) {
    parts.push(`removes ${droppedToolboxes.length} explicit website toolbox declaration(s)`);
  }
  if (!parts.length) {
    return "Restoring the previous configuration reverts all changes introduced in this update.";
  }
  return `Rollback ${parts.join(" and ")}.`;
}

export function buildRepairViewModel({
  report,
  previousConfig = null,
  updateConfig = null,
  allowedActions = null,
  catalogComplete = false,
  retestResult = null,
  loading = false,
  maskSecrets = true,
  isDemo = false,
}) {
  const callers = Array.isArray(report?.callers) ? report.callers : [];
  const prevRow = report?.runs?.[0] || [];
  const updRow = report?.runs?.[1] || [];
  const rbRow = report?.runs?.[2] || [];

  const affectedCallers = callers.filter(
    (_, i) =>
      prevRow[i]?.verdict === "Pass" &&
      updRow[i]?.verdict === "Breaks" &&
      (updRow[i]?.reason === "Duplicate website tool" ||
        (typeof updRow[i]?.error === "string" &&
          updRow[i].error.startsWith("Duplicate website tool:"))),
  );
  const passingOnUpdate = callers.filter((_, i) => updRow[i]?.verdict === "Pass");
  const rollbackPassedCount = rbRow.filter((r) => r?.verdict === "Pass").length;
  const rollbackVerified = rbRow.length === callers.length && rollbackPassedCount === callers.length;

  const limits = isDemo
    ? "Controlled synthetic read (get_tours_state: 4 tours, 10 page facts). Does not verify writes, partner calls, or general production traffic. No automatic deployment."
    : "Registration only (simulated bridge). Execution, live permissions, and response shapes were not verified. No automatic deployment.";

  const rollback = {
    label: "Tested rollback (restore previous file)",
    available: Boolean(report?.runs?.[2]),
    status: rollbackVerified ? "Pass" : rbRow.some((r) => r?.verdict === "Inconclusive") ? "Inconclusive" : "Breaks",
    summary: `${rollbackPassedCount} of ${callers.length} callers passed on rollback.`,
    featureLoss: summarizeFeatureLoss(previousConfig, updateConfig),
  };

  const callerUpgrade = {
    label: "Require a newer caller (not a publisher fix)",
    isPublisherFix: false,
    unsupportedCallers: affectedCallers.map((id) => id.slice(0, 7)),
    supportedCallers: passingOnUpdate.map((id) => id.slice(0, 7)),
    summary:
      affectedCallers.length && passingOnUpdate.length
        ? `Unsupported caller(s): ${affectedCallers.map((c) => c.slice(0, 7)).join(", ")}. Works on ${passingOnUpdate.map((c) => c.slice(0, 7)).join(", ")}, but upgrading callers is not a publisher-side fix.`
        : "Upgrading callers shifts compatibility requirements to downstream runtimes and is not a publisher-side fix.",
  };

  const base = {
    eligible: isEligibleForRepairReview(report),
    cause:
      "Explicit website_* toolbox declaration collided with automatic website tool registration on an older caller runtime.",
    affectedCallers: affectedCallers.map((id) => id.slice(0, 7)),
    limits,
    maskSecrets,
    isDemo,
    noAutoDeploy: true,
    alternatives: { rollback, callerUpgrade },
    diff: [],
    candidateMatrix: [],
    patchResult: null,
    retestResult,
  };

  if (loading) {
    return {
      ...base,
      state: "loading",
      headline: "Analyzing repair options locally…",
      explanation: "Checking feasibility, generating candidate diff, and verifying safety rules in this browser.",
    };
  }

  // Fail closed on missing or inconclusive baseline/update evidence
  const hasUnknown = [...prevRow, ...updRow].some(
    (r) => !r || (r.verdict !== "Pass" && r.verdict !== "Breaks"),
  );
  if (hasUnknown) {
    return {
      ...base,
      state: "inconclusive",
      headline: "Repair review inconclusive",
      explanation:
        "One or more caller probes timed out or returned incomplete evidence. Candidate repair is blocked until all callers report clear results.",
    };
  }

  if (!updateConfig) {
    return {
      ...base,
      state: "unsupported",
      headline: "Repair review unavailable for this run",
      explanation:
        "The full updated network JSON is required locally to inspect declarations and generate a minimal patch. Rollback and caller requirements are shown separately below.",
    };
  }

  // Run #19 local patch generator directly (no network calls)
  const inferredActions =
    Array.isArray(allowedActions) && allowedActions.length
      ? allowedActions
      : updateConfig.tools
          ?.filter(isWebsiteToolboxSpec)
          .map((t) => t.toolbox.slice(8)) || [];

  const patchResult = generateLocalPatch({
    update: updateConfig,
    allowedActions: inferredActions,
    catalogComplete: Boolean(catalogComplete),
  });

  if (patchResult.status !== "generated") {
    const isUnsupported = [
      "shared_declaration",
      "alias_declaration",
      "unreferenced_declaration",
      "non_trivial_toolbox_declaration",
    ].includes(patchResult.reason);
    return {
      ...base,
      state: isUnsupported ? "unsupported" : "rejected",
      headline: isUnsupported
        ? "No safe minimal publisher patch exists"
        : "Candidate patch rejected",
      explanation: patchResult.message,
      reasonCode: patchResult.reason,
      patchResult,
    };
  }

  // Format exact before/after diff with masking applied by default
  const diff = patchResult.changedPaths.map((item) => ({
    path: item.path,
    op: item.op,
    before: formatValueForDisplay(item.value, { keyHint: item.path, mask: maskSecrets }),
    after: "(removed)",
    reason: item.reason,
  }));

  const candidateMatrix = callers.map((caller, i) => ({
    caller: caller.slice(0, 7),
    previous: prevRow[i]?.verdict || "Inconclusive",
    update: updRow[i]?.verdict || "Inconclusive",
    candidate: retestResult?.perRuntime?.[caller]?.candidate?.verdict || "Not retested",
    rollback: rbRow[i]?.verdict || "Inconclusive",
  }));

  if (retestResult) {
    if (retestResult.status === "verified" && retestResult.safe === true) {
      return {
        ...base,
        state: "verified",
        headline: retestResult.registrationOnly
          ? "Candidate verified (registration only)"
          : "Candidate patch verified",
        explanation:
          "The generated candidate repaired every failing caller without regressing previously working callers, exposing new tools, or losing capabilities.",
        diff,
        candidateMatrix,
        patchResult,
      };
    }
    if (retestResult.status === "blocked") {
      return {
        ...base,
        state: "rejected",
        headline: "Candidate blocked by retest checks",
        explanation: (retestResult.blockingReasons || [])
          .map((r) => r.message)
          .join(" "),
        diff,
        candidateMatrix,
        patchResult,
      };
    }
    return {
      ...base,
      state: "inconclusive",
      headline:
        retestResult.status === "unverified"
          ? "Candidate unverified — permissions not checked"
          : "Candidate retest inconclusive",
      explanation: (retestResult.blockingReasons || [])
        .map((r) => r.message)
        .join(" "),
      diff,
      candidateMatrix,
      patchResult,
    };
  }

  // Candidate generated locally, not yet retested in fresh frames
  return {
    ...base,
    state: "inconclusive",
    headline: "Candidate ready for retest (not yet verified)",
    explanation:
      "A minimal reversible RFC 6902 patch was generated locally. Run the fresh-frame candidate retest before trusting it.",
    diff,
    candidateMatrix,
    patchResult,
  };
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (cls) node.className = cls;
  return node;
}

export function renderRepairPanel(
  container,
  vm,
  {
    onToggleMask,
    onClose,
    onDownloadCandidate,
    onDownloadPatch,
    onDownloadInverse,
    onExportSanitizedJson,
    onExportSanitizedMarkdown,
    isStale = false,
  } = {},
) {
  container.hidden = false;
  container.setAttribute("role", "region");
  container.setAttribute("aria-label", "Repair review");
  container.replaceChildren();

  const header = el("div", undefined, "repair-head");
  const titleWrap = el("div");
  const badge = el("span", vm.state.toUpperCase(), `repair-badge state-${vm.state}`);
  const h = el("h3", vm.headline);
  h.tabIndex = -1;
  titleWrap.append(badge, h);

  const actions = el("div", undefined, "bar");
  if (onToggleMask && vm.diff.length) {
    const maskBtn = el(
      "button",
      vm.maskSecrets ? "Reveal values" : "Mask sensitive values",
    );
    maskBtn.type = "button";
    maskBtn.onclick = onToggleMask;
    actions.append(maskBtn);
  }
  if (onClose) {
    const closeBtn = el("button", "Close");
    closeBtn.type = "button";
    closeBtn.onclick = onClose;
    actions.append(closeBtn);
  }
  header.append(titleWrap, actions);
  container.append(header);

  const desc = el("p", vm.explanation, "repair-desc");
  desc.setAttribute("aria-live", "polite");
  container.append(desc);

  // Cause, affected callers & test limits
  const meta = el("dl", undefined, "repair-meta");
  meta.append(el("dt", "Cause"), el("dd", vm.cause));
  if (vm.affectedCallers.length) {
    meta.append(el("dt", "Affected caller(s)"), el("dd", vm.affectedCallers.join(", ")));
  }
  meta.append(el("dt", "Test limits"), el("dd", vm.limits));
  container.append(meta);

  // Exact before/after diff
  if (vm.diff.length) {
    container.append(el("h4", "Minimal RFC 6902 diff"));
    const wrap = el("div", undefined, "rail");
    const table = el("table", undefined, "diff-table");
    const thead = table.createTHead().insertRow();
    for (const label of ["Path", "Before", "After", "Reason"]) {
      thead.append(el("th", label));
    }
    const tbody = table.createTBody();
    for (const row of vm.diff) {
      const tr = tbody.insertRow();
      tr.append(
        el("td", row.path, "mono"),
        el("td", row.before, "diff-before mono"),
        el("td", row.after, "diff-after mono"),
        el("td", row.reason),
      );
    }
    wrap.append(table);
    container.append(wrap);
  }

  // Side-by-side candidate matrix
  if (vm.candidateMatrix.length) {
    container.append(el("h4", "Side-by-side comparison"));
    const wrap = el("div", undefined, "rail");
    const table = el("table");
    const thead = table.createTHead().insertRow();
    for (const label of ["Runtime", "Previous", "Update", "Candidate", "Rollback"]) {
      thead.append(el("th", label));
    }
    const tbody = table.createTBody();
    for (const row of vm.candidateMatrix) {
      const tr = tbody.insertRow();
      tr.append(
        el("td", row.caller),
        el("td", row.previous, row.previous),
        el("td", row.update, row.update),
        el("td", row.candidate, row.candidate),
        el("td", row.rollback, row.rollback),
      );
    }
    wrap.append(table);
    container.append(wrap);
  }

  // Clearly distinguish candidate, rollback, and caller upgrade
  container.append(el("h4", "Alternatives"));
  const cards = el("div", undefined, "repair-cards");

  const candCard = el("article", undefined, "repair-card");
  candCard.append(
    el("strong", "Publisher candidate patch"),
    el(
      "p",
      vm.state === "verified"
        ? "Minimal reversible local JSON patch verified against all pinned callers."
        : vm.state === "unsupported" || vm.state === "rejected"
          ? "Unavailable / rejected — do not apply an unverified partial edit."
          : "Requires complete retest verification before applying.",
    ),
  );
  cards.append(candCard);

  const rb = vm.alternatives.rollback;
  const rbCard = el("article", undefined, "repair-card");
  rbCard.append(
    el("strong", rb.label),
    el("p", `${rb.status} · ${rb.summary}`),
    el("p", rb.featureLoss, "repair-note"),
  );
  cards.append(rbCard);

  const up = vm.alternatives.callerUpgrade;
  const upCard = el("article", undefined, "repair-card");
  upCard.append(
    el("strong", up.label),
    el("p", up.summary),
    el("p", "Not a publisher-side fix.", "repair-note"),
  );
  cards.append(upCard);

  container.append(cards);

  // Separate private local downloads from shareable sanitized evidence
  const downloadGate = canDownloadPrivateArtifacts({
    patchResult: vm.patchResult,
    retestResult: vm.retestResult,
    isStale,
  });
  container.append(el("h4", "Exports"));
  const exportGrid = el("div", undefined, "repair-cards export-cards");

  const privCard = el("article", undefined, "repair-card");
  privCard.append(
    el("strong", "Private local downloads"),
    el("p", PRIVATE_DOWNLOAD_WARNING, "repair-note"),
  );
  const privBar = el("div", undefined, "bar export-bar");
  const candBtn = el("button", "Download tested JSON");
  candBtn.type = "button";
  candBtn.disabled = !downloadGate.allowed || !onDownloadCandidate;
  if (onDownloadCandidate) candBtn.onclick = onDownloadCandidate;
  const patchBtn = el("button", "Download RFC 6902 patch");
  patchBtn.type = "button";
  patchBtn.disabled = !downloadGate.allowed || !onDownloadPatch;
  if (onDownloadPatch) patchBtn.onclick = onDownloadPatch;
  const invBtn = el("button", "Download restore patch");
  invBtn.type = "button";
  invBtn.disabled = !downloadGate.allowed || !onDownloadInverse;
  if (onDownloadInverse) invBtn.onclick = onDownloadInverse;
  privBar.append(candBtn, patchBtn, invBtn);
  privCard.append(privBar);
  if (!downloadGate.allowed) {
    privCard.append(
      el(
        "p",
        `Downloads disabled (${downloadGate.reason.replaceAll("_", " ")}).`,
        "repair-note",
      ),
    );
  }

  const shareCard = el("article", undefined, "repair-card");
  shareCard.append(
    el("strong", "Shareable sanitized evidence"),
    el(
      "p",
      "Excludes raw diffs, credentials, paths, private messages, and original tool names. Safe for issue reports and clean replays.",
      "repair-note",
    ),
  );
  const shareBar = el("div", undefined, "bar export-bar");
  const jsonBtn = el("button", "Export sanitized JSON");
  jsonBtn.type = "button";
  jsonBtn.disabled = !onExportSanitizedJson;
  if (onExportSanitizedJson) jsonBtn.onclick = onExportSanitizedJson;
  const mdBtn = el("button", "Export sanitized Markdown");
  mdBtn.type = "button";
  mdBtn.disabled = !onExportSanitizedMarkdown;
  if (onExportSanitizedMarkdown) mdBtn.onclick = onExportSanitizedMarkdown;
  shareBar.append(jsonBtn, mdBtn);
  shareCard.append(shareBar);

  exportGrid.append(privCard, shareCard);
  container.append(exportGrid);
  return h;
}
