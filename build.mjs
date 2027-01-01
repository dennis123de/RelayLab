import { execFileSync as exec } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  cpSync,
  existsSync,
} from "node:fs";
const git = (...args) => exec("git", ["-C", "proof/upstream", ...args]);
const put = (p, s) => writeFileSync("dist/" + p, s);
const read = (p) => readFileSync("dist/" + p, "utf8");
const ids = [
  "2e60b89778581302c86fd14620dbb7afb1832eee",
  "7c2644a643f9ff324f49e7bef6d560f985208f3a",
  "7d00d2bb923befe3646601a513a8fcd0c816bb74",
];
const current = ids[2],
  prior = "ffae6f28aeb936b8ed05708c0b88a411736d1f34";
const origins =
  process.env.ORIGINS?.split(",") ||
  Array.from(
    { length: 5 },
    (_, i) => (i ? "http://localhost:" : "http://127.0.0.1:") + (4400 + i),
  );
if (
  origins
    .slice(1)
    .some((x) => new URL(x).hostname === new URL(origins[0]).hostname) ||
  origins.length !== 5 ||
  new Set(origins).size !== 5 ||
  origins.some(
    (x) =>
      new URL(x).origin !== x ||
      !(
        x.startsWith("https://") ||
        x.startsWith("http://localhost:") ||
        x.startsWith("http://127.0.0.1:")
      ),
  )
)
  throw Error("Need five distinct secure origins");
mkdirSync("dist", { recursive: true });
const rt = "skills/agentify-website/runtime",
  t = "examples/harbor_tours_agentified";
function extract(rev, dest, path) {
  mkdirSync("dist/" + dest, { recursive: true });
  git("archive", "-o", "../../dist/source.tar", rev, path);
  exec("tar", [
    "-xf",
    "dist/source.tar",
    "--strip-components=" + path.split("/").length,
    "-C",
    "dist/" + dest,
  ]);
}
const config = "export default " + JSON.stringify({ origins, ids, prior });
for (const [i, id] of ids.entries()) {
  const dir = "caller" + i;
  extract(id, dir + "/runtime", rt);
  put(dir + "/config.js", config);
  put(
    dir + "/index.html",
    '<!doctype html><meta charset=utf-8><script type=module src="caller.js"></script>',
  );
  put(dir + "/evidence.js", readFileSync("site/evidence.js"));
  put(dir + "/caller.js", readFileSync("caller.js"));
}
extract(current, "publisher", t);
extract(current, "publisher/runtime", rt);
const net = "marrow_point_harbor_tours.network.json";
put("publisher/previous.json", git("show", prior + ":" + t + "/" + net));
const file = "publisher/bridge/bridge-actions.js";
put(
  file,
  read(file)
    .replaceAll("\r", "")
    .replace(
      /static CALLERS = \[[\s\S]*?\];/,
      "static CALLERS = " + JSON.stringify(origins.slice(1, 4)) + ";",
    )
    .replace(/    actions.register\((?!BridgeActions.toursAction).*\n/g, ""),
);
extract(current, "site/runtime", rt);
put("site/config.js", config);
if (existsSync("site")) cpSync("site", "dist/site", { recursive: true });
for (const d of ["site", "publisher", "caller0", "caller1", "caller2"])
  put(
    d + "/_headers",
    "/*\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-store\n",
  );

const fixture = (f) =>
  git("show", current + ":tests/linking/fixtures/partner_site/" + f).toString();
const json = (p, o) => put("site/" + p, JSON.stringify(o, null, 2));
const manifest = JSON.parse(fixture("agent-manifest.json"));
const name = "relaylab",
  front = "release_guide",
  description =
    "Check whether three browser runtimes can read Harbor Tours before and after a publisher update.";
const sample_queries = [
  "Compare the two publisher releases",
  "Which callers need the previous network?",
];
manifest.brand = "RelayLab";
manifest.networks = [
  {
    name,
    front_man: front,
    hocon: "./relaylab.network.json",
    description,
    tags: ["compatibility"],
    sample_queries,
  },
];
manifest.allowed_peers = [];
manifest.agent_mcp.network = name;
manifest.agent_mcp.front_man = front;
manifest.linking.exports = [
  { network: name, front_man: front, aliases: [name, front], url: name },
];
manifest.actions.agentTools = ["compare_releases"];
json("agent-manifest.json", manifest);
json("agent-mcp.json", manifest.agent_mcp);
json("links.json", { version: 1, networks: { relaylab: {} } });
const network = JSON.parse(fixture(net));
network.metadata = { description, sample_queries };
network.link_labels = {};
network.commondefs.replacement_strings = {
  site_name: "RelayLab",
  cruse_rules: network.commondefs.replacement_strings.cruse_rules,
};
const agent = network.tools[0];
agent.name = front;
agent.function.description = description;
agent.instructions =
  "You are the RelayLab release guide. Use website_compare_releases before reporting any result. Compare the original network, rebuild and publisher rollback. Identify callers by commit. Report incomplete probes as unknown. Never claim a live customer or general compatibility. This demo only reads synthetic tour data. {cruse_rules}";
agent.tools = ["website_compare_releases"];
network.tools = [agent, { name: agent.tools[0], toolbox: agent.tools[0] }];
json("relaylab.network.json", network);
for (const f of ["bridge/action-bridge.html", "bridge/agent-manifest.json"]) {
  mkdirSync("dist/site/bridge", { recursive: true });
  put("site/" + f, fixture(f).replaceAll("marrow_point_harbor_tours", name));
}
put(
  "site/site.js",
  fixture("site.js").replace(
    /static GREETING = .+;/,
    'static GREETING = "Ask me to compare the Harbor Tours releases.";',
  ),
);

for (const d of ["site", "publisher", "caller0", "caller1", "caller2"]) {
  put(d + "/LICENSE", git("show", current + ":LICENSE"));
  put(
    d + "/CHANGES.txt",
    "RelayLab uses pinned Cognizant agentic-web sources. The demo modifies the Harbor Tours bridge to restrict access to one read and three fixed origins. Agent settings and mount adapted for RelayLab. See https://github.com/cognizant-ai-labs/agentic-web",
  );
}

put("site/previous.json", read("publisher/previous.json"));
put("site/update.json", read("publisher/" + net));
