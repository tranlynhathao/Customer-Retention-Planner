// One check per fault found in review. node tests/review.mjs  (exit 1 if any fails)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, serve, WEB } from "./serve.mjs";

const { server, base } = await serve();
const browser = await chromium.launch();
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const small = readFileSync(new URL("./fixtures/vietnamese-orders.csv", import.meta.url), "utf8");
const csv = (lines) => "ma_khach,ngay,so_tien\n" + lines.join("\n") + "\n";
const good = Array.from({ length: 60 }, (_, i) => `K${i % 15},${String((i % 27) + 1).padStart(2, "0")}/${String((i % 9) + 1).padStart(2, "0")}/2025,${100 + i}`);
const file = (content, name = "don.csv") => ({ name, mimeType: "text/csv", buffer: Buffer.from(content) });

async function open(width = 1440, routes = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, acceptDownloads: true });
  page.setDefaultTimeout(8000);
  for (const [pattern, ms] of Object.entries(routes)) await page.route(pattern, async (route) => { await sleep(ms); await route.continue(); });
  await page.goto(base);
  return page;
}
const ready = async (width) => { const page = await open(width); await page.waitForSelector("body[data-done=ok]", { timeout: 60000 }); return page; };
async function drop(page, content, name) {
  await page.evaluate(() => delete document.body.dataset.done);
  await page.setInputFiles("#file", file(content, name));
  await page.waitForSelector("body[data-done]:not(.busy)", { timeout: 60000 });
}
/** Text of whatever the page is warning or asking about, only if it can be seen. */
const alarms = (page) => page.evaluate(() => ["#problem", "#warnings"].map((s) => document.querySelector(s)).filter((e) => e && e.offsetParent).map((e) => e.innerText).join("\n"));

async function check(name, body) {
  try { await body(); results.push([name, "pass"]); }
  catch (e) { results.push([name, "FAIL", e.message.split("\n")[0].slice(0, 110)]); }
  for (const context of browser.contexts()) await context.close();
}

await check("R1 a file dropped while the sample downloads is not overwritten", async () => {
  const page = await open(1440, { "**/sample-orders.csv": 1500 });
  await page.setInputFiles("#file", file(small));
  await sleep(12000);
  assert.match(await page.textContent("#summary"), /^10 lines/);
});
await check("R1 an error for the user's file survives the sample arriving", async () => {
  const page = await open(1440, { "**/sample-orders.csv": 1500 });
  await page.setInputFiles("#file", file("PK\u0003\u0004", "so.xlsx"));
  await sleep(12000);
  assert.match(await alarms(page), /Excel/);
  assert.equal(await page.isVisible("#results"), false);
});
await check("R1 the same while the sample is being computed", async () => {
  const page = await open(1440, { "**/worker.js": 1500 });
  await sleep(400);
  await page.setInputFiles("#file", file("PK\u0003\u0004", "so.xlsx"));
  await sleep(12000);
  assert.match(await alarms(page), /Excel/);
  assert.equal(await page.isVisible("#results"), false);
});

await check("R2a a date in the future is asked about", async () => {
  const page = await ready();
  await drop(page, csv([...good, "K1,05/03/2099,500"]));
  assert.match(await alarms(page), /2099/);
  await page.click("#choices button:has-text('Leave')");
  await page.waitForSelector("body[data-done=ok]");
  assert.match(await page.textContent("#summary"), /to \d+ Sept? 2025/);
});
await check("R2a a stray old date is asked about", async () => {
  const page = await ready();
  await drop(page, csv([...good, "K1,05/03/1925,500"]));
  assert.match(await alarms(page), /1925/);
});
await check("R2b a quote that is never closed stops the page", async () => {
  const page = await ready();
  await drop(page, csv([...good.slice(0, 40), 'K1,"05/03/2025,500', ...good.slice(40)]));
  assert.match(await alarms(page), /double quote/);
  assert.equal(await page.isVisible("#results"), false);
});
await check("R2c two ways of writing money are asked about", async () => {
  const page = await ready();
  await drop(page, csv([...good, "K1,05/03/2025,99.50", "K2,06/03/2025,125.000"]));
  assert.match(await alarms(page), /125\.000[\s\S]*|99\.50/);
  await page.click("#choices button:has-text('for each number')");
  await page.waitForSelector("body[data-done=ok]");
  assert.equal(await page.evaluate(() => Math.max(...window.shopResult.customers.map((c) => c.spend365)) > 125000), true);
});
await check("R2c 125.000 beside 125,000 is asked about", async () => {
  const page = await ready();
  await drop(page, csv([...good.map((l, i) => l.replace(/,\d+$/, i % 2 ? ",125.000" : ',"125,000"'))]));
  assert.match(await alarms(page), /125\.000[\s\S]*125,000/);
  await page.click("#choices button:has-text('for each number')");
  await page.waitForSelector("body[data-done=ok]");
  assert.equal(await page.evaluate(() => Math.min(...window.shopResult.customers.map((c) => c.spend365)) >= 125000), true);
});
await check("another amount column is read afresh", async () => {
  const page = await ready();
  await drop(page, "ma_khach,ngay,so_tien,tien_do\n" + good.map((l, i) => `${l},${i % 2 ? "125.000" : '"125,000"'}`).join("\n") + "\n");
  await page.waitForSelector("body[data-done=ok]");
  await page.click("#file-open");
  await page.selectOption("#columns-now select[name=amount]", "3");
  await page.click("#columns-now button");
  await page.waitForSelector("body[data-done=error]");
  assert.match(await alarms(page), /125,000/);
});
await check("R2d two date orders in one file are asked about", async () => {
  const page = await ready();
  await drop(page, csv([...good, "K1,03/25/2025,500", "K2,25/03/2025,500"]));
  assert.match(await alarms(page), /03\/25\/2025/);
});
await check("R2 the columns and formats chosen are shown and can be changed", async () => {
  const page = await ready();
  await drop(page, csv(good));
  await page.click("#file-open");
  for (const name of ["customer", "date", "amount", "order", "decimal"]) assert.equal(await page.isVisible(`#columns-now select[name=${name}]`), true, name);
  await page.selectOption("#columns-now select[name=order]", "mdy");
  await page.evaluate(() => delete document.body.dataset.done);
  await page.click("#columns-now button");
  await page.waitForSelector("body[data-done]:not(.busy)");
  assert.match(await alarms(page), /could not be read|unreadable/);
});
await check("R2 many unreadable lines are warned about above the list", async () => {
  const page = await ready();
  await drop(page, csv([...good, ...Array(20).fill("K1,hôm qua,5")]));
  assert.match(await alarms(page), /20 of 80 lines[\s\S]*hôm qua/);
});

await check("R3 a new file starts from its own cost and rates", async () => {
  const page = await ready();
  await page.fill("input[name=cost]", "3");
  await page.fill("input[name=save]", "40");
  await page.fill("input[name=margin]", "80");
  await drop(page, small);
  const values = await page.evaluate(() => ["cost", "save", "margin"].map((n) => document.querySelector(`input[name=${n}]`).value));
  assert.deepEqual(values, ["5000", "10", "30"]);
});

await check("R4 the cautions stand beside the list", async () => {
  const page = await ready();
  const text = await page.innerText("#call");
  for (const want of [/38 of the first 100/, /49/, /60%/, /example/i, /9 Dec 2011/, /not today/, /no purchase in the 90 days/]) assert.match(text, want);
  assert.doesNotMatch(text, /your assumption/);
  for (const name of ["cost", "save", "margin"]) await page.fill(`input[name=${name}]`, "9");
  assert.doesNotMatch(await page.innerText("#plan"), /example/i);
});

await check("R5 one-day customers are marked and can be left out everywhere", async () => {
  const page = await ready();
  assert.match(await page.innerText("#customer"), /15098[\s\S]*no buying habit yet[\s\S]*per 90 days/i);
  assert.equal(await page.isChecked("#repeat"), false);
  const before = await page.innerText("#money");
  await page.check("#repeat");
  assert.notEqual(await page.innerText("#money"), before);
  assert.doesNotMatch(await page.innerText("#call"), /15098|no buying habit yet/);
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
  assert.doesNotMatch(readFileSync(await download.path(), "utf8"), /\r\n\d+,15098,/);
  await page.click("#tab-trial");
  const [trial] = await Promise.all([page.waitForEvent("download"), page.click("#trial-download")]);
  assert.doesNotMatch(readFileSync(await trial.path(), "utf8"), /\r\n15098,/);
});

await check("R6 the trial says how long to wait and who is in it", async () => {
  const page = await ready();
  await page.click("#tab-trial");
  assert.match(await page.innerText("#trial-size"), /wait the full 90 days/);
  await page.click("#tab-call");
  await page.fill("input[name=cost]", "1000000");
  assert.match(await page.innerText("#list-title"), /not worth a call/);
  await page.click("#tab-trial");
  assert.match(await page.innerText("#trial-size"), /including those not worth a call/);
});

await check("R8 every column can be read at 390 px, with intervals", async () => {
  const page = await ready(390);
  await page.click("#tab-trust");
  const cut = await page.evaluate(() => [...document.querySelectorAll("#trust td, #study td")].filter((td) => {
    const r = td.getBoundingClientRect();
    return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5);
  }).length);
  assert.equal(cut, 0, `${cut} cells outside the screen`);
  assert.match(await page.innerText("#study"), /0\.713\s*\(0\.690[^)]*0\.735\)/);
});

await browser.close();
server.close();
for (const [name, state, why] of results) console.log(state, name, why ? `-- ${why}` : "");
const failed = results.filter((r) => r[1] === "FAIL").length;
console.log(`${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
