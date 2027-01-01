export function assess(expected, e) {
  if (e.consent === false)
    return { verdict: "Inconclusive", reason: "Consent declined" };
  if (e.duplicate)
    return { verdict: "Breaks", reason: "Duplicate website tool" };
  if (!e.receipt || !e.action || !e.fields)
    return { verdict: "Inconclusive", reason: "Missing evidence" };
  if (e.action !== expected.action)
    return { verdict: "Breaks", reason: "Wrong action" };
  if (e.receipt !== "succeeded")
    return { verdict: "Breaks", reason: "Action failed" };
  const { field, minimum, stateChange } = expected.expect;
  if (!Object.hasOwn(e.fields, field))
    return { verdict: "Breaks", reason: "Required field absent" };
  if (!Number.isFinite(e.fields[field]))
    return { verdict: "Inconclusive", reason: "Missing evidence" };
  if (e.fields[field] < minimum)
    return { verdict: "Breaks", reason: "Insufficient results" };
  if (stateChange) {
    if (!Number.isFinite(e.before) || !Number.isFinite(e.after))
      return { verdict: "Inconclusive", reason: "Missing state evidence" };
    if (e.before - e.after !== 1)
      return { verdict: "Breaks", reason: "State transition absent" };
  }
  return { verdict: "Pass", reason: "Verified" };
}
export function changes(runs, callers) {
  return callers.map((caller, i) => {
    const [a, b, c] = runs.map((r) => r[i]);
    const delta = (x, y) =>
      [x, y].some((z) => !["Pass", "Breaks"].includes(z.verdict))
        ? "Inconclusive"
        : x.verdict === y.verdict
          ? "Unchanged"
          : y.verdict === "Breaks"
            ? "Newly broken"
            : "Recovered";
    return {
      caller,
      update: delta(a, b),
      rollback: delta(b, c),
      firstDifference: [a, b].some((x) => x.verdict === "Inconclusive")
        ? "Unknown"
        : a.verdict === b.verdict
          ? null
          : (b.verdict === "Breaks" ? b : a).step,
    };
  });
}
export function summary(data) {
  return [
    "# RelayLab release check",
    "",
    data.mode,
    "",
    "| Caller | Previous | Update | Rollback | Change | Recovery |",
    "|---|---|---|---|---|---|",
    ...data.changes.map(
      (x, i) =>
        "| " +
        [
          x.caller.slice(0, 7),
          ...data.runs.map((row) => row[i].verdict),
          x.update,
          x.rollback,
        ].join(" | ") +
        " |",
    ),
    "",
    "Replay from a built checkout with `node cli.mjs replay relaylab-report.json`.",
  ].join("\n");
}
// Do not serialize raw messages, browser events, paths or identifiers from imports.
export function aliases(files) {
  const names = new Map();
  function alias(n) {
    if (!names.has(n)) names.set(n, "website_action_" + names.size);
    return names.get(n);
  }
  return files.map((f) => ({
    action: alias(f.action),
    refs: f.refs.map(alias),
    defs: f.defs.map((d) => ({
      name: alias(d.name),
      toolbox: alias(d.toolbox),
    })),
  }));
}

export function bundle(report) {
  const { callers, columns, mode, time } = report;
  const safe = {
    version: 1,
    time,
    mode,
    callers,
    columns,
    environment: {
      engine: "browser",
      platform:
        typeof navigator === "undefined"
          ? "node"
          : /Windows/.test(navigator.userAgent)
            ? "Windows"
            : /Linux/.test(navigator.userAgent)
              ? "Linux"
              : "Other",
    },
    expected: report.inputs
      ? "Tool registered"
      : "Successful receipt with tours and page facts",
    runs: report.runs.map((row) =>
      row.map((r) => ({
        verdict: r.verdict,
        step: r.step,
        explicit: r.explicit,
        tours: r.tours,
        facts: r.facts,
        receipt: ["registered", "succeeded"].includes(r.receipt)
          ? r.receipt
          : undefined,
        reason: r.error?.startsWith("Duplicate website tool:")
          ? "Duplicate website tool"
          : r.error
            ? "Check failed"
            : undefined,
        elapsedMs: r.elapsedMs,
      })),
    ),
  };
  if (report.inputs) {
    safe.inputs = aliases(report.inputs);
  }
  safe.changes = changes(safe.runs, callers);
  safe.regressions = safe.changes
    .filter((x) => x.update === "Newly broken")
    .map((x) => x.caller);
  safe.markdown = summary(safe);
  return safe;
}
