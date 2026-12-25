// Screenshots of the real page: node scripts/shots.mjs folder
import { execSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright");
const out = process.argv[2];
const server = spawn("python3", ["-m", "http.server", "8823", "-b", "127.0.0.1", "-d", fileURLToPath(new URL("../web", import.meta.url))], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch();
for (const [name, width, height] of [["demo", 1440, 900], ["portfolio", 1440, 810]]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 3840 / width });
  await page.goto("http://127.0.0.1:8823/");
  await page.waitForSelector("body[data-done=ok]");
  await page.click("#list tbody tr:nth-child(13) .id button"); // a customer with a buying habit
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.close();
}
await browser.close();
server.kill();
