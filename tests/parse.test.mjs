import { test } from "node:test";
import assert from "node:assert/strict";
import { readOrders, parseAmount, decimalMark, parseDate } from "../web/lib/parse.js";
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
  assert.equal(readOrders("a,b,c\nx,1/1/2025,3\n", { customer: 0, date: 1, amount: 2 }).rows.length, 1);
  assert.throws(() => readOrders("ma_khach,ngay,so_tien\n"), /Không|không/);
  assert.throws(() => readOrders("ma_khach,ngay,so_tien\nA,hôm qua,5\nB,x,6\n"), /Không đọc được/);
});

test("bad lines are counted, not dropped silently", () => {
  const { report } = readOrders('ma_khach,ngay,so_tien\n,1/1/2025,5\nA,??,5\nA,1/1/2025,abc\nA,1/1/2025,0\n"A, B",1/1/2025,"1,000.5"\nC,2/1/2025,3\nD,3/1/2025,4\n');
  assert.deepEqual([report.noCustomer, report.badDate, report.badAmount, report.zero, report.kept], [1, 1, 1, 1, 3]);
});

test("a short history falls back to BG/NBD without a backtest", () => {
  const rows = Array.from({ length: 200 }, (_, i) => [`K${i % 50}`, 20000 + (i % 100), 10 + (i % 7)]);
  const out = analyse(rows);
  assert.equal(out.test.folds.length, 0);
  assert.equal(out.test.chosen, "bgnbd");
  assert.ok(out.customers.every((c) => c.p >= 0 && c.p <= 1));
});

test("trial size and average precision", () => {
  assert.equal(trialSize(0.5, 0.6), 388);
  assert.equal(trialSize(0.5, 0.5), null);
  assert.ok(Math.abs(averagePrecision([1, 0, 1, 0], [4, 3, 2, 1]) - (1 + 2 / 3) / 2) < 1e-12);
});
