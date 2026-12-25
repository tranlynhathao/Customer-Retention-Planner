// The page in headless Chromium: sample data, dropped files (good and broken), 100,000 rows, two widths.
// node tests/page.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { cpus, totalmem, loadavg } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readOrders } from "../web/lib/parse.js";
import { analyse } from "../web/lib/core.js";
import { chromium, serve, WEB } from "./serve.mjs";

const { server, base } = await serve();
const record = process.argv.includes("--record");
const shots = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
const problems = [], outside = [], uploads = [];
async function fresh(width) {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : width > 2000 ? 1355 : 900 }, acceptDownloads: true });
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("request", (r) => {
    if (!r.url().startsWith(base) && !r.url().startsWith("blob:")) outside.push(r.url());
    if (r.method() !== "GET") uploads.push(r.url());
  });
  await page.goto(base);
  await page.waitForSelector("body[data-done=ok]", { timeout: 60000 });
  return page;
}
const settle = (page) => page.waitForSelector("body[data-done]:not(.busy)", { timeout: 120000 });
async function drop(page, name, content) {
  await page.evaluate(() => delete document.body.dataset.done);
  await page.setInputFiles("#file", { name, mimeType: "text/csv", buffer: Buffer.from(content) });
  await settle(page);
  return page.evaluate(() => document.body.dataset.done);
}
const noSideScroll = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sideways scroll: ${where}`);
const measured = {};

// sample data: the browser gives what the same code gives under Node (which tests/test_core.py holds to Python)
const expected = analyse(readOrders(readFileSync(join(WEB, "data", "sample-orders.csv"), "utf8")).rows);
await Promise.all([1440, 2560, 390].map(async (width) => {
  const page = await fresh(width);
  const got = await page.evaluate(() => window.shopResult);
  assert.equal(got.test.chosen, expected.test.chosen);
  assert.deepEqual(got.customers.map((c) => c.id), expected.customers.map((c) => c.id));
  assert.ok(Math.max(...got.customers.map((c, i) => Math.abs(c.p - expected.customers[i].p))) < 1e-9);
  assert.equal(await page.locator("#list .called input:checked").count(), 30);
  // a tool, not a poster: small type, and on a desktop the plan, the whole list and one customer without scrolling
  const look = await page.evaluate(() => {
    const seen = [...document.querySelectorAll("body *")].filter((e) => e.offsetParent && !e.children.length && e.textContent.trim());
    const floor = document.querySelector(".key").getBoundingClientRect().top;
    return { sizes: [...new Set(seen.map((e) => parseFloat(getComputedStyle(e).fontSize)))], scrolls: document.documentElement.scrollHeight - innerHeight,
      below: [...document.querySelectorAll("#list .called")].filter((r) => r.getBoundingClientRect().bottom > floor).length,
      panes: [...document.querySelectorAll("#call > .pane")].filter((p) => p.scrollHeight > p.clientHeight + 1).length };
  });
  assert.ok(Math.max(...look.sizes) <= 26 && look.sizes.length <= 5, `type sizes ${look.sizes}`);
  if (width > 1000) assert.deepEqual([look.scrolls, look.below, look.panes], [0, 0, 0], `everything is seen at ${width}`);
  for (const [tab, panel] of [["groups", "groups-part"], ["trust", "trust-part"], ["trial", "trial-part"], ["call", "call"]]) {
    await page.click(`#tab-${tab}`);
    assert.equal(await page.isVisible(`#${panel}`), true);
    assert.equal(await page.locator("[role=tabpanel]:visible").count(), 1);
    await noSideScroll(page, `${tab} at ${width}`);
    if (shots) await page.screenshot({ path: join(shots, `${tab}-${width}.png`), fullPage: true });
  }
  assert.ok(await page.locator("#groups tbody tr").count() >= 3);
  await noSideScroll(page, `sample at ${width}`);
  measured[`sample_seconds_${width}`] = got.seconds;
  const before = await page.textContent("#money");
  await page.fill("input[name=save]", "30");
  assert.notEqual(await page.textContent("#money"), before);
  await page.fill("input[name=calls]", "50");
  assert.equal(await page.locator("#list .called input:checked").count(), width > 1000 ? 50 : 35);
  for (const [button, rows] of [["#download", 51], ["#trial-download", null]]) {
    if (button === "#trial-download") await page.click("#tab-trial");
    const [file] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
    const lines = readFileSync(await file.path(), "utf8").split("\r\n");
    if (rows) assert.equal(lines.length, rows);
    else assert.ok(lines.filter((l) => l.includes(",call,")).length - lines.filter((l) => l.includes(",do_not_call,")).length <= 1);
  }
  await page.close();
}));

const page = await fresh(1440);
{ // leaving a customer out: the row stays in its place without a tick, the next one is ticked, and the file leaves it out
  const names = () => page.evaluate(() => [...document.querySelectorAll("#list .called .id button")].map((b) => b.textContent));
  const before = await names(), money = await page.textContent("#money");
  await page.locator("#list tbody input").first().uncheck();
  assert.match(await page.locator("#list tbody tr").first().getAttribute("class"), /out/);
  const after = await names();
  assert.deepEqual(after.slice(0, -1), before.slice(1));
  assert.ok(!before.includes(after.at(-1)));
  assert.notEqual(await page.textContent("#money"), money);
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
  assert.ok(!readFileSync(await file.path(), "utf8").includes(`,${before[0]},`));
  await page.locator("#list tbody .id button").first().press("Enter");
  assert.match(await page.textContent("#customer"), new RegExp(`Customer ${before[0]}.*Put back`));
  await page.locator("#customer button").press("Enter");
  assert.deepEqual(await names(), before);
  // the arrows walk down the list and the panel follows
  await page.locator("#list tbody .id button").first().press("ArrowDown");
  assert.equal(await page.textContent("#customer-name"), `Customer ${before[1]}`);
  // the rows go on as far as one scrolls
  const rows = await page.locator("#list tbody tr").count();
  await page.evaluate(() => { document.querySelector("#list-scroll").scrollTop = 1e6; });
  await page.waitForFunction((n) => document.querySelectorAll("#list tbody tr").length > n, rows);
  // dragging along the curve sets the number of calls
  await page.locator("#curve").scrollIntoViewIfNeeded();
  const box = await page.locator("#curve").boundingBox();
  await page.mouse.move(box.x + 20, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 80, { steps: 4 });
  await page.mouse.up();
  const calls = Number(await page.inputValue("input[name=calls]")), n = expected.customers.length;
  assert.ok(Math.abs(calls - n / 2) < n * 0.03, `half way along the curve gave ${calls} of ${n}`);
  // the strip shows every purchase of the last two years
  const first = expected.customers[0];
  assert.equal(await page.locator("#list tbody tr").first().locator(".rhythm rect:not(.missed)").count(), first.days.filter((d) => d > expected.lastDay - 730).length);
}
// Vietnamese headers, semicolons, day-first dates, dots in money
assert.equal(await drop(page, "vn.csv", readFileSync(new URL("./fixtures/vietnamese-orders.csv", import.meta.url))), "ok");
assert.match(await page.textContent("#summary"), /10 lines from 5 Jan 2025 to 31 Dec 2025, 3 customers/);
assert.match(await page.textContent("#trust-lead"), /history is short/);
// three customers are too few: no chance, no profit, no call list, and the page says why
assert.match(await page.innerText("#warnings"), /Too little to say who is leaving: 3 customers/);
assert.deepEqual(await page.locator("#list tbody tr").evaluateAll((rows) => rows.map((r) => [r.cells[5].textContent, r.cells[7].textContent, r.querySelector("input").checked])), Array(3).fill(["–", "–", false]));
assert.doesNotMatch(await page.innerText("#customer"), /Chance|profit/);
assert.equal(await page.isDisabled("#download"), true);
// the small example that the page offers
assert.equal(await drop(page, "small-example.csv", readFileSync(join(WEB, "data", "small-example.csv"))), "ok");
assert.match(await page.textContent("#summary"), /10 lines from 5 Jan 2025 to 31 Dec 2025, 3 customers\. 1 refund line/);
assert.equal(await page.evaluate(() => window.shopResult.customers.find((c) => c.id === "C002").spend365), 485);
// the day of the last purchase is the one in the file
const lastDays = await page.evaluate(() => window.shopResult.customers.map((c) => [c.id, c.days.at(-1)]));
for (const [id, day] of lastDays) {
  await page.locator("#list .id button", { hasText: id }).click();
  assert.match(await page.innerText("#customer"), new RegExp(`Last bought\\s+${new Date(day * 864e5).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`));
}
// a hundred customers over a hundred days: a list, with a warning that nothing could be checked
assert.equal(await drop(page, "mid.csv", "customer,date,amount\n" + Array.from({ length: 400 }, (_, i) => `K${i % 100},${new Date(Date.UTC(2025, 0, 1 + (i * 7) % 100)).toISOString().slice(0, 10)},${10 + i % 9}`).join("\n")), "ok");
assert.match(await page.innerText("#warnings"), /have not been checked on this shop/);
assert.equal(await page.isDisabled("#download"), false);
// commas as decimal mark, quoted thousands with commas
assert.equal(await drop(page, "dec.csv", 'ma_khach,ngay,so_tien\nA,31/12/2025,"1,250,000"\nB,1/1/2025,"99,000"\n'), "ok");
assert.equal(await drop(page, "dec2.csv", "ma_khach;ngay;so_tien\nA;31/12/2025;1.234,56\nB;1/1/2025;7,5\n"), "ok");
// wrong column names: the page asks which is which, then works
assert.equal(await drop(page, "cols.csv", "aaa,bbb,ccc\nx,31/12/2025,10\ny,1/12/2025,20\n"), "error");
assert.match(await page.textContent("#problem-text"), /three columns/);
if (shots) await page.screenshot({ path: join(shots, "wrong-columns-1440.png") });
await page.selectOption("select[name=customer]", "0");
await page.selectOption("select[name=date]", "1");
await page.selectOption("select[name=amount]", "2");
await page.evaluate(() => delete document.body.dataset.done);
await page.click("#columns button");
await settle(page);
assert.equal(await page.evaluate(() => document.body.dataset.done), "ok");
// unreadable files say why
for (const [name, content, why] of [["empty.csv", "", /no data lines/], ["text.csv", "ma_khach,ngay,so_tien\na,hôm qua,5\n", /No purchase could be read/], ["book.xlsx", "PK\u0003\u0004", /Excel/]]) {
  assert.equal(await drop(page, name, content), "error", name);
  assert.match(await page.textContent("#problem-text"), why, name);
}
// customer ids are shown as text, never run
assert.equal(await drop(page, "xss.csv", "ma_khach,ngay,so_tien\n<img src=x onerror=alert(1)>,31/12/2025,10\n=1+1,30/12/2025,5\n"), "ok");
assert.equal(await page.locator("#list img").count(), 0);
// 100,000 rows: 8,000 customers over two years
let seed = 7;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
let big = "ma_khach,ngay,so_tien\n";
for (let i = 0; i < 100000; i++) big += `KH${Math.floor(random() ** 1.6 * 8000)},${new Date(Date.UTC(2024, 0, 1) + Math.floor(random() * 730) * 86400000).toISOString().slice(0, 10)},${1000 * (1 + Math.floor(random() * 900))}\n`;
const started = Date.now();
assert.equal(await drop(page, "big.csv", big), "ok");
measured.rows_100000_seconds = (Date.now() - started) / 1000;
assert.match(await page.textContent("#summary"), /100,000 lines/);
await noSideScroll(page, "big file");

assert.deepEqual(problems, []);
assert.deepEqual(outside, [], "the page must not call anything outside itself");
assert.deepEqual(uploads, [], "nothing is ever sent");
await browser.close();
server.close();
const run = { at: new Date().toISOString().slice(0, 19) + "Z", load_1min: Number(loadavg()[0].toFixed(1)), ...measured, outside_requests: outside.length };
if (record) {
  const path = fileURLToPath(new URL("../eval/browser.json", import.meta.url));
  const old = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const machine = `${cpus()[0].model}, ${Math.round(totalmem() / 2 ** 30)} GB`;
  writeFileSync(path, JSON.stringify({ written_by: "node tests/page.mjs --record", machine, browser: "headless Chromium (Playwright)", runs: [...(old.written_by ? old.runs : []), run] }, null, 1) + "\n");
}
console.log(JSON.stringify(run));
