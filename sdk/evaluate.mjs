import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  openSync,
  closeSync,
  unlinkSync,
  existsSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
export async function evaluate({
  report,
  key,
  model,
  folder,
  send = fetch,
  now = Date.now(),
}) {
  const result = { mode: "live", provider: "OpenAI", runCount: 0, model };
  if (!key || !model || !/^[a-z0-9.-]{1,60}$/i.test(model))
    return { ...result, error: "configuration" };
  if (
    !Array.isArray(report.runs) ||
    report.runs.length !== 3 ||
    report.runs.some(
      (row) =>
        !Array.isArray(row) ||
        row.length !== 3 ||
        row.some(
          (cell) => !["Pass", "Breaks", "Inconclusive"].includes(cell.verdict),
        ),
    )
  )
    return { ...result, error: "invalid_matrix" };
  const verdicts = report.runs.map((row) => row.map((cell) => cell.verdict));
  mkdirSync(folder, { recursive: true });
  const lock = resolve(folder, "evaluation.lock"),
    ledger = resolve(folder, "last-evaluation");
  try {
    closeSync(openSync(lock, "wx"));
  } catch {
    return { ...result, error: "busy" };
  }
  try {
    if (
      existsSync(ledger) &&
      now - Number(readFileSync(ledger, "utf8")) < 60000
    )
      return { ...result, error: "rate_limit" };
    writeFileSync(ledger, String(now));
    result.runCount = 1;
    const response = await send("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        model,
        max_completion_tokens: 120,
        messages: [
          {
            role: "user",
            content:
              "Identify caller numbers (1 to 3) that pass the previous row and break in the update row. List numbers only or none. Rows are previous, update, rollback. " +
              JSON.stringify(verdicts),
          },
        ],
      }),
    });
    if (!response.ok)
      return { ...result, error: "provider", http: response.status };
    const reply = (await response.json()).choices?.[0]?.message?.content;
    if (
      typeof reply !== "string" ||
      !/^(none|[123](?:,\s*[123])*)$/i.test(reply.trim())
    )
      return { ...result, error: "unparseable_response" };
    const expected = verdicts[0].flatMap((v, i) =>
      v === "Pass" && verdicts[1][i] === "Breaks" ? [i + 1] : [],
    );
    const selected =
      reply.trim().toLowerCase() === "none"
        ? []
        : reply.split(",").map(Number).sort();
    return {
      ...result,
      selected,
      expected,
      agrees: JSON.stringify(selected) === JSON.stringify(expected),
    };
  } catch {
    return { ...result, error: "transport" };
  } finally {
    unlinkSync(lock);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] !== "--live" || !process.argv[3])
    throw Error(
      "Use --live with an explicit report path. This can incur provider charges.",
    );
  const result = await evaluate({
    report: JSON.parse(readFileSync(process.argv[3], "utf8")),
    key: process.env.RELAYLAB_MODEL_KEY,
    model: process.env.RELAYLAB_MODEL,
    folder: "dist",
  });
  console.log(JSON.stringify(result));
  if (result.error) process.exitCode = 2;
}
