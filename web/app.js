import { median, trialSize } from "./lib/core.js";

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const money = (v) => (Math.abs(v) < 100 ? new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 }).format(v) : nf.format(v));
const pct = (v) => (v > 0.99 && v < 1 ? "trên 99%" : v > 0 && v < 0.01 ? "dưới 1%" : `${nf.format(v * 100)}%`);
const date = (day) => new Date(day * 86400000).toLocaleDateString("vi-VN", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
const METHOD = { recency: "Lâu chưa mua", rfm: "RFM (gần đây, thường xuyên, chi nhiều)", bgnbd: "BG/NBD (nhịp mua)", logistic: "Hồi quy logistic", lightgbm: "LightGBM" };
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

let worker, text = null, state = null, isSample = false;

function run(columns = null) {
  worker?.terminate();
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const started = performance.now();
  document.body.classList.add("busy");
  delete document.body.dataset.done;
  worker.onmessage = ({ data }) => {
    if (data.step) return void ($("status").textContent = `${data.step}…`);
    document.body.classList.remove("busy");
    if (data.error) return fail(data.error, data.header);
    state = data.result;
    state.seconds = (performance.now() - started) / 1000;
    show();
  };
  worker.onerror = (e) => { document.body.classList.remove("busy"); fail(`Trình duyệt không chạy được phần tính: ${e.message}`); };
  worker.postMessage({ text, columns, horizon: Number($("horizon").value) || null });
}

function fail(message, header = null) {
  $("results").hidden = true;
  $("problem").hidden = false;
  $("problem-text").textContent = message;
  $("status").textContent = "";
  const form = $("columns");
  form.hidden = !header;
  if (header) for (const select of form.querySelectorAll("select")) {
    select.replaceChildren(el("option", { value: -1, textContent: "chọn cột" }), ...header.map((h, i) => el("option", { value: i, textContent: h || `cột ${i + 1}` })));
  }
  document.body.dataset.done = "error";
}

async function open(file) {
  isSample = false;
  if (file.size > 80e6) return fail("Tệp lớn hơn 80 MB. Hãy xuất riêng ba cột mã khách, ngày, số tiền.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return fail("Đây là tệp Excel. Trong Excel chọn Lưu thành, loại CSV UTF-8, rồi thả lại.");
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
  text = new TextDecoder(encoding).decode(bytes);
  $("horizon").value = "";
  state = null;
  run();
}

async function sample() {
  isSample = true;
  $("status").textContent = "Tải dữ liệu mẫu (1 MB)…";
  const response = await fetch("data/mau-don-hang.csv");
  if (!response.ok) return fail("Không tải được dữ liệu mẫu.");
  text = await response.text();
  $("horizon").value = "";
  state = null;
  run();
}

/* ---------- reading the result ---------- */

function reasons(c) {
  const out = [];
  if (c.visits === 1) out.push(`Mới mua đúng một ngày, cách đây ${nf.format(c.recency)} ngày`);
  else if (c.recency > 1.5 * c.gap) out.push(`${nf.format(c.recency)} ngày chưa mua, trong khi thường cứ ${nf.format(Math.max(c.gap, 1))} ngày mua một lần`);
  else out.push(`Đã mua ${nf.format(c.visits)} ngày, lần cuối cách đây ${nf.format(c.recency)} ngày`);
  const usual90 = (c.spend365 * 90) / Math.min(Math.max(c.tenure, 90), 365);
  if (c.tenure > 180 && usual90 > 0 && c.spend90 < 0.5 * usual90) out.push(c.spend90 > 0 ? "3 tháng gần đây chi chưa bằng nửa mức thường" : "3 tháng gần đây không chi gì");
  if (c.refundShare > 0.2) out.push(`hay trả hàng (${pct(c.refundShare)} giá trị)`);
  return out.join("; ") + ".";
}

function planValues() {
  const f = $("plan").elements;
  const read = (name, max = Infinity) => Math.min(Math.max(Number(f[name].value) || 0, 0), max);
  return { calls: Math.max(1, Math.round(read("calls"))), cost: read("cost"), save: read("save", 100) / 100, margin: read("margin", 100) / 100 };
}

const gainOf = (c, p) => c.p * p.save * p.margin * c.value - p.cost;

/** Order of calling for these settings: the expected gain is highest for the most money at risk. */
function renderPlan() {
  if (!state) return;
  const plan = planValues();
  const chosen = state.customers.slice(0, plan.calls);
  const total = chosen.reduce((s, c) => s + gainOf(c, plan), 0);
  const kept = chosen.reduce((s, c) => s + c.p * plan.save, 0);
  const worth = state.customers.filter((c) => gainOf(c, plan) > 0).length;
  const atRisk = chosen.reduce((s, c) => s + c.p * c.value, 0);
  const tile = (label, value, note, bad) => el("div", { className: bad ? "bad" : "" }, el("dt", { textContent: label }), el("dd", { textContent: value }), el("small", { textContent: note }));
  $("money").replaceChildren(
    tile(total >= 0 ? "Lãi kỳ vọng" : "Lỗ kỳ vọng", money(total), `sau khi trừ ${money(chosen.length * plan.cost)} tiền gọi`, total < 0),
    tile("Khách giữ thêm được", nf2.format(kept), `trong ${nf.format(chosen.length)} cuộc, nếu tỉ lệ giữ đúng`),
    tile("Doanh thu có nguy cơ mất", money(atRisk), `của nhóm được gọi, trong ${state.horizon} ngày`),
    tile("Gọi đến người thứ", nf.format(worth), "thì còn đáng tiền gọi"),
  );
  drawCurve(plan, worth);
  $("list-title").textContent = `${nf.format(chosen.length)} khách nên liên hệ`;
  const rows = chosen.slice(0, 200).map((c, i) => {
    const bar = el("span", { className: "bar" }, el("span", { style: `width:${c.p * 100}%` }));
    const cell = (label, node) => { const td = el("td", {}, node); td.dataset.label = label; return td; };
    const gain = gainOf(c, plan);
    return el("tr", { className: gain > 0 ? "" : "nogain" },
      cell("#", String(i + 1)), cell("Mã khách", el("b", { textContent: c.id })),
      cell("Khả năng ngừng mua", el("span", { className: "risk" }, bar, pct(c.p))),
      cell("Thường chi", `${money(c.value)} / ${state.horizon} ngày`), cell("Vì sao", reasons(c)),
      cell("Lãi kỳ vọng", gain > 0 ? money(gain) : `${money(gain)} (không đáng gọi)`));
  });
  if (chosen.length > 200) rows.push(el("tr", {}, el("td", { colSpan: 6, textContent: `Còn ${nf.format(chosen.length - 200)} khách nữa trong tệp tải về.` })));
  $("list").replaceChildren(...rows);
  $("more").textContent = `Xem cả ${nf.format(chosen.length)} khách`;
  $("more").hidden = chosen.length <= 10;
  renderTrial(plan);
}

function drawCurve(plan, worth) {
  const all = state.customers, n = all.length;
  const holder = $("curve");
  if (!n) return holder.replaceChildren();
  const sum = [0];
  for (const c of all) sum.push(sum[sum.length - 1] + gainOf(c, plan));
  const W = Math.max(300, holder.clientWidth), H = 190, L = 8, R = 8, T = 22, B = 22;
  const lo = Math.min(0, ...sum), hi = Math.max(0, ...sum), span = hi - lo || 1;
  const x = (i) => L + ((W - L - R) * i) / n, y = (v) => T + ((H - T - B) * (hi - v)) / span;
  const step = Math.max(1, Math.floor(n / 300));
  const points = [];
  for (let i = 0; i <= n; i += step) points.push(`${x(i).toFixed(1)},${y(sum[i]).toFixed(1)}`);
  points.push(`${x(n).toFixed(1)},${y(sum[n]).toFixed(1)}`);
  const k = Math.min(plan.calls, n), anchor = x(k) > W * 0.6 ? "end" : "start", dx = anchor === "end" ? -6 : 6;
  holder.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Lãi lỗ cộng dồn theo số khách được gọi">
    <line class="zero" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>
    <polyline points="${points.join(" ")}"/>
    <line class="mark" x1="${x(k)}" x2="${x(k)}" y1="${T - 6}" y2="${H - B}"/>
    <circle cx="${x(k)}" cy="${y(sum[k])}" r="4"/>
    <text x="${x(k) + dx}" y="12" text-anchor="${anchor}">bạn gọi ${nf.format(k)}: ${money(sum[k])}</text>
    <text x="${L}" y="${H - 6}">0 khách</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end">gọi hết ${nf.format(n)} khách: ${money(sum[n])}</text></svg>`;
  $("curve-note").textContent = worth
    ? `Lãi cộng dồn cao nhất khi gọi ${nf.format(worth)} khách đầu danh sách; gọi thêm nữa thì mỗi cuộc tốn hơn thu.`
    : "Với các số này, không cuộc gọi nào đáng tiền: chi phí cao hơn phần lãi kỳ vọng giữ được.";
}

function renderGroups() {
  const all = state.customers, H = state.horizon;
  const box = $("groups");
  const inactive = state.allCustomers - all.length;
  $("gone-long").textContent = inactive ? `Ngoài ra có ${nf.format(inactive)} khách đã hơn một năm không mua, không tính vào các nhóm và danh sách gọi.` : "";
  if (!all.length || all[0].group === null) return void box.replaceChildren(el("p", { textContent: "Chưa đủ 20 khách còn mua trong một năm qua để chia nhóm." }));
  const overall = { visits: median(all.map((c) => c.visits)), spend: median(all.map((c) => c.spend365)) };
  const totalSpend = all.reduce((s, c) => s + c.spend365, 0) || 1;
  const found = [...new Set(all.map((c) => c.group))].map((g) => {
    const list = all.filter((c) => c.group === g);
    const r = median(list.map((c) => c.recency)), v = median(list.map((c) => c.visits)), s = median(list.map((c) => c.spend365));
    const when = r <= H / 2 ? "Vừa mua" : r <= 1.5 * H ? "Đang nguội dần" : "Lâu chưa quay lại";
    const often = v >= Math.max(3, 2 * overall.visits) ? "mua rất đều" : v >= 2 ? "mua vài lần" : "mới mua một lần";
    const much = s >= 2 * overall.spend ? "chi lớn" : s >= overall.spend / 2 ? "chi vừa" : "chi ít";
    const advice = r <= H / 2 ? (much === "chi lớn" ? "Giữ quan hệ, ưu đãi riêng; không cần giảm giá để níu." : "Mời mua lần tiếp theo khi còn nhớ cửa hàng.")
      : much === "chi lớn" ? "Đáng gọi trực tiếp: mất một người là mất nhiều." : often === "mới mua một lần" ? "Nhắn tin hoặc thư rẻ tiền; gọi điện thường không bõ." : "Một lời nhắc đúng lúc, kèm hàng họ từng mua.";
    const spendShare = list.reduce((a, c) => a + c.spend365, 0) / totalSpend;
    return { list, r, v, s, name: `${when}, ${often}, ${much}`, advice, spendShare, risk: list.reduce((a, c) => a + c.p, 0) / list.length };
  }).sort((a, b) => b.spendShare - a.spendShare);
  box.replaceChildren(...found.map((g) => el("article", {},
    el("h3", { textContent: g.name }),
    el("p", { className: "big", textContent: `${nf.format(g.list.length)} khách · ${pct(g.spendShare)} doanh thu năm qua` }),
    el("p", { textContent: `Một người điển hình: mua ${nf.format(g.v)} ngày, chi ${money(g.s)} trong năm qua, lần cuối ${nf.format(g.r)} ngày trước. Khả năng ngừng mua trung bình ${pct(g.risk)}.` }),
    el("p", { className: "advice", textContent: g.advice }))));
}

function renderTrust() {
  const { test, horizon } = state;
  const table = $("trust");
  if (!test.mean) {
    $("trust-lead").textContent = `Lịch sử đơn hàng còn ngắn (${nf.format(state.lastDay - state.firstDay + 1)} ngày), chưa đủ để thử lại trên quá khứ. Trang dùng ${METHOD.bgnbd}, cách không cần học từ quá khứ có nhãn. Hãy coi các xác suất là ước lượng chưa được kiểm trên cửa hàng của bạn.`;
    table.replaceChildren();
    $("trust-note").textContent = "";
    return;
  }
  const best = test.mean[test.chosen];
  const share = test.folds.reduce((s, f) => s + f.gone / f.customers, 0) / test.folds.length;
  $("trust-lead").textContent = `Trang đã quay về ${test.folds.length} thời điểm trong quá khứ của chính tệp này, chỉ cho mỗi cách nhìn dữ liệu trước đó, rồi đếm ${horizon} ngày sau ai không mua. Trong 100 khách bị cách đang dùng (${METHOD[test.chosen]}) cho là dễ đi nhất, trung bình ${nf.format(best.gone_among_100 * 100)} người đã đi thật (chọn bừa thì được ${nf.format(share * 100)}). Danh sách gọi thì xếp theo tiền, nên trong 100 khách đầu danh sách chỉ ${nf.format(best.gone_among_calls * 100)} người đi thật: phần còn lại là khách lớn vẫn quay lại.`;
  const row = (cells, props = {}, tag = "td") => el("tr", props, ...cells.map((c) => el(tag, { textContent: c })));
  table.replaceChildren(
    el("thead", {}, row(["Cách chọn", "Xếp hạng đúng (PR-AUC)", "Sai số xác suất (Brier)", "Người đi thật trong 100 dễ đi nhất", "Người đi thật trong 100 cuộc gọi", "Tiền chạm tới bằng 100 cuộc"], {}, "th")),
    el("tbody", {},
      ...Object.entries(test.mean).map(([m, v]) => row([METHOD[m] + (m === test.chosen ? " (đang dùng)" : ""), nf2.format(v.pr_auc), nf2.format(v.brier), nf.format(v.gone_among_100 * 100), nf.format(v.gone_among_calls * 100), money(v.money_at_100)], { className: m === test.chosen ? "used" : "" })),
      row(["Chỉ gọi khách chi nhiều nhất", "", "", "", "", money(test.baseline.biggest)]),
      row(["Chỉ gọi khách lâu chưa mua nhất", "", "", "", "", money(test.baseline.silent)])));
  $("trust-note").textContent = "PR-AUC càng cao càng tốt, Brier càng thấp càng tốt. Luật chọn: trong các cách có PR-AUC kém cách tốt nhất không quá 0,01, lấy cách có Brier thấp nhất. \"Tiền chạm tới\" là mức thường chi của những người đã đi thật trong 100 người được gọi; chạm tới chưa phải là giữ được.";
}

function trialData(plan) {
  const worth = state.customers.filter((c) => gainOf(c, plan) > 0);
  const pool = worth.length >= 2 ? worth : state.customers;
  const keep = pool.reduce((s, c) => s + 1 - c.p, 0) / (pool.length || 1);
  return { pool, keep, after: keep + plan.save * (1 - keep) };
}

function renderTrial(plan) {
  const { pool, keep, after } = trialData(plan);
  const n = trialSize(keep, after);
  const p = $("trial-size");
  if (!n) return void (p.textContent = "Nhập tỉ lệ giữ được lớn hơn 0 để tính cần thử trên bao nhiêu khách.");
  const weeks = Math.ceil(n / plan.calls);
  p.textContent = `Nếu cuộc gọi thật sự giữ được ${pct(plan.save)} số người sắp đi, tỉ lệ còn mua sẽ tăng từ ${pct(keep)} lên ${pct(after)}. Để thấy được mức tăng đó (mức ý nghĩa 5%, khả năng phát hiện 80%) cần ${nf.format(n)} khách mỗi nửa, tức ${nf.format(n)} cuộc gọi, khoảng ${nf.format(weeks)} tuần với ${nf.format(plan.calls)} cuộc mỗi tuần. ` +
    (2 * n > pool.length ? `Bạn hiện có ${nf.format(pool.length)} khách đáng gọi, chưa đủ ${nf.format(2 * n)}: kết quả một đợt sẽ không kết luận được.` : `Bạn có ${nf.format(pool.length)} khách đáng gọi, đủ để thử.`);
}

function show() {
  const r = state.report;
  $("problem").hidden = true;
  $("results").hidden = false;
  $("status").textContent = `Xong trong ${nf2.format(state.seconds)} giây, tính trên máy bạn.`;
  const skipped = [[r.noCustomer, "thiếu mã khách"], [r.badDate, "ngày không đọc được"], [r.badAmount, "số tiền không đọc được"], [r.zero, "số tiền bằng 0"]].filter(([n]) => n);
  let summary = `${isSample ? "Dữ liệu mẫu (cửa hàng quà tặng ở Anh, tiền là bảng Anh). " : ""}${nf.format(r.kept)} dòng từ ${date(state.firstDay)} đến ${date(state.lastDay)}, ${nf.format(state.allCustomers)} khách.`;
  if (r.refunds) summary += ` ${nf.format(r.refunds)} dòng trả hàng (số âm) được trừ vào doanh thu.`;
  if (skipped.length) summary += ` Bỏ qua: ${skipped.map(([n, why]) => `${nf.format(n)} dòng ${why}`).join(", ")}.`;
  if (r.examples.length) summary += ` Ví dụ dòng ${r.examples.map((e) => `${e.line}: "${e.text}"`).join("; ")}.`;
  if (r.monthFirst) summary += " Ngày trong tệp được đọc theo kiểu tháng/ngày/năm.";
  if (r.guessedDecimal) summary += ` Số như 125${r.decimal === "," ? "." : ","}000 được đọc là một trăm hai mươi lăm nghìn.`;
  $("summary").textContent = summary;
  if (!$("plan").dataset.touched) $("plan").elements.cost.value = state.typicalAmount >= 10000 ? 5000 : 2;
  renderPlan();
  renderGroups();
  renderTrust();
  document.body.dataset.done = "ok";
  window.shopResult = state;
}

/* ---------- downloads ---------- */

const quote = (v) => { const s = String(v); return /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `"'${s.replaceAll('"', '""')}"` : /[",\n;]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };

function save(name, rows) {
  const blob = new Blob(["\ufeff" + rows.map((r) => r.map(quote).join(",")).join("\r\n")], { type: "text/csv" });
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$("download").onclick = () => {
  const plan = planValues();
  save("danh-sach-goi.csv", [["thu_tu", "ma_khach", "kha_nang_ngung_mua", "thuong_chi", "lai_ky_vong", "vi_sao"],
    ...state.customers.slice(0, plan.calls).map((c, i) => [i + 1, c.id, c.p.toFixed(3), c.value.toFixed(0), gainOf(c, plan).toFixed(1), reasons(c)])]);
};

$("trial-download").onclick = () => {
  const { pool } = trialData(planValues());
  let seed = 20240101;                       // fixed, so the same file is split the same way every time
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const order = pool.map((c) => [random(), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  save("thu-nghiem-goi-khong-goi.csv", [["ma_khach", "nhom", "kha_nang_ngung_mua"], ...order.map((c, i) => [c.id, i % 2 ? "khong_goi" : "goi", c.p.toFixed(3)])]);
};

async function renderStudy() {
  const study = await (await fetch("data/study.json")).json();
  const sets = [["online_retail", "Quà tặng (Anh)"], ["cdnow", "Đĩa nhạc (Mỹ)"]];
  const row = (cells, tag = "td") => el("tr", {}, ...cells.map((c) => el(tag, { textContent: c })));
  $("study").replaceChildren(
    el("thead", {}, row(["Cách", ...sets.map(([k, label]) => `${label}, ${nf.format(study[k].customers)} khách`)], "th")),
    el("tbody", {}, ...Object.keys(METHOD).map((m) => row([METHOD[m], ...sets.map(([k]) => new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(study[k].methods[m].pr_auc.value))]))));
}

/* ---------- wiring ---------- */

$("file").onchange = (e) => e.target.files[0] && open(e.target.files[0]).then(() => (e.target.value = ""));
$("sample").onclick = sample;
for (const type of ["dragover", "dragleave", "drop"]) document.addEventListener(type, (e) => {
  e.preventDefault();
  $("drop").classList.toggle("over", type === "dragover");
  if (type === "drop" && e.dataTransfer.files[0]) open(e.dataTransfer.files[0]);
});
$("columns").onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements;
  run({ customer: Number(f.customer.value), date: Number(f.date.value), amount: Number(f.amount.value) });
};
$("more").onclick = () => { document.querySelector(".calls").classList.add("all"); $("more").classList.add("done"); };
$("plan").oninput = () => { $("plan").dataset.touched = "1"; renderPlan(); };
$("plan").onsubmit = (e) => e.preventDefault();
$("horizon").onchange = () => run();
addEventListener("resize", () => state && drawCurve(planValues(), state.customers.filter((c) => gainOf(c, planValues()) > 0).length));
renderStudy();
sample();
