import { aliases, bundle, changes } from "./evidence.js";
import cfg from "./config.js";
import { probe } from "./probe.js";
import {
  buildRepairViewModel,
  isEligibleForRepairReview,
  renderRepairPanel,
} from "./repair.js";
import {
  buildPrivateDownloads,
  buildSanitizedReplayReport,
} from "./autofix/export.mjs";
const $ = (id) => document.getElementById(id),
  labels = ["Previous", "Update", "Rollback"];
const short = (i) => cfg.ids[i].slice(0, 7);
const cells = cfg.ids.map((id, i) => {
  $("route" + i).querySelector("text").textContent = short(i);
  const row = $("matrix").insertRow();
  row.insertCell().textContent = short(i);
  return labels.map(() => row.insertCell());
});
let lastRun = 0;
let pending,
  current = null,
  report,
  localConfigs = null,
  maskRepairSecrets = true,
  lastRepairArgs = null;
function inspect(i, j, r) {
  for (const b of document.querySelectorAll("td button"))
    b.setAttribute("aria-pressed", String(cells[i][j].contains(b)));
  const box = $("details");
  box.replaceChildren();
  function add(tag, msg, parent = box) {
    const el = document.createElement(tag);
    el.textContent = msg;
    parent.append(el);
    return el;
  }
  add("b", short(i) + " / " + labels[j]);
  add(
    "p",
    current
      ? "Expected the selected tool to register."
      : "Expected a successful read with tours and page facts.",
  );
  if (report) showTimeline(i, j);
  const list = add("ol", "");
  const steps = current
    ? ["Tool registration"]
    : ["Network", "Bridge", "Tool registration", "Read tours"];
  const end = steps.indexOf(r.step);
  if (end < 0) add("li", "Frame unavailable", list);
  else
    steps.slice(0, end + 1).forEach((s, k) => {
      const state = k === end ? r.verdict : "Pass";
      add("li", (state === "Pass" ? "✓ " : "× ") + s, list).className = state;
    });
  add(
    "p",
    (current && r.error?.startsWith("Duplicate website tool:")
      ? "Duplicate website tool: " + current.action
      : r.error) ||
      (current
        ? "Expected tool registered. No action executed."
        : r.receipt + " · " + r.tours + " tours · " + r.facts + " page facts"),
  );
  if (r.error?.startsWith("Duplicate website tool"))
    add(
      "p",
      "Explicit and automatic registration collided. Check the rollback column before restoring the previous file.",
    );
  if (report && isEligibleForRepairReview(report)) {
    const btn = add("button", "Review repair");
    btn.id = "review-repair";
    btn.type = "button";
    btn.onclick = () => openRepairReview();
  }
}
function downloadText(filename, content, mime) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: mime }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
async function openRepairReview() {
  const panel = $("repair");
  maskRepairSecrets = true;
  renderRepairPanel(
    panel,
    buildRepairViewModel({ report, loading: true, isDemo: !current }),
    { onClose: closeRepairReview },
  );
  let previousConfig = localConfigs?.before || null;
  let updateConfig = localConfigs?.after || null;
  let allowedActions = null;
  let catalogComplete = false;
  if (!current) {
    try {
      const [prevRes, updRes] = await Promise.all([
        fetch("previous.json", { cache: "no-store" }),
        fetch("update.json", { cache: "no-store" }),
      ]);
      if (prevRes.ok && updRes.ok) {
        previousConfig = await prevRes.json();
        updateConfig = await updRes.json();
        allowedActions = ["get_tours_state"];
        catalogComplete = true;
      }
    } catch {}
  }
  lastRepairArgs = { previousConfig, updateConfig, allowedActions, catalogComplete };
  const renderCurrent = () => {
    const vm = buildRepairViewModel({
      report,
      ...lastRepairArgs,
      maskSecrets: maskRepairSecrets,
      isDemo: !current,
    });
    const exportSanitized = (kind) => {
      const sanitized = buildSanitizedReplayReport({
        report,
        patchResult: vm.patchResult,
        retestResult: vm.retestResult,
        projectionInputs: current?.files || null,
        isDemo: !current,
      });
      if (kind === "json") {
        downloadText("relaylab-replay-report.json", sanitized.jsonText, "application/json");
      } else {
        downloadText("relaylab-replay-report.md", sanitized.markdown, "text/markdown");
      }
    };
    const downloadPrivate = async (key) => {
      const bundle = await buildPrivateDownloads({
        patchResult: vm.patchResult,
        retestResult: vm.retestResult,
      });
      if (bundle.status === "ready") {
        const file = bundle[key];
        downloadText(file.filename, file.content, file.mime);
      }
    };
    const heading = renderRepairPanel(panel, vm, {
      onToggleMask: () => {
        maskRepairSecrets = !maskRepairSecrets;
        renderCurrent();
      },
      onClose: closeRepairReview,
      onDownloadCandidate: () => downloadPrivate("candidate"),
      onDownloadPatch: () => downloadPrivate("patch"),
      onDownloadInverse: () => downloadPrivate("inverse"),
      onExportSanitizedJson: () => exportSanitized("json"),
      onExportSanitizedMarkdown: () => exportSanitized("md"),
    });
    return heading;
  };
  renderCurrent().focus();
}
function closeRepairReview() {
  $("repair").hidden = true;
  $("review-repair")?.focus();
}
$("repair").addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    closeRepairReview();
  }
});
async function run(input) {
  current = input;
  report = null;
  localConfigs = input?.raw || null;
  lastRepairArgs = null;
  $("timeline").hidden = true;
  $("repair").hidden = true;
  $("title").textContent = input
    ? "Registration · " + input.action
    : "Harbor Tours";
  $("reset").hidden = !input;
  for (const id of ["go", "import", "reset", "export"]) $(id).disabled = true;
  $("details").textContent = "Waiting for caller results…";
  $("note").textContent = input
    ? "Simulated bridge · Registration only"
    : "Checking the Harbor Tours bridge…";
  cells.flat().forEach((c) => (c.textContent = "—"));
  document.body.classList.add("busy");
  const wait = 1200 - (Date.now() - lastRun);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRun = Date.now();
  const runs = [];
  try {
    for (let j = 0; j < 3; j++) {
      $("status").textContent =
        "Checking " + labels[j].toLowerCase() + " network…";
      const row = await Promise.all(
        cfg.ids.map((id, i) =>
          probe(i, j === 1, input?.files[j === 1 ? 1 : 0]),
        ),
      );
      runs.push(row);
      row.forEach((r, i) => {
        if (j === 1)
          $("route" + i).style.color =
            r.verdict === "Pass"
              ? "#68efd2"
              : r.verdict === "Breaks"
                ? "#ff839b"
                : "#ffc87a";
        const btn = document.createElement("button");
        btn.textContent = r.verdict === "Inconclusive" ? "Unknown" : r.verdict;
        btn.className = r.verdict;
        btn.setAttribute(
          "aria-label",
          short(i) + " " + labels[j] + " " + r.verdict,
        );
        btn.onkeydown = (e) => {
          const delta = {
            ArrowDown: [1, 0],
            ArrowUp: [-1, 0],
            ArrowRight: [0, 1],
            ArrowLeft: [0, -1],
          }[e.key];
          if (delta) {
            e.preventDefault();
            const target =
              cells[(i + delta[0] + 3) % 3][(j + delta[1] + 3) % 3]
                .firstElementChild;
            target?.focus();
            target?.click();
          }
        };
        btn.onclick = () => inspect(i, j, r);
        cells[i][j].replaceChildren(btn);
      });
    }
    const regressions = cfg.ids.filter(
      (id, i) =>
        runs[1][i].verdict === "Breaks" && runs[0][i].verdict === "Pass",
    );
    const failed = runs[1].findIndex((r) => r.verdict !== "Pass");
    const decision = regressions.length
      ? "Hold release · Regression on " +
        regressions.map((id) => id.slice(0, 7)).join(", ")
      : runs.flat().every((r) => r.verdict === "Pass")
        ? "All measured checks passed"
        : "Review required · Check individual results";
    $("status").textContent = decision;
    $("note").textContent =
      "Rollback · " +
      runs[2].filter((r) => r.verdict === "Pass").length +
      " of 3 " +
      (input ? "registrations" : "reads") +
      " passed. Select a result to inspect.";
    const selected = regressions.length
      ? cfg.ids.indexOf(regressions[0])
      : Math.max(0, failed);

    report = {
      time: new Date().toISOString(),
      mode: input
        ? "Projected registration only, simulated bridge"
        : "Harbor Tours read",
      agent: input?.agent,
      action: input?.action,
      inputs: input?.files,
      callers: cfg.ids,
      columns: labels,
      runs,
      decision,
      regressions,
      changes: changes(runs, cfg.ids),
    };
    inspect(selected, 1, runs[1][selected]);
    $("export").disabled = false;
    return report;
  } finally {
    document.body.classList.remove("busy");
    for (const id of ["go", "import", "reset"]) $(id).disabled = false;
    $("go").textContent = "↻  Replay comparison";
  }
}
export function latestDemo() {
  return report && !current ? bundle(report) : { status: "no_completed_demo" };
}
export function compare(input = current) {
  if (pending && input !== current)
    return Promise.reject(Error("Another comparison is in progress"));
  return (pending ??= run(input).finally(() => (pending = null)));
}
$("go").onclick = () => compare();
$("reset").onclick = () => compare(null);
cells.flat().forEach((c) => (c.textContent = "—"));
$("export").onclick = () => {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(bundle(report), null, 2)], {
      type: "application/json",
    }),
  );
  link.download = "relaylab-report.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};
const dialog = document.querySelector("dialog");
$("import").onclick = () => {
  $("error").textContent = "";
  dialog.showModal();
};
$("cancel").onclick = () => dialog.close();
async function read(id) {
  const file = $(id).files[0];
  if (!file || file.size > 1048576) throw Error("Choose a file under 1 MB.");
  const data = JSON.parse(await file.text());
  if (
    !Array.isArray(data?.tools) ||
    !data.tools.length ||
    data.tools.length > 500 ||
    data.tools.some((t) => typeof t?.name !== "string") ||
    new Set(data.tools.map((t) => t.name)).size !== data.tools.length
  )
    throw Error("Expected a network with 1–500 uniquely named tools.");
  return data.tools;
}
function suggest(id, target, find) {
  const field = $(target);
  let revision = 0;
  field.addEventListener("input", () => revision++);
  $(id).onchange = async () => {
    const rev = ++revision;
    field.value = "";
    $("error").textContent = "";
    try {
      const tools = await read(id);
      if (rev === revision) field.value = find(tools) || "";
    } catch (err) {
      if (rev === revision)
        $("error").textContent =
          err instanceof SyntaxError
            ? "Invalid JSON. Check both files."
            : err.message;
    }
  };
}
suggest(
  "before",
  "agent",
  (tools) => tools.find((t) => Array.isArray(t.tools))?.name,
);
suggest(
  "after",
  "action",
  (tools) =>
    tools.find(
      (t) => typeof t.toolbox === "string" && t.toolbox.startsWith("website_"),
    )?.toolbox,
);
$("upload").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const action = $("action").value.trim(),
      agent = $("agent").value.trim();
    const files = await Promise.all(
      ["before", "after"].map(async (id) => {
        const rawText = await $(id).files[0].text();
        const rawJson = JSON.parse(rawText);
        const tools = await read(id);
        const refs = tools.find((t) => t.name === agent)?.tools;
        if (
          !Array.isArray(refs) ||
          refs.length > 500 ||
          refs.some((r) => typeof r !== "string")
        )
          throw Error(
            "Choose an agent with a list of tool names in both files.",
          );
        const defs = tools
          .filter(
            (t) =>
              typeof t.toolbox === "string" && t.toolbox.startsWith("website_"),
          )
          .map(({ name, toolbox }) => ({ name, toolbox }));
        if (
          [action, ...defs.flatMap((t) => [t.name, t.toolbox])].some(
            (n) => !/^[-.a-zA-Z0-9_]{1,128}$/.test(n),
          )
        )
          throw Error("Unsupported tool name. Use simple identifier strings.");
        return {
          rawJson,
          projected: {
            action,
            defs,
            refs: refs.filter((ref) => defs.some((t) => t.name === ref)),
          },
        };
      }),
    );
    dialog.close();
    await compare({
      agent,
      action,
      files: aliases(files.map((f) => f.projected)),
      raw: { before: files[0].rawJson, after: files[1].rawJson },
    });
  } catch (err) {
    $("error").textContent =
      err instanceof SyntaxError
        ? "Invalid JSON. Check both files."
        : err.message;
  }
};
function showTimeline(i, j) {
  const box = $("timeline");
  box.hidden = false;
  box.replaceChildren();
  const h = document.createElement("h3");
  h.textContent =
    short(i) +
    " · " +
    report.changes[i].update +
    " / " +
    report.changes[i].rollback;
  box.append(h);
  const wrap = document.createElement("div");
  wrap.className = "rail";
  const rows = report.runs.map((row) => row[i]);
  const steps = current
    ? ["Tool registration"]
    : ["Network", "Bridge", "Tool registration", "Read tours"];
  const table = document.createElement("table");
  function row(labels, head = false) {
    const tr = table.insertRow();
    labels.forEach((label, k) => {
      const cell = document.createElement(head || !k ? "th" : "td");
      cell.textContent = label;
      if (k === j + 1) cell.className = "focus";
      tr.append(cell);
    });
  }
  row(["Elapsed", ...labels], true);
  for (const step of steps) {
    row([
      step,
      ...rows.map((r) => {
        const t = r.events?.find((x) => x.step === step);
        return t
          ? (r.step === step ? r.verdict : "Pass") + " · " + t.ms + " ms"
          : "—";
      }),
    ]);
  }
  row(["Outcome", ...rows.map((r) => r.verdict + " · " + r.elapsedMs + " ms")]);
  wrap.append(table);
  box.append(wrap);
  const p = document.createElement("p");
  const change = report.changes[i].firstDifference;
  p.textContent =
    (change === "Unknown"
      ? "Incomplete evidence."
      : change
        ? "First difference at " + change + "."
        : "No verdict change.") +
    " Times start at frame creation. Each row shows when a step finished.";
  box.append(p);
  const replay = document.createElement("button");
  replay.id = "recheck";
  replay.textContent = "Replay all and inspect this result";
  replay.onclick = async () => {
    const next = await compare();
    inspect(i, j, next.runs[j][i]);
    cells[i][j].firstChild.focus();
  };
  box.append(replay);
}
