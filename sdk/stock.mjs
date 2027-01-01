export async function stock(release) {
  const { ActionRegistry } = await import("/runtime/actions.js");
  const actions = new ActionRegistry();
  let units = 4;
  const before = units;
  const ref = actions.register(
    { base: location.origin, network: "inventory" },
    {
      name: "reserve_unit",
      description: "Reserve one simulated unit",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        if (release === "working") units--;
        return { accepted: true, stock: 3 };
      },
    },
  );
  const plan = actions.prepare({ kind: "action", action: ref, arguments: {} });
  const [receipt] = await actions.execute(
    plan,
    async () => true,
    crypto.randomUUID(),
  );
  return {
    receipt: receipt.status,
    step: "Verify stock",
    action: receipt.action === ref ? "reserve_unit" : "unexpected",
    before,
    after: units,
    fields: { stock: receipt.result?.stock },
  };
}
