import cfg from "./config.js";
import { probe } from "./probe.js";
const $ = (id) => document.getElementById(id),
  labels = ["Previous", "Update", "Rollback"];
const short = (i) => cfg.ids[i].slice(0, 7);
const cells = cfg.ids.map((id, i) => {
  $("route" + i).querySelector("text").textContent = short(i);
  const row = $("matrix").insertRow();
  row.insertCell().textContent = short(i);
  return labels.map(() => row.insertCell());
});
let pending,
  current = null,
  report;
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
    r.error ||
      (current
        ? "Expected tool registered. No action executed."
        : r.receipt + " · " + r.tours + " tours · " + r.facts + " page facts"),
  );
  if (r.error?.startsWith("Duplicate website tool"))
    add(
      "p",
      "Explicit and automatic registration collided. Check the rollback column before restoring the previous file.",
    );
}
async function run(input) {
  current = input;
  report = null;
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
    inspect(selected, 1, runs[1][selected]);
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
    };
    $("export").disabled = false;
    return report;
  } finally {
    document.body.classList.remove("busy");
    for (const id of ["go", "import", "reset"]) $(id).disabled = false;
    $("go").textContent = "↻  Replay comparison";
  }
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
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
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
$("before").onchange = async () => {
  try {
    $("agent").value =
      (await read("before")).find((t) => Array.isArray(t.tools))?.name || "";
  } catch {
    $("agent").value = "";
  }
};
$("after").onchange = async () => {
  try {
    $("action").value =
      (await read("after")).find((t) => t.toolbox?.startsWith("website_"))
        ?.toolbox || "";
  } catch {
    $("action").value = "";
  }
};
$("upload").onsubmit = async (e) => {
  e.preventDefault();
  try {
    const action = $("action").value.trim(),
      agent = $("agent").value.trim();
    const files = await Promise.all(
      ["before", "after"].map(async (id) => {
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
          action,
          defs,
          refs: refs.filter((ref) => defs.some((t) => t.name === ref)),
        };
      }),
    );
    dialog.close();
    await compare({ agent, action, files });
  } catch (err) {
    $("error").textContent =
      err instanceof SyntaxError
        ? "Invalid JSON. Check both files."
        : err.message;
  }
};
