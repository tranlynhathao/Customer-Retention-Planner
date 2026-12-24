// Reading a shop owner's CSV: Vietnamese headers, day-first dates, dots and commas in money.
const plain = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z0-9]+/g, " ").trim();
const NAMES = {
  customer: ["ma khach", "ma khach hang", "khach hang", "khach", "makh", "ma kh", "customer id", "customerid", "customer", "so dien thoai", "sdt", "ten khach", "ten khach hang"],
  date: ["ngay", "ngay mua", "ngay ban", "ngay dat", "ngay dat hang", "ngay hoa don", "ngay tao", "thoi gian", "date", "order date", "invoicedate", "invoice date"],
  amount: ["so tien", "thanh tien", "tong tien", "doanh thu", "gia tri", "gia tri don", "tong cong", "amount", "total", "revenue", "monetary", "tien"],
};

export function splitCsv(text) {
  const head = text.slice(0, text.indexOf("\n") >>> 0);
  const delim = [",", ";", "\t", "|"].map((d) => [d, head.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = "", quoted = false, closed = false, line = 1, openedAt = 0;
  const broken = (at) => new TableError(`Tệp có dấu nháy kép (") không đóng đúng chỗ, bắt đầu ở dòng ${at}. Các dòng sau bị dính vào một ô nên trang dừng lại. Hãy sửa dòng đó rồi thả lại tệp.`);
  const endCell = () => { row.push(cell); cell = ""; closed = false; };
  const endRow = () => { endCell(); if (row.some((c) => c.trim() !== "")) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n" || (ch === "\r" && text[i + 1] !== "\n")) line++;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else {
        quoted = false; closed = true;
        // a cell holding whole table rows means an opening quote met a much later one
        if (cell.includes("\n") && cell.split("\n").slice(1).some((part) => part.split(delim).length >= (rows[0]?.length ?? 3))) throw broken(openedAt);
      }
    } else if (ch === '"' && cell === "" && !closed) { quoted = true; openedAt = line; }
    else if (ch === delim) endCell();
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") { i++; line++; } endRow(); }
    else if (closed) { if (ch.trim()) throw broken(openedAt); }
    else cell += ch;
  }
  if (quoted) throw broken(openedAt);
  endRow();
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

/** What one value says about the decimal mark: it proves one, or it is a lone group of three such as 125.000. */
function reading(raw) {
  const s = bare(raw).replace(/^[-(+]|\)$/g, "");
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) return { proves: lastDot > lastComma ? "." : "," };
  if (lastDot < 0 && lastComma < 0) return {};
  const mark = lastDot >= 0 ? "." : ",", other = mark === "." ? "," : ".", parts = s.split(mark);
  if (parts.length > 2) return { proves: other };                       // repeated: it groups thousands
  if (parts[1].length !== 3 || parts[0] === "0") return { proves: mark };
  return { group: mark };
}

/** Which of "." and "," is the decimal mark in this column, and the values that disagree if the column mixes two writings. */
export function decimalMark(values) {
  const proof = { ".": [], ",": [] }, group = { ".": [], ",": [] };
  for (const raw of values) {
    const r = reading(raw);
    if (r.proves) proof[r.proves].push(raw);
    else if (r.group) group[r.group].push(raw);
  }
  if (proof["."].length || proof[","].length) {
    const mark = proof["."].length >= proof[","].length ? "." : ",", other = mark === "." ? "," : ".";
    const against = [...proof[other], ...group[mark]];
    return { mark, guessed: false, conflict: against.length ? [...proof[mark].slice(0, 2), ...against.slice(0, 2)] : null };
  }
  if (group["."].length && group[","].length)  // 125.000 beside 125,000: either could be thousands
    return { mark: ",", guessed: false, conflict: [...group["."].slice(0, 2), ...group[","].slice(0, 2)] };
  // only groups of three, all written alike: read them as thousands, the usual writing of money in đồng
  const mark = group["."].length ? "," : ".";
  return { mark, guessed: group["."].length + group[","].length > 0, conflict: null };
}

/** mark: "." or ",", or "mixed" to decide value by value (a lone group of three is thousands). */
export function parseAmount(text, mark) {
  let s = bare(text);
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (mark === "mixed") {
    const r = reading(s);
    mark = r.proves ?? (r.group === "." ? "," : ".");
  }
  s = s.split(mark === "." ? "," : ".").join("").replace(",", ".");
  return /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(s) ? sign * Number(s) : null;
}

export class TableError extends Error {
  /** ask = { choices: [{ label, set }], examples: [] } when the page needs the owner to decide. */
  constructor(message, header = null, ask = null) { super(message); this.header = header; this.ask = ask; }
}

const show = (day) => new Date(day * 86400000).toISOString().slice(0, 10).split("-").reverse().join("/");

/** Days after today, and (in files of 20 lines or more) a few lines more than half a year away from all the rest. */
function strayDays(rows, today) {
  const count = new Map();
  for (const r of rows) count.set(r[1], (count.get(r[1]) ?? 0) + 1);
  const days = [...count.keys()].sort((a, b) => a - b);
  const stray = new Set(days.filter((d) => d > today));
  const clusters = [];
  for (const d of days.filter((d) => d <= today)) {
    const last = clusters[clusters.length - 1];
    if (last && d - last.end <= 180) { last.days.push(d); last.end = d; last.lines += count.get(d); }
    else clusters.push({ days: [d], end: d, lines: count.get(d) });
  }
  if (rows.length >= 20 && clusters.length > 1) {
    const biggest = Math.max(...clusters.map((c) => c.lines));
    for (const c of clusters) if (c.lines < biggest && c.lines <= Math.max(2, 0.005 * rows.length)) c.days.forEach((d) => stray.add(d));
  }
  return stray;
}

/**
 * text -> { rows: [customer, day, amount][], report }
 * Options left out are read from the file; where the file is ambiguous a TableError asks for them.
 */
export function readOrders(text, { columns = null, order = null, decimal = null, outliers = null, today = Math.floor(Date.now() / 86400000) + 1 } = {}) {
  const table = splitCsv(text.replace(/^\ufeff/, ""));
  if (table.length < 2) throw new TableError("Tệp không có dòng dữ liệu nào. Cần một dòng tiêu đề và ít nhất một đơn hàng.");
  const header = table[0].map((c) => c.trim());
  const at = columns ?? guessColumns(header);
  if (at.customer < 0 || at.date < 0 || at.amount < 0 || new Set([at.customer, at.date, at.amount]).size < 3)
    throw new TableError("Chưa nhận ra đủ ba cột mã khách, ngày và số tiền. Hãy chọn cột cho từng mục.", header);
  const body = table.slice(1);
  const line = (i) => `dòng ${i + 2}: ${body[i].join(" | ").slice(0, 80)}`;

  const dayOnly = [], monthOnly = [];
  let either = 0;
  body.forEach((r, i) => {
    const m = DMY.exec((r[at.date] ?? "").trim());
    if (m && +m[1] > 12 && +m[2] <= 12) dayOnly.push(i);
    if (m && +m[2] > 12 && +m[1] <= 12) monthOnly.push(i);
    if (m && +m[1] <= 12 && +m[2] <= 12 && +m[1] !== +m[2]) either++;
  });
  if (!order && dayOnly.length && monthOnly.length)
    throw new TableError(`Cột ngày lẫn hai thứ tự: ${dayOnly.length} dòng chỉ đọc được theo ngày/tháng/năm, ${monthOnly.length} dòng chỉ đọc được theo tháng/ngày/năm. Tốt nhất là xuất lại tệp. Nếu vẫn đọc, chọn một thứ tự; dòng không hợp sẽ bị bỏ, và ngày như 03/04 có thể bị hiểu sai.`, header, {
      choices: [{ label: "Đọc là ngày/tháng/năm", set: { order: "dmy" } }, { label: "Đọc là tháng/ngày/năm", set: { order: "mdy" } }],
      examples: [...dayOnly.slice(0, 2), ...monthOnly.slice(0, 2)].map(line),
    });
  const guessedOrder = !order && either > 0 && !dayOnly.length && !monthOnly.length;
  order ??= monthOnly.length && !dayOnly.length ? "mdy" : "dmy";

  const money = decimalMark(body.map((r) => r[at.amount] ?? ""));
  if (!decimal && money.conflict) {
    const shown = (mark) => money.conflict.map((v) => `"${v}" thành ${new Intl.NumberFormat("vi-VN").format(parseAmount(v, mark) ?? NaN)}`).join(", ");
    throw new TableError("Cột số tiền viết theo hai cách khác nhau, đọc sai là lệch một nghìn lần. Chọn cách đọc đúng.", header, {
      choices: [{ label: "Xét từng số: nhóm ba chữ số là hàng nghìn", set: { decimal: "mixed" } },
        { label: "Dấu chấm là phần lẻ", set: { decimal: "." } }, { label: "Dấu phẩy là phần lẻ", set: { decimal: "," } }],
      examples: [`Xét từng số: ${shown("mixed")}`, `Dấu chấm là phần lẻ: ${shown(".")}`, `Dấu phẩy là phần lẻ: ${shown(",")}`],
    });
  }
  const mark = decimal ?? money.mark;

  let rows = [], lines = [];
  const report = { read: body.length, kept: 0, noCustomer: 0, badDate: 0, badAmount: 0, zero: 0, refunds: 0, stray: 0, strayDropped: 0,
    columns: at, header, order, decimal: mark, guessedDecimal: !decimal && money.guessed, guessedOrder, seen: null, examples: [] };
  const skip = (kind, i) => {
    report[kind]++;
    if (report.examples.length < 3 && kind !== "zero") report.examples.push({ line: i + 2, text: body[i].join(" | ").slice(0, 80), kind });
  };
  body.forEach((r, i) => {
    const customer = (r[at.customer] ?? "").trim();
    if (!customer) return skip("noCustomer", i);
    const day = parseDate(r[at.date] ?? "", order === "mdy");
    if (day === null) return skip("badDate", i);
    const amount = parseAmount(r[at.amount] ?? "", mark);
    if (amount === null) return skip("badAmount", i);
    if (amount === 0) return skip("zero", i);
    report.seen ??= { date: r[at.date].trim(), day, amount: r[at.amount].trim(), value: amount };
    rows.push([customer, day, amount]);
    lines.push(i);
  });
  if (!rows.some((r) => r[2] > 0)) throw new TableError("Không đọc được đơn mua nào từ tệp. Kiểm tra lại cột ngày (ví dụ 31/12/2025) và cột số tiền.", header);
  if (report.badDate + report.badAmount > body.length / 2) throw new TableError("Hơn nửa số dòng có ngày hoặc số tiền không đọc được. Có thể đã chọn nhầm cột hoặc nhầm thứ tự ngày.", header);

  const stray = strayDays(rows, today);
  const odd = rows.map((r, k) => k).filter((k) => stray.has(rows[k][1]));
  report.stray = odd.length;
  if (odd.length && !outliers)
    throw new TableError(`${odd.length} dòng có ngày ở tương lai hoặc cách xa phần còn lại của tệp (ví dụ ${odd.slice(0, 3).map((k) => show(rows[k][1])).join(", ")}). Một ngày gõ sai năm đủ làm sai cả danh sách.`, header, {
      choices: [{ label: `Bỏ ${odd.length} dòng này`, set: { outliers: "drop" } }, { label: "Ngày đúng, giữ nguyên", set: { outliers: "keep" } }],
      examples: odd.slice(0, 3).map((k) => line(lines[k])),
    });
  if (outliers === "drop") {
    report.strayDropped = odd.length;
    rows = rows.filter((r) => !stray.has(r[1]));
    if (!rows.some((r) => r[2] > 0)) throw new TableError("Bỏ các dòng đó thì không còn đơn mua nào.", header);
  }
  report.kept = rows.length;
  report.refunds = rows.filter((r) => r[2] < 0).length;
  return { rows, report };
}
