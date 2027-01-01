import { assess } from "./evidence.js";
import cfg from "./config.js";
import { ActionRegistry } from "./runtime/actions.js";
import { registerRemoteActions } from "./runtime/action-transport.js";
import { AgentNetwork } from "./runtime/kernel.js";
import { buildToolTable, dispatchToolCall } from "./runtime/runner.js";
const host = cfg.origins[0],
  base = cfg.origins[4],
  name = "marrow_point_harbor_tours";
const get = async (file) => {
  const res = await fetch(base + "/" + file, {
    credentials: "omit",
    cache: "no-store",
  });
  if (!res.ok) throw Error(file + " " + res.status);
  return res.json();
};
addEventListener("message", async (e) => {
  if (e.origin !== host || e.source !== parent || e.data?.type !== "probe")
    return;
  let step = "Network",
    result = { type: "evidence", id: e.data.id };
  try {
    const advance = (next) => {
      parent.postMessage({ type: "event", id: e.data.id, step }, host);
      step = next;
    };
    if (e.data.projection) {
      step = "Tool registration";
      result.explicit = e.data.projection.refs.includes(
        e.data.projection.action,
      );
      parent.postMessage(
        { ...result, step, ...(await checkProjection(e.data.projection)) },
        host,
      );
      return;
    }
    const manifest = await get("agent-manifest.json");
    const config = await get(
      e.data.rebuilt ? name + ".network.json" : "previous.json",
    );
    const network = new AgentNetwork(config, name),
      actions = new ActionRegistry();
    const spec = network.getAgentSpec("harbor_tours_assistant");
    result.explicit = spec.tools.includes("website_get_tours_state");
    advance("Bridge");
    await registerRemoteActions(actions, { base, network: name }, manifest);
    const ctx = {
      manifest,
      network,
      actions,
      isTop: false,
      baseOrigin: base,
      displayOrigin: new URL(base).host,
      slyData: {},
      trace: { note() {} },
    };
    advance("Tool registration");
    const { toolByName } = await buildToolTable(ctx, spec, [], null);
    const entry = toolByName.get("website_get_tours_state");
    if (entry?.kind !== "website") throw Error("Read tool unavailable");
    advance("Read tours");
    const receipt = await dispatchToolCall(ctx, entry, {}, null, []);
    result.receipt = receipt.status;
    result.action =
      receipt.action === entry.ref ? "get_tours_state" : "unexpected";
    result.fields = {};
    for (const key of ["tours", "pageFacts"])
      if (receipt.result?.[key] && typeof receipt.result[key] === "object")
        result.fields[key] = Object.keys(receipt.result[key]).length;
    result.facts = Object.keys(receipt.result?.pageFacts || {}).length;
    result.tours = Object.keys(receipt.result?.tours || {}).length;
    for (const field of ["tours", "pageFacts"]) {
      const outcome = assess(
        { action: "get_tours_state", expect: { field, minimum: 1 } },
        result,
      );
      Object.assign(result, outcome);
      if (outcome.verdict !== "Pass") {
        result.error = outcome.reason;
        break;
      }
    }
  } catch (err) {
    result.error = err.message;
    result.verdict =
      step === "Tool registration" &&
      err.message.startsWith("Duplicate website tool: ")
        ? "Breaks"
        : "Inconclusive";
  }
  parent.postMessage({ ...result, step }, host);
});
parent.postMessage({ type: "ready" }, host);
export async function checkProjection(data) {
  const { action, refs, defs } = data;
  const key = action.slice(8);
  const config = await get("previous.json");
  const agent = config.tools[0];
  agent.tools = refs;
  config.tools = [agent, ...defs];
  const network = new AgentNetwork(config, name);
  const spec = network.getAgentSpec(agent.name);
  const stub = {
    name: key,
    ref: key,
    effect: "read",
    availability: "bridge",
    description: "Registration probe",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  };
  const ctx = {
    network,
    manifest: { actions: { agentTools: [key] } },
    actions: { catalog: () => [stub] },
    baseOrigin: base,
    isTop: false,
    trace: { note() {} },
  };
  const { toolByName } = await buildToolTable(ctx, spec, [], null);
  const found = toolByName.get(action)?.kind === "website";
  return found
    ? { verdict: "Pass", receipt: "registered" }
    : {
        verdict: "Breaks",
        error: "Expected website tool absent from registry",
      };
}
