import cfg from "./config.js";
export function probe(index, rebuilt, projection) {
  return new Promise((resolve) => {
    const origin = cfg.origins[index + 1],
      frame = document.createElement("iframe"),
      id = crypto.randomUUID();
    const start = performance.now(),
      events = [];
    const done = (data) => {
      clearTimeout(timer);
      removeEventListener("message", listener);
      frame.remove();
      resolve({
        ...data,
        events,
        elapsedMs: Math.round(performance.now() - start),
      });
    };
    const timer = setTimeout(
      () => done({ verdict: "Inconclusive", error: "Frame timeout" }),
      18000,
    );
    function listener(e) {
      if (e.origin !== origin || e.source !== frame.contentWindow) return;
      if (e.data?.id === id && e.data.type === "event")
        events.push({
          step: e.data.step,
          ms: Math.round(performance.now() - start),
        });
      if (e.data?.type === "ready")
        e.source.postMessage(
          { type: "probe", id, rebuilt, projection },
          origin,
        );
      if (e.data?.type === "evidence" && e.data.id === id) {
        events.push({
          step: e.data.step,
          ms: Math.round(performance.now() - start),
        });
        done(e.data);
      }
    }
    addEventListener("message", listener);
    frame.hidden = true;
    frame.sandbox = "allow-scripts allow-same-origin";
    frame.src = origin;
    document.body.append(frame);
  });
}
