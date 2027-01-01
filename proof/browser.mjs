import { execFileSync as run, spawnSync } from "node:child_process";
import {
  readFileSync as read,
  writeFileSync as write,
  mkdirSync,
  cpSync,
  existsSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve("browser-" + Date.now());
mkdirSync(root);
console.log(root);
const git = (...args) => run("git", ["-C", "upstream", ...args]);
function extract(ver, folder, ...paths) {
  const dst = resolve(root, folder);
  mkdirSync(dst, { recursive: true });
  const tar = resolve(root, "src.tar");
  git("archive", "-o", tar, ver, ...paths);
  run("tar", ["-xf", tar, "-C", dst]);
  return dst;
}
const head = "7d00d2b",
  gh = "examples/guesthouse_agentified",
  tour = "examples/harbor_tours_agentified",
  json = tour + "/marrow_point_harbor_tours.network.json";
const lab = extract(
  head,
  "lab",
  "skills/agentify-website",
  "tests/linking",
  tour,
);
const chrome =
  process.env.CHROME ||
  [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find(existsSync);
if (!chrome) throw Error("Set CHROME to your Chrome executable");
const script = resolve(lab, "tests/linking/chrome/run_linking_check.mjs");
let src = read(script, "utf8");
const start = src.indexOf(
  "      await this.caseAllowed(context, direction.spec",
);
const end = src.indexOf("      const write = LinkingCheck.WRITES", start);
if (start < 0 || end < start) throw Error("runner changed");
write(
  script,
  src.slice(0, start) +
    "      await this.casePartnerRead(context); return;\n" +
    src.slice(end),
);
const caller = resolve(extract("2e60b89", "old", gh), gh);
const fixed = resolve(root, "fixed");
cpSync(caller, fixed, {
  recursive: true,
  filter: (p) => !p.endsWith("runtime"),
});
cpSync(
  resolve(lab, "skills/agentify-website/runtime"),
  resolve(fixed, "runtime"),
  { recursive: true },
);
const before = resolve(root, "before");
cpSync(resolve(lab, tour), before, { recursive: true });
write(
  resolve(before, "marrow_point_harbor_tours.network.json"),
  git("show", "892bcb8^:" + json),
);
for (const [id, g, t] of [
  ["broken", caller, resolve(lab, tour)],
  ["fixed", fixed, resolve(lab, tour)],
  ["baseline", caller, before],
  ["control", fixed, before],
]) {
  const out = resolve(root, id);
  const r = spawnSync(
    process.execPath,
    [
      script,
      "--chrome",
      chrome,
      "--guesthouse",
      g,
      "--tours",
      t,
      "--direction",
      "gh-to-tours",
      "--out",
      out,
    ],
    { encoding: "utf8", cwd: lab },
  );
  write(out + ".log", r.stdout + r.stderr);
  if (r.error || r.signal) throw Error("Browser process failure " + id);
  if (!existsSync(resolve(out, "cases/C9-gh-to-tours.json")))
    throw Error("Browser setup failed for " + id + "; inspect local log");
  console.log(id, r.status, (r.stdout + r.stderr).slice(-530));
}
run(process.execPath, ["router-proof.mjs", root], { stdio: "inherit" });
run(process.execPath, ["compare.mjs", root], { stdio: "inherit" });
