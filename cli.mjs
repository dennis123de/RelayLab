import { chromium } from "playwright-core";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { validate } from "./sdk/validate.mjs";
import { assess, changes, summary, bundle } from "./site/evidence.js";
import { stock } from "./sdk/stock.mjs";
const [cmd, file = "examples/harbor.json", option] = process.argv.slice(2);
const read = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
const start = performance.now();
let browser, timer;
async function main() {
  if (!["run", "compare", "replay"].includes(cmd))
    throw Error("Use run, compare or replay");
  const input = read(file);
  const replay = cmd === "replay";
  if (replay && input.version !== 1) throw Error("Unsupported report version");
  const s = validate(
    replay ? (input.scenario ?? read("examples/harbor.json")) : input,
  );
  let projection = replay && input.inputs;
  if (projection) {
    if (
      !Array.isArray(projection) ||
      projection.length !== 2 ||
      JSON.stringify(projection).length > 150000
    )
      throw Error("Invalid projection");
    for (const f of projection) {
      const valid = (n) =>
        typeof n === "string" && /^website_action_\d{1,4}$/.test(n);
      if (
        !valid(f.action) ||
        !f.refs.every(valid) ||
        !f.defs.every((d) => valid(d.name) && valid(d.toolbox))
      )
        throw Error("Invalid alias");
    }
  }
  if (projection)
    projection = projection.map(({ action, refs, defs }) => ({
      action,
      refs,
      defs: defs.map(({ name, toolbox }) => ({ name, toolbox })),
    }));
  const cfg = JSON.parse(
    readFileSync("dist/site/config.js", "utf8").replace(/^export default /, ""),
  );
  if (
    !cfg.origins.every(
      (o, i) =>
        o === (i ? "http://localhost:" : "http://127.0.0.1:") + (4400 + i),
    )
  )
    throw Error("Rebuild locally without ORIGINS");
  const callers = s.callers.map((prefix) =>
    cfg.ids.find((id) => id.startsWith(prefix)),
  );
  if (replay && JSON.stringify(input.callers) !== JSON.stringify(callers))
    throw Error("Runtime pins differ");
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
  timer = setTimeout(
    () => browser.close().catch(() => {}),
    Number(process.env.RELAYLAB_TIMEOUT_MS || 120000),
  );
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const requests = [];
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url()),
      i = cfg.origins.indexOf(url.origin);
    if (i < 0 || route.request().method() !== "GET") return route.abort();
    const root = resolve(
      "dist",
      ["site", "caller0", "caller1", "caller2", "publisher"][i],
    );
    const path = resolve(
      root,
      url.pathname === "/" ? "index.html" : url.pathname.slice(1),
    );
    if (!path.startsWith(root + sep) || !existsSync(path)) return route.abort();
    if (url.pathname.endsWith(".json"))
      requests.push({
        at: Date.now(),
        origin: i,
        resource: url.pathname.split("/").at(-1),
      });
    return route.fulfill({
      path,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const p = await ctx.newPage();
  await p.goto(cfg.origins[0]);
  const columns =
    cmd === "run" ? ["update"] : ["previous", "update", "rollback"];
  const runs = [];
  for (const col of columns) {
    const release = s.releases[col],
      row = [];
    for (const caller of callers) {
      const index = cfg.ids.indexOf(caller),
        at = Date.now(),
        first = requests.length;
      let e = { consent: s.consent, step: "Consent" };
      if (s.consent) {
        if (s.site === "inventory") {
          const tab = await ctx.newPage();
          try {
            await tab.goto(cfg.origins[index + 1]);
            e = await tab.evaluate(stock, release);
          } finally {
            await tab.close();
          }
        } else {
          e = await p.evaluate(
            async (args) => (await import("/probe.js")).probe(...args),
            [
              index,
              release === "rebuilt",
              projection ? projection[col === "update" ? 1 : 0] : undefined,
            ],
          );
          delete e.id;
          if (release === "missing-field" && e.fields)
            delete e.fields[s.expect.field];
        }
      }
      const result =
        projection && s.consent
          ? { verdict: e.verdict }
          : assess(s, {
              ...e,
              duplicate: e.error?.startsWith("Duplicate website tool:"),
            });
      delete e.error;
      row.push({
        ...e,
        ...result,
        at,
        elapsedMs: Date.now() - at,
        requests: requests.slice(first),
      });
    }
    runs.push(row);
  }
  const report = {
    version: 1,
    scenario: s,
    mode: projection
      ? "Projected registration"
      : s.site === "inventory" ||
          Object.values(s.releases).includes("missing-field")
        ? "Seeded fixture"
        : "Harbor Tours read",
    callers,
    columns,
    runs,
    inputs: projection || undefined,
    environment: {
      chrome: browser.version(),
      node: process.version,
      platform: process.platform,
    },
    elapsedMs: Math.round(performance.now() - start),
  };
  if (columns.length === 3) {
    report.changes = changes(runs, callers);
    report.markdown = summary(report);
  }
  if (replay) {
    const verdicts = (rows) => rows.map((row) => row.map((e) => e.verdict));
    report.matches =
      JSON.stringify(verdicts(input.runs)) === JSON.stringify(verdicts(runs));
  }
  const unknown = runs
    .flat()
    .some((r) => !["Pass", "Breaks"].includes(r.verdict));
  const failed = runs[cmd === "run" ? 0 : 1].some(
    (r) => r.verdict === "Breaks",
  );
  const exitCode = unknown || report.matches === false ? 2 : failed ? 1 : 0;
  const text = JSON.stringify({ ...report, exitCode }, null, 2);
  if (option === "--save") writeFileSync("relaylab-report.json", text);
  console.log(text);
  process.exitCode = exitCode;
}
try {
  await main();
} catch (err) {
  console.error(err.message.slice(0, 170));
  console.log(
    JSON.stringify({
      exitCode: 2,
      status: "Inconclusive",
      stage: browser ? "Browser" : "Setup",
    }),
  );
  process.exitCode = 2;
} finally {
  clearTimeout(timer);
  await browser?.close();
}
