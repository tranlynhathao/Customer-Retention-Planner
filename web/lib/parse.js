// Reading a shop owner's CSV: Vietnamese headers, day-first dates, dots and commas in money.
const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ").trim();
const NAMES = {
  customer: ["ma khach", "ma khach hang", "khach hang", "khach", "makh", "ma kh", "customer id", "customerid", "customer", "so dien thoai", "sdt", "ten khach", "ten khach hang"],
  date: ["ngay", "ngay mua", "ngay ban", "ngay dat", "ngay dat hang", "ngay hoa don", "ngay tao", "thoi gian", "date", "order date", "invoicedate", "invoice date"],
  amount: ["so tien", "thanh tien", "tong tien", "doanh thu", "gia tri", "gia tri don", "tong cong", "amount", "total", "revenue", "monetary"],
};

export function splitCsv(text) {
  const head = text.slice(0, text.indexOf("\n") >>> 0);
  const delim = [",", ";", "\t", "|"].map((d) => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

export function guessColumns(header) {
  const names = header.map(plain);
  const out = {};
  for (const [key, known] of Object.entries(NAMES)) {
    let at = -1;
    for (const want of known) if ((at = names.indexOf(want)) >= 0) break;
    out[key] = at;
  }
  return out;
}

const DMY = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?:[ T].*)?$/;
const YMD = /^(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})(?:[ T].*)?$/;

function dayNumber(y, m, d) {
  const t = Date.UTC(y, m - 1, d), back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d ? t / 86400000 : null;
}

export function parseDate(text, monthFirst = false) {
  const s = text.trim();
  let m = YMD.exec(s);
  if (m) return dayNumber(+m[1], +m[2], +m[3]);
  m = DMY.exec(s);
  if (!m) return null;
  const [day, month] = monthFirst ? [+m[2], +m[1]] : [+m[1], +m[2]];
  return dayNumber(m[3].length === 2 ? 2000 + +m[3] : +m[3], month, day);
}

const bare = (text) => text.trim().replace(/[\s\u00a0₫đ$£€']|vnd|vnđ/gi, "");

/** Which of "." and "," is the decimal mark in this column. */
export function decimalMark(values) {
  let dot = 0, comma = 0, ambiguous = 0;
  for (const raw of values) {
    const s = bare(raw).replace(/^[-(+]|\)$/g, "");
    const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
    if (lastDot >= 0 && lastComma >= 0) lastDot > lastComma ? dot++ : comma++;
    else if (lastDot >= 0 || lastComma >= 0) {
      const mark = lastDot >= 0 ? "." : ",", parts = s.split(mark);
      if (parts.length > 2) mark === "." ? comma++ : dot++;             // repeated: it groups thousands
      else if (parts[1].length !== 3 || parts[0] === "0") mark === "." ? dot++ : comma++;
      else ambiguous++;
    }
  }
  if (dot || comma) return { mark: dot >= comma ? "." : ",", guessed: false };
  // only groups of three such as 125.000: read them as thousands, the usual writing of money in đồng
  const sample = ambiguous ? bare(values.find((v) => /[.,]/.test(v))) : "";
  return { mark: sample.includes(".") ? "," : ".", guessed: ambiguous > 0 };
}

export function parseAmount(text, mark) {
  let s = bare(text);
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  s = s.split(mark === "." ? "," : ".").join("").replace(",", ".");
  return /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(s) ? sign * Number(s) : null;
}

export class TableError extends Error {
  constructor(message, header = null) { super(message); this.header = header; }
}

/** text -> { rows: [customer, day, amount][], report } */
export function readOrders(text, columns = null) {
  const table = splitCsv(text.replace(/^\ufeff/, ""));
  if (table.length < 2) throw new TableError("Tệp không có dòng dữ liệu nào. Cần một dòng tiêu đề và ít nhất một đơn hàng.");
  const header = table[0].map((c) => c.trim());
  const at = columns ?? guessColumns(header);
  if (at.customer < 0 || at.date < 0 || at.amount < 0 || new Set([at.customer, at.date, at.amount]).size < 3)
    throw new TableError("Chưa nhận ra đủ ba cột mã khách, ngày và số tiền. Hãy chọn cột cho từng mục.", header);
  const body = table.slice(1);
  const dates = body.map((r) => r[at.date] ?? "");
  let firstBig = 0, secondBig = 0;
  for (const d of dates) {
    const m = DMY.exec(d.trim());
    if (m) { if (+m[1] > 12) firstBig++; if (+m[2] > 12) secondBig++; }
  }
  const monthFirst = secondBig > 0 && firstBig === 0;
  const { mark, guessed } = decimalMark(body.map((r) => r[at.amount] ?? ""));
  const rows = [];
  const report = { read: body.length, kept: 0, noCustomer: 0, badDate: 0, badAmount: 0, zero: 0, refunds: 0, decimal: mark, guessedDecimal: guessed, monthFirst, examples: [] };
  const skip = (kind, line) => {
    report[kind]++;
    if (report.examples.length < 3 && kind !== "zero") report.examples.push({ line: line + 2, text: body[line].join(" | ").slice(0, 80), kind });
  };
  body.forEach((r, i) => {
    const customer = (r[at.customer] ?? "").trim();
    if (!customer) return skip("noCustomer", i);
    const day = parseDate(r[at.date] ?? "", monthFirst);
    if (day === null) return skip("badDate", i);
    const amount = parseAmount(r[at.amount] ?? "", mark);
    if (amount === null) return skip("badAmount", i);
    if (amount === 0) return skip("zero", i);
    if (amount < 0) report.refunds++;
    rows.push([customer, day, amount]);
  });
  report.kept = rows.length;
  if (!rows.some((r) => r[2] > 0)) throw new TableError("Không đọc được đơn mua nào từ tệp. Kiểm tra lại cột ngày (ví dụ 31/12/2025) và cột số tiền.", header);
  if (report.badDate + report.badAmount > body.length / 2) throw new TableError("Hơn nửa số dòng có ngày hoặc số tiền không đọc được. Có thể đã chọn nhầm cột.", header);
  return { rows, report };
}
