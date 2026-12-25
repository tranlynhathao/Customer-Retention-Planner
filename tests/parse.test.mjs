import { test } from "node:test";
import assert from "node:assert/strict";
import { readOrders, parseAmount, decimalMark, parseDate, guessColumns } from "../web/lib/parse.js";
import { analyse, trialSize, averagePrecision } from "../web/lib/core.js";

const day = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;

test("Vietnamese file: headers with diacritics, day-first dates, dots for thousands", () => {
  const { rows, report } = readOrders("\ufeffMã khách;Ngày mua;Thành tiền\nA;31/12/2025;1.250.000\nB;1/2/2025;99.000 đ\nA;05-01-2025;-50.000\n");
  assert.deepEqual(rows, [["A", day(2025, 12, 31), 1250000], ["B", day(2025, 2, 1), 99000], ["A", day(2025, 1, 5), -50000]]);
  assert.equal(report.refunds, 1);
});

test("money in both writings", () => {
  for (const [values, want] of [[["1,234.50", "7"], 1234.5], [["1.234,50", "7"], 1234.5], [["1234,50"], 1234.5], [["1234.50"], 1234.5]])
    assert.equal(parseAmount(values[0], decimalMark(values).mark), want);
  assert.equal(parseAmount("125,000", decimalMark(["125,000", "2,000"]).mark), 125000);
  assert.equal(parseAmount("(1.000)", "," ), -1000);
  assert.equal(parseAmount("12abc", "."), null);
});

test("impossible dates are refused, month-first files are recognised", () => {
  assert.equal(parseDate("31/02/2025"), null);
  assert.equal(readOrders("customer,date,amount\nA,12/31/2025,5\nA,01/13/2025,5\n").rows[0][1], day(2025, 12, 31));
});

test("wrong columns ask for a choice instead of guessing", () => {
  assert.throws(() => readOrders("a,b,c\n1,2,3\n"), (e) => e.header.length === 3);
  assert.equal(readOrders("a,b,c\nx,1/1/2025,3\n", { columns: { customer: 0, date: 1, amount: 2 } }).rows.length, 1);
  assert.throws(() => readOrders("ma_khach,ngay,so_tien\n"), /no data lines/);
  assert.throws(() => readOrders("ma_khach,ngay,so_tien\nA,hôm qua,5\nB,x,6\n"), /No purchase could be read/);
});

test("bad lines are counted, not dropped silently", () => {
  const { report } = readOrders('ma_khach,ngay,so_tien\n,1/1/2025,5\nA,??,5\nA,1/1/2025,abc\nA,1/1/2025,0\n"A, B",1/1/2025,"1,000.5"\nC,2/1/2025,3\nD,3/1/2025,4\n');
  assert.deepEqual([report.noCustomer, report.badDate, report.badAmount, report.zero, report.kept], [1, 1, 1, 1, 3]);
});

const asks = (text, pattern, options) => assert.throws(() => readOrders(text, options), (e) => pattern.test(e.message) && e.ask !== undefined);
const lines = (extra) => "ma_khach,ngay,so_tien\n" + Array.from({ length: 40 }, (_, i) => `K${i % 9},${(i % 27) + 1}/${(i % 5) + 1}/2025,${100 + i}`).concat(extra).join("\n") + "\n";

test("an unclosed quote stops the read, a proper multi-line note does not", () => {
  assert.throws(() => readOrders(lines(['K1,"5/3/2025,5', "K2,6/3/2025,6"])), /double quote/);
  assert.throws(() => readOrders('ma_khach,ngay,so_tien\nA,"1/1/2025,5\nB,2/1/2025,6\nC,"x",7\n'), /double quote/);
  assert.equal(readOrders('ma_khach,ngay,so_tien,ghi_chu\nA,1/1/2025,5,"giao sáng,\ngọi trước"\nB,2/1/2025,6,\n').rows.length, 2);
});

test("money written two ways is asked about, then read as told", () => {
  const text = lines(["K1,5/3/2025,99.50", "K2,6/3/2025,125.000"]);
  asks(text, /two different ways/);
  const amounts = (decimal) => readOrders(text, { decimal }).rows.slice(-2).map((r) => r[2]);
  assert.deepEqual(amounts("mixed"), [99.5, 125000]);
  assert.deepEqual(amounts("."), [99.5, 125]);
});

test("two date orders are asked about", () => {
  const text = lines(["K1,03/25/2025,5", "K2,25/03/2025,5"]);
  asks(text, /two orders/);
  assert.equal(readOrders(text, { order: "dmy" }).report.badDate, 1);
});

test("stray and future dates are asked about, then dropped or kept", () => {
  const text = lines(["K1,5/3/2099,5", "K2,5/3/1925,5"]);
  asks(text, /2 lines are dated/);
  assert.equal(readOrders(text, { outliers: "drop" }).rows.length, 40);
  assert.equal(readOrders(text, { outliers: "keep" }).rows.length, 42);
  asks("ma_khach,ngay,so_tien\nA,1/1/2025,5\nB,1/1/2031,5\n", /in the future/, { today: day(2026, 1, 1) });
});

test("a short history falls back to BG/NBD without a backtest", () => {
  const rows = Array.from({ length: 200 }, (_, i) => [`K${i % 50}`, 20000 + (i % 100), 10 + (i % 7)]);
  const out = analyse(rows);
  assert.equal(out.test.folds.length, 0);
  assert.equal(out.test.chosen, "bgnbd");
  assert.ok(out.customers.every((c) => c.p >= 0 && c.p <= 1));
});

test("a file with few customers or few days is marked as too thin", () => {
  const rows = (customers, days) => Array.from({ length: 400 }, (_, i) => [`K${i % customers}`, 20000 + (i * 7) % days, 10]);
  assert.deepEqual([analyse(rows(49, 100)).thin, analyse(rows(50, 59)).thin, analyse(rows(50, 60)).thin], [true, true, false]);
});

test("trial size and average precision", () => {
  assert.equal(trialSize(0.5, 0.6), 388);
  assert.equal(trialSize(0.5, 0.5), null);
  assert.ok(Math.abs(averagePrecision([1, 0, 1, 0], [4, 3, 2, 1]) - (1 + 2 / 3) / 2) < 1e-12);
});

test("English headers are recognised", () => {
  assert.deepEqual(guessColumns(["Order ID", "Customer Name", "Order Date", "Order Total"]), { customer: 1, date: 2, amount: 3 });
  assert.deepEqual(guessColumns(["Email", "Created at", "Total"]), { customer: 0, date: 1, amount: 2 });
});

test("short column names are recognised", () => {
  assert.deepEqual(guessColumns(["khach", "ngay", "tien"]), { customer: 0, date: 1, amount: 2 });
});

test("125.000 beside 125,000 stops, either one alone is thousands", () => {
  const file = (...amounts) => "ma khach,ngay,so tien\n" + amounts.map((a, i) => `K${i},2025-01-1${i},"${a}"`).join("\n");
  assert.throws(() => readOrders(file("125.000", "125,000")), /two different ways/);
  assert.equal(readOrders(file("125.000", "80.000")).rows[0][2], 125000);
  assert.equal(readOrders(file("125,000", "80,000")).rows[0][2], 125000);
});

test("only dates that can be read two ways count as guessed", () => {
  const file = (date) => `ma khach,ngay,so tien\nK1,${date},500\n`;
  assert.equal(readOrders(file("2025-01-02")).report.guessedOrder, false);
  assert.equal(readOrders(file("03/04/2025")).report.guessedOrder, true);
  assert.equal(readOrders(file("25/04/2025")).report.guessedOrder, false);
});
