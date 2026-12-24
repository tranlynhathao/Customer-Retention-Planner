// The page in headless Chromium: sample data, dropped files (good and broken), 100,000 rows, two widths.
// node tests/page.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { readOrders } from "../web/lib/parse.js";
import { analyse } from "../web/lib/core.js";

const { chromium } = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright");
const WEB = fileURLToPath(new URL("../web", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".csv": "text/csv" };
const server = createServer((req, res) => {
  let file = join(WEB, normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch();
const problems = [], outside = [], uploads = [];
async function fresh(width) {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 900 }, acceptDownloads: true });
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
const expected = analyse(readOrders(readFileSync(join(WEB, "data", "mau-don-hang.csv"), "utf8")).rows);
for (const width of [1440, 390]) {
  const page = await fresh(width);
  const got = await page.evaluate(() => window.shopResult);
  assert.equal(got.test.chosen, expected.test.chosen);
  assert.deepEqual(got.customers.map((c) => c.id), expected.customers.map((c) => c.id));
  assert.ok(Math.max(...got.customers.map((c, i) => Math.abs(c.p - expected.customers[i].p))) < 1e-9);
  assert.equal(await page.locator("#list tr").count(), 30);
  assert.ok(await page.locator("#groups article").count() >= 3);
  await noSideScroll(page, `sample at ${width}`);
  measured[`sample_seconds_${width}`] = got.seconds;
  if (shots) await page.screenshot({ path: join(shots, `page-${width}.png`), fullPage: true });
  const before = await page.textContent("#money");
  await page.fill("input[name=save]", "30");
  assert.notEqual(await page.textContent("#money"), before);
  await page.fill("input[name=calls]", "50");
  assert.equal(await page.locator("#list tr").count(), 50);
  for (const [button, rows] of [["#download", 51], ["#trial-download", null]]) {
    const [file] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
    const lines = readFileSync(await file.path(), "utf8").split("\r\n");
    if (rows) assert.equal(lines.length, rows);
    else assert.ok(lines.filter((l) => l.includes(",goi,")).length - lines.filter((l) => l.includes(",khong_goi,")).length <= 1);
  }
  await page.close();
}

const page = await fresh(1440);
// Vietnamese headers, semicolons, day-first dates, dots in money
assert.equal(await drop(page, "vn.csv", readFileSync(join(WEB, "data", "tep-thu.csv"))), "ok");
assert.match(await page.textContent("#summary"), /10 dòng từ 05\/01\/2025 đến 31\/12\/2025, 3 khách/);
assert.match(await page.textContent("#trust-lead"), /còn ngắn/);
// commas as decimal mark, quoted thousands with commas
assert.equal(await drop(page, "dec.csv", 'ma_khach,ngay,so_tien\nA,31/12/2025,"1,250,000"\nB,1/1/2025,"99,000"\n'), "ok");
assert.equal(await drop(page, "dec2.csv", "ma_khach;ngay;so_tien\nA;31/12/2025;1.234,56\nB;1/1/2025;7,5\n"), "ok");
// wrong column names: the page asks which is which, then works
assert.equal(await drop(page, "cols.csv", "aaa,bbb,ccc\nx,31/12/2025,10\ny,1/12/2025,20\n"), "error");
assert.match(await page.textContent("#problem-text"), /ba cột/);
if (shots) await page.screenshot({ path: join(shots, "wrong-columns-1440.png") });
await page.selectOption("select[name=customer]", "0");
await page.selectOption("select[name=date]", "1");
await page.selectOption("select[name=amount]", "2");
await page.evaluate(() => delete document.body.dataset.done);
await page.click("#columns button");
await settle(page);
assert.equal(await page.evaluate(() => document.body.dataset.done), "ok");
// unreadable files say why
for (const [name, content, why] of [["empty.csv", "", /không có dòng/], ["text.csv", "ma_khach,ngay,so_tien\na,hôm qua,5\n", /Không đọc được/], ["book.xlsx", "PK\u0003\u0004", /Excel/]]) {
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
assert.match(await page.textContent("#summary"), /100\.000 dòng/);
await noSideScroll(page, "big file");

assert.deepEqual(problems, []);
assert.deepEqual(outside, [], "the page must not call anything outside itself");
assert.deepEqual(uploads, [], "nothing is ever sent");
await browser.close();
server.close();
console.log(JSON.stringify({ chromium: "headless", ...measured, outside_requests: 0 }));
