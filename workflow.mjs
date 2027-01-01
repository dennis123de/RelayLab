import { chromium } from "playwright-core";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
const live = process.argv.includes("--production");
const server = live
  ? null
  : spawn(process.execPath, ["serve.mjs"], { stdio: "inherit" });
const record = process.argv.includes("--record");
let browser;
try {
  browser = await chromium.launch({ channel: "chrome" });
  const viewport = { width: 1280, height: 960 };
  const p = await browser.newPage({
    viewport,
    recordVideo: record ? { dir: "dist/video", size: viewport } : undefined,
  });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.setDefaultTimeout(85000);
  await p.goto(
    live ? "https://relaylab-d123.vercel.app/" : "http://127.0.0.1:4400/",
  );
  const wait = async (ms = 3000) => p.waitForTimeout(record ? ms : 50);
  async function click(s) {
    await p.hover(s);
    await wait(400);
    await p.click(s);
  }
  async function result() {
    await p.waitForSelector("#export:enabled");
    console.log(await p.innerText("#status"), await p.innerText("#details"));
  }
  if (live) {
    await p.waitForSelector("#consent");
    let partners = 0;
    p.on("request", (req) => {
      if (req.url().startsWith("https://relaylab-tours-d123.vercel.app/"))
        partners++;
    });
    const invoke = (name = "compare_releases") =>
      p.evaluate(async (name) => {
        const { registerActions } = await import("/site-actions.js");
        let entry;
        registerActions({
          register: (a) => {
            if (a.name === name) entry = a;
          },
        });
        return entry.execute();
      }, name);
    assert.equal((await invoke()).status, "permission_required");
    assert.equal(partners, 0);
    await p.check("#consent");
    assert.equal(
      (await invoke()).runs.flat().filter((r) => r.verdict === "Pass").length,
      8,
    );
    assert.ok(partners > 0);
    const seen = partners;
    assert.equal((await invoke("release_evidence")).regressions.length, 1);
    assert.equal(partners, seen);
    assert.equal((await invoke()).status, "permission_required");
    await p.evaluate(() => scrollTo(0, 0));
    console.log("One-use consent passed");
  }
  await wait();
  await click("#go");
  await result();
  assert.equal(await p.locator(".Breaks:is(button)").count(), 1);
  assert.equal(await p.locator("button.Pass").count(), 8);
  if (live) await p.screenshot({ path: "proof/production.png" });
  await p.locator("button.Breaks").press("ArrowRight");
  assert.match(await p.innerText("#details"), /4 tours/);
  await p.keyboard.press("ArrowLeft");
  assert.match(
    await p.innerText("#timeline"),
    /First difference at Tool registration/,
  );
  await wait(5000);
  if (!record) {
    await click("#recheck");
    await result();
    assert.match(await p.innerText("#details"), /Duplicate website tool/);
  }
  await click("tr:first-child td:last-child button");
  assert.match(await p.innerText("#details"), /4 tours/);
  await wait();
  await click("#import");
  await p.setInputFiles("#before", "dist/site/previous.json");
  await p.setInputFiles("#after", "dist/site/update.json");
  await p.waitForFunction(
    () => document.querySelector("#action").value === "website_get_tours_state",
  );
  await wait(4000);
  await click(".primary");
  await p.waitForSelector("dialog", { state: "hidden" });
  await result();
  assert.equal(await p.locator("button.Pass").count(), 8);
  assert.equal(await p.locator("button.Breaks").count(), 1);
  await wait();
  const dl = p.waitForEvent("download");
  await click("#export");
  const data = JSON.parse(readFileSync(await (await dl).path(), "utf8"));
  assert.deepEqual(data.regressions, [data.callers[0]]);
  assert.ok(!JSON.stringify(data).includes("instructions"));
  assert.ok(!JSON.stringify(data).includes("website_get_tours_state"));
  assert.match(data.markdown, /Newly broken/);
  if (!live) {
    const { spawnSync } = await import("node:child_process");
    const playback = spawnSync(
      process.execPath,
      ["cli.mjs", "replay", await (await dl).path()],
      { encoding: "utf8" },
    );
    assert.equal(playback.status, 1, playback.stderr);
    assert.equal(JSON.parse(playback.stdout).matches, true);
  }
  await wait(2000);
  await click("#reset");
  await result();
  await wait();
  if (record) {
    const video = p.video();
    await p.close();
    execFileSync(ffmpeg.path, [
      "-loglevel",
      "error",
      "-y",
      "-i",
      await video.path(),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "proof/walkthrough.mp4",
    ]);
  } else {
    await click("#import");
    await p.setInputFiles("#after", {
      name: "bad.json",
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    });
    await p.fill("#action", "website_test");
    await click(".primary");
    await p.waitForFunction(() =>
      document.getElementById("error").textContent.includes("Invalid JSON"),
    );
    assert.match(await p.innerText("#error"), /Invalid JSON/);
    const file = (tools) => ({
      name: "inventory.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ tools })),
    });
    const agent = { name: "inventory", tools: [] };
    await p.setInputFiles("#before", file([agent]));
    await p.setInputFiles(
      "#after",
      file([
        { ...agent, tools: ["website_stock"] },
        { name: "website_stock", toolbox: "website_stock" },
      ]),
    );
    await p.fill("#agent", "inventory");
    await p.fill("#action", "website_stock");
    await click(".primary");
    await p.waitForSelector("dialog", { state: "hidden" });
    await result();
    assert.equal(await p.locator("button.Pass").count(), 8);
    await click("#go");
    await result();
    assert.equal(await p.locator("button.Breaks").count(), 1);
    await p.setViewportSize({ width: 375, height: 812 });
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.evaluate(() => scrollTo(0, 0));
    await p.screenshot({
      path: live ? "proof/mobile-public.png" : "proof/mobile.png",
    });
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await click("#reset");
    await result();
    await p.evaluate(async () => {
      const { default: cfg } = await import("/config.js");
      const policy = document.createElement("meta");
      policy.httpEquiv = "Content-Security-Policy";
      policy.content = "frame-src " + cfg.origins.slice(2, 4).join(" ");
      document.head.append(policy);
    });
    await click("#go");
    await result();
    assert.equal(await p.locator("button.Inconclusive").count(), 3);
    assert.equal(
      await p.locator("#matrix tr:first-child button.Inconclusive").count(),
      3,
    );
    assert.equal(await p.locator("button.Pass").count(), 6);
    assert.match(await p.innerText("#status"), /Review required/);
  }
  assert.deepEqual(errors, []);
  console.log("Browser workflow passed");
} finally {
  await browser?.close();
  server?.kill();
}
