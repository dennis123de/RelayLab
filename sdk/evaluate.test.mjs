import assert from "node:assert/strict";
import { evaluate } from "./evaluate.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const folder = mkdtempSync(join(tmpdir(), "evaluation-"));
try {
  const pass = { verdict: "Pass" },
    report = {
      runs: [
        [pass, pass, pass],
        [{ verdict: "Breaks" }, pass, pass],
        [pass, pass, pass],
      ],
      private: "canary",
    };
  const params = {
    report,
    key: "canary",
    model: "test",
    folder,
    send: async (url, req) => {
      assert.ok(!req.body.includes("canary"));
      assert.equal(JSON.parse(req.body).max_completion_tokens, 120);
      return Response.json({ choices: [{ message: { content: "1" } }] });
    },
  };
  assert.equal((await evaluate({ ...params, key: "" })).error, "configuration");
  assert.equal((await evaluate(params)).agrees, true);
  assert.equal((await evaluate(params)).error, "rate_limit");
  const denied = await evaluate({
    ...params,
    now: Date.now() + 61000,
    send: async () => new Response("", { status: 429 }),
  });
  assert.equal(denied.error, "provider");
  assert.equal(denied.http, 429);
  console.log(
    "Mock provider, privacy, budget and cooldown passed. No external calls.",
  );
} finally {
  rmSync(folder, { recursive: true, force: true });
}
