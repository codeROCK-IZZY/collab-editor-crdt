// End to end: two browser windows on one document.
//  1. A types a sentence; B sees it.
//  2. Both go offline and type a different word into the same place.
//  3. Both reconnect: the documents must be identical and both words whole.
// Saves screenshots to docs/images. Needs playwright-core; BROWSER_CHANNEL=msedge uses Edge.
//   node e2e/two-windows.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

// require() so NODE_PATH can point at an existing playwright-core install.
const { chromium } = createRequire(import.meta.url)("playwright-core");

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "collab-"));
const server = spawn(process.execPath, ["--import", "tsx", "src/server/server.ts"], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: data },
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((resolve) => server.stdout.on("data", (d) => String(d).includes("collab editor") && resolve()));

const fail = (msg) => {
  console.error("FAIL:", msg);
  server.kill();
  process.exit(1);
};
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
try {
  const open = async () => {
    const page = await (await browser.newContext({ viewport: { width: 640, height: 520 } })).newPage();
    await page.goto(BASE);
    await page.waitForSelector('#status[data-state="online"]');
    return page;
  };
  const a = await open();
  const b = await open();
  const text = (p) => p.$eval("#editor", (e) => e.value);
  const until = async (fn, what) => {
    for (let i = 0; i < 100; i++) {
      if (await fn()) return;
      await a.waitForTimeout(50);
    }
    fail(`timed out waiting for ${what}`);
  };

  await a.click("#editor");
  await a.keyboard.type("Meet at the cafe on Friday.");
  await until(async () => (await text(b)) === "Meet at the cafe on Friday.", "B to receive A's sentence");
  console.log("1. B received A's sentence");

  await a.click("#toggle");
  await b.click("#toggle");
  const at = "Meet at the ".length;
  for (const [page, word] of [
    [a, "corner "],
    [b, "new "],
  ]) {
    await page.click("#editor");
    await page.$eval("#editor", (e, i) => e.setSelectionRange(i, i), at);
    await page.keyboard.type(word);
  }
  // B also fixes a typo at the end while offline.
  await b.$eval("#editor", (e) => e.setSelectionRange(e.value.length - 1, e.value.length - 1));
  await b.keyboard.type(" morning");
  console.log(`2. offline: A has "${await text(a)}", B has "${await text(b)}"`);
  mkdirSync("docs/images", { recursive: true });
  await a.screenshot({ path: "docs/images/offline-a.png" });
  await b.screenshot({ path: "docs/images/offline-b.png" });

  await a.click("#toggle");
  await b.click("#toggle");
  await until(
    async () => (await text(a)) === (await text(b)) && (await text(a)).includes("morning"),
    "the windows to converge",
  );
  const final = await text(a);
  console.log(`3. merged: "${final}"`);
  if (!final.includes("corner ") || !final.includes("new ")) fail("a word was split or lost");
  await a.screenshot({ path: "docs/images/merged.png" });
  console.log("e2e: passed");
} finally {
  await browser.close();
  server.kill();
}
