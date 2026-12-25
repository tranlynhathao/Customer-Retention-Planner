// Screenshots of the real page: node scripts/shots.mjs folder
import { execSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright");
const out = process.argv[2];
const server = spawn("python3", ["-m", "http.server", "8823", "-b", "127.0.0.1", "-d", fileURLToPath(new URL("../web", import.meta.url))], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch();
for (const [name, width, height, scale, anchor] of [["portfolio-desktop-3840x2160", 1968, 1107, 3840 / 1968, null], ["portfolio-phone-390", 390, 844, 3, "#h-call"]]) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.goto("http://127.0.0.1:8823/");
  await page.waitForSelector("body[data-done=ok]");
  await page.waitForTimeout(2500); // the rings are drawn one after another
  if (anchor) await page.evaluate((a) => scrollTo(0, document.querySelector(a).getBoundingClientRect().top + scrollY - 12), anchor);
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.close();
}
await browser.close();
server.kill();
