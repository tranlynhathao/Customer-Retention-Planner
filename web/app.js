import { median, trialSize } from "./lib/core.js";
import { guessColumns } from "./lib/parse.js";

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
let options = {};          // how the current file is to be read, where the owner has said
let ticket = 0;            // whatever was started before the latest file is ignored
const touched = new Set(); // which of the pre-filled numbers the owner has replaced
const struck = new Set();  // customers the owner has crossed out
let circled = new Set();   // customers whose ring is already drawn
const studyReady = fetch("data/study.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);

function run() {
  worker?.terminate();
  const mine = ticket;
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const started = performance.now();
  document.body.classList.add("busy");
  delete document.body.dataset.done;
  worker.onmessage = ({ data }) => {
    if (mine !== ticket) return;
    if (data.step) return void ($("status").textContent = `${data.step}…`);
    if (data.error) return fail(data.error, data.header, data.ask);
    state = data.result;
    state.seconds = (performance.now() - started) / 1000;
    show();
  };
  worker.onerror = (e) => mine === ticket && fail(`Trình duyệt không chạy được phần tính: ${e.message}`);
  worker.postMessage({ text, options, horizon: Number($("horizon").value) || null });
}

function fail(message, header = null, ask = null) {
  document.body.classList.remove("busy");
  $("results").hidden = true;
  $("problem").hidden = false;
  $("problem-title").textContent = ask ? "Cần bạn xác nhận cách đọc tệp" : "Chưa đọc được tệp";
  $("problem-text").textContent = message;
  $("status").textContent = "";
  $("examples").replaceChildren(...(ask?.examples ?? []).map((e) => el("li", { textContent: e })));
  $("choices").replaceChildren(...(ask?.choices ?? []).map((c) => el("button", {
    type: "button", className: "button", textContent: c.label, onclick: () => { Object.assign(options, c.set); ticket++; run(); },
  })));
  const form = $("columns");
  form.hidden = !header;
  if (header) fillReading(form, header, options.columns ?? guessColumns(header), options.order ?? "", options.decimal ?? "");
  document.body.dataset.done = "error";
}

function fillReading(form, header, at, order, decimal) {
  const pick = (label, name, list, value) => {
    const select = el("select", { name }, ...list.map(([v, t]) => el("option", { value: v, textContent: t })));
    select.value = String(value);
    return el("label", {}, label, select);
  };
  const cols = [["-1", "chọn cột"], ...header.map((h, i) => [String(i), h || `cột ${i + 1}`])];
  form.replaceChildren(
    pick("Cột mã khách", "customer", cols, at.customer), pick("Cột ngày", "date", cols, at.date), pick("Cột số tiền", "amount", cols, at.amount),
    pick("Thứ tự ngày", "order", [["", "tự nhận"], ["dmy", "ngày/tháng/năm"], ["mdy", "tháng/ngày/năm"]], order),
    pick("Phần lẻ của số tiền", "decimal", [["", "tự nhận"], [".", "sau dấu chấm"], [",", "sau dấu phẩy"], ["mixed", "xét từng số"]], decimal),
    el("button", { className: "button primary", textContent: "Đọc lại" }));
  form.dataset.was = JSON.stringify({ date: String(at.date), amount: String(at.amount), order: form.elements.order.value, decimal: form.elements.decimal.value });
}

/** Everything about the previous file is dropped, including the numbers typed for it. */
function newFile(sampleData) {
  ticket++;
  worker?.terminate();
  isSample = sampleData;
  state = null;
  text = null;
  options = {};
  touched.clear();
  struck.clear();
  circled = new Set();
  const f = $("plan").elements;
  f.save.value = 10;
  f.margin.value = 30;
  $("repeat").checked = false;
  $("horizon").value = "";
  $("results").hidden = true;
  $("problem").hidden = true;
  document.body.classList.remove("busy");
  delete document.body.dataset.done;
  return ticket;
}

async function open(file) {
  const mine = newFile(false);
  if (file.size > 80e6) return fail("Tệp lớn hơn 80 MB. Hãy xuất riêng ba cột mã khách, ngày, số tiền.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (mine !== ticket) return;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return fail("Đây là tệp Excel. Trong Excel chọn Lưu thành, loại CSV UTF-8, rồi thả lại.");
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
  text = new TextDecoder(encoding).decode(bytes);
  run();
}

async function sample() {
  const mine = newFile(true);
  $("status").textContent = "Tải dữ liệu mẫu (1 MB)…";
  const response = await fetch("data/mau-don-hang.csv").catch(() => null);
  const body = response?.ok ? await response.text() : null;
  if (mine !== ticket) return;
  if (body === null) return fail("Không tải được dữ liệu mẫu.");
  text = body;
  run();
}

/* ---------- reading the result ---------- */

function reasons(c) {
  const out = [];
  if (c.visits === 1) out.push(`Mới mua đúng một ngày, cách đây ${nf.format(c.recency)} ngày, chưa có thói quen mua`);
  else if (c.recency > 1.5 * c.gap) out.push(`${nf.format(c.recency)} ngày chưa mua, trong khi thường cứ ${nf.format(Math.max(c.gap, 1))} ngày mua một lần`);
  else out.push(`Đã mua ${nf.format(c.visits)} ngày, lần cuối cách đây ${nf.format(c.recency)} ngày`);
  const usual90 = (c.spend365 * 90) / Math.min(Math.max(c.tenure, 90), 365);
  if (c.tenure > 180 && usual90 > 0 && c.spend90 < 0.5 * usual90) out.push(c.spend90 > 0 ? "3 tháng gần đây chi chưa bằng nửa mức trung bình của họ" : "3 tháng gần đây không chi gì");
  if (c.refundShare > 0.2) out.push(`hay trả hàng (${pct(c.refundShare)} giá trị)`);
  return out.join("; ") + ".";
}

function planValues() {
  const f = $("plan").elements;
  const read = (name, max = Infinity) => Math.min(Math.max(Number(f[name].value) || 0, 0), max);
  return { calls: Math.max(1, Math.round(read("calls"))), cost: read("cost"), save: read("save", 100) / 100, margin: read("margin", 100) / 100 };
}

const gainOf = (c, p) => c.p * p.save * p.margin * c.value - p.cost;

const roll = () => ($("repeat").checked ? state.customers.filter((c) => c.visits >= 2) : state.customers);
const pool = () => roll().filter((c) => !struck.has(c.id));

const SPAN = 730; // the strips show two years
/** Purchases as solid bars, and the ones missed at the customer's own pace as empty bars. */
function rhythm(c) {
  const start = state.lastDay - SPAN + 1, x = (day) => ((day - start) / SPAN) * 1000;
  const last = c.days.at(-1), step = Math.max(c.gap, 1), missed = [];
  if (c.visits > 1 && step < 6 && last + step <= state.lastDay) missed.push([x(last + step), 1000 - x(last + step)]);  // too close to tell apart: one band
  else if (c.visits > 1) for (let d = last + step; d <= state.lastDay; d += step) missed.push([x(d), 8]);
  return `<svg class="rhythm" viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true"><path class="base" d="M0 38H1000"/>${
    c.days.filter((d) => d >= start).map((d) => `<rect x="${x(d).toFixed(1)}" y="3" width="7" height="35"/>`).join("")}${
    missed.map(([v, w]) => `<rect class="missed" x="${v.toFixed(1)}" y="7" width="${w.toFixed(1)}" height="30"/>`).join("")}</svg>`;
}

/** A ring drawn with a ballpoint, a little different each time. */
function ring(k) {
  const wob = (n) => ((k * 37 + n * 53) % 11) - 5;
  return `<svg class="ring" viewBox="0 0 200 80" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M${60 + wob(1)} ${12 + wob(2) / 2}C${130 + wob(3)} ${-4 + wob(4) / 2} ${198 + wob(5) / 3} 12 194 ${42 + wob(6)}S${120 + wob(7)} ${80 + wob(8) / 4} ${66 + wob(9)} 73S-4 ${54 + wob(10)} 7 ${32 + wob(11)}S${70 + wob(12)} 3 ${118 + wob(13)} ${9 + wob(14) / 2}"/></svg>`;
}

/** Order of calling for these settings: the expected gain is highest for the most money at risk. */
function renderPlan() {
  if (!state) return;
  const plan = planValues();
  const list = pool(), H = state.horizon;
  const chosen = list.slice(0, plan.calls);
  const total = chosen.reduce((s, c) => s + gainOf(c, plan), 0);
  const kept = chosen.reduce((s, c) => s + c.p * plan.save, 0);
  const worth = list.filter((c) => gainOf(c, plan) > 0).length;
  const atRisk = chosen.reduce((s, c) => s + c.p * c.value, 0);
  const waiting = ["cost", "save", "margin"].filter((n) => !touched.has(n));
  for (const n of ["cost", "save", "margin"]) $("plan").elements[n].parentElement.querySelector(".example").hidden = touched.has(n);
  $("examples-note").textContent = waiting.length
    ? "Ô ghi “số ví dụ” là số trang điền sẵn, không lấy từ tệp của bạn. Hãy thay bằng số thật của cửa hàng; chưa thay thì lãi lỗ ở đây chỉ để minh họa. Phép tính cũng coi cuộc gọi giữ được cùng một tỉ lệ ở mọi khách."
    : "Lãi lỗ tính theo số bạn nhập, và coi cuộc gọi giữ được cùng một tỉ lệ ở mọi khách.";
  const entry = (label, value, note, extra = "") => el("div", { className: extra }, el("dt", { textContent: label }), el("dd", { textContent: value }), el("small", { textContent: note }));
  $("money").replaceChildren(
    entry(total >= 0 ? "Lãi kỳ vọng" : "Lỗ kỳ vọng", money(total), `sau khi trừ ${money(chosen.length * plan.cost)} tiền gọi${waiting.length ? ", theo số ví dụ" : ""}`, total < 0 ? "first bad" : "first"),
    entry("Khách giữ thêm được", nf2.format(kept), `trong ${nf.format(chosen.length)} cuộc, nếu tỉ lệ giữ đúng`),
    entry("Doanh thu có nguy cơ mất", money(atRisk), `của nhóm được gọi, trong ${H} ngày`),
    entry("Gọi đến người thứ", nf.format(worth), "thì còn đáng tiền gọi"),
  );
  drawCurve(plan, worth);
  const notWorth = chosen.filter((c) => gainOf(c, plan) <= 0).length;
  $("list-title").textContent = notWorth
    ? `${nf.format(chosen.length)} khách đầu danh sách, trong đó ${nf.format(notWorth)} người không đáng gọi với các số này`
    : `${nf.format(chosen.length)} khách nên liên hệ`;
  $("value-note").textContent = `Xếp theo số tiền đang có nguy cơ mất (khả năng ngừng mua × chi năm qua quy ra ${H} ngày), nên khách lớn đứng trước dù khả năng đi của họ chưa phải cao nhất. Khách mới hơn một năm: tổng đã chi chia cho số ngày từ lần mua đầu (tính ít nhất ${H} ngày), rồi quy ra ${H} ngày; người mới mua một lần thì con số này chưa nói được gì về thói quen.`;
  $("guide").textContent = chosen.length ? `${chosen[0].id} – ${chosen.at(-1).id}` : "";
  drawList(chosen, plan);
  $("more").textContent = `Xem cả ${nf.format(chosen.length)} khách`;
  $("more").hidden = chosen.length <= 10;
  renderTrial(plan);
}

/** The directory: everyone to call is ringed, crossed-out names stay where they were, a few names follow. */
function drawList(chosen, plan) {
  const called = new Set(chosen.map((c) => c.id)), all = roll();
  const until = chosen.length ? all.indexOf(chosen.at(-1)) + 1 : 0;
  const columns = Math.max(1, Math.min(5, Math.floor($("list").clientWidth / 240)));
  const shown = all.slice(0, Math.min(200, Math.max(until, Math.min(all.length, Math.ceil((until + columns) / columns) * columns))));
  let fresh = 0, place = 0;
  const entries = shown.map((c, k) => {
    const gain = gainOf(c, plan), call = called.has(c.id), out = struck.has(c.id);
    const b = el("button", { type: "button", className: `entry${call ? " called" : ""}${out ? " out" : ""}${gain > 0 ? "" : " nogain"}` });
    b.setAttribute("aria-pressed", out);
    b.innerHTML = `<span class="who"><span class="id"><b></b>${call ? ring(k) : ""}</span><i></i><strong>${pct(c.p)}</strong></span>${rhythm(c)}<span class="why"></span><span class="gain"></span>`;
    b.querySelector("b").textContent = c.id;
    b.querySelector(".why").textContent = out ? "Bạn đã gạch tên. Bấm lần nữa để đưa trở lại." : reasons(c);
    if (!out) b.querySelector(".gain").append(
      el("span", {}, `Chi quy ra ${state.horizon} ngày `, el("b", { textContent: money(c.value) })),
      el("span", {}, `Lãi kỳ vọng${gain > 0 ? "" : ", không đáng gọi"} `, el("b", { textContent: money(gain) })));
    b.querySelector("strong").setAttribute("aria-label", `khả năng ngừng mua ${pct(c.p)}`);
    if (call) {
      b.dataset.place = place += 1;
      if (!circled.has(c.id)) b.querySelector(".ring").style.setProperty("--wait", `${Math.min(fresh++, 60) * 32}ms`), b.classList.add("fresh");
    }
    b.onclick = () => {
      struck[out ? "delete" : "add"](c.id);
      renderPlan();
      $("list").querySelectorAll(".entry")[k]?.focus({ preventScroll: true });
    };
    return b;
  });
  circled = called;
  const per = Math.ceil(entries.length / columns);
  $("list").replaceChildren(...Array.from({ length: columns }, (_, i) => el("div", { className: "column" }, ...entries.slice(i * per, (i + 1) * per))));
  if (until > 200) $("list").append(el("p", { className: "rest", textContent: `Còn ${nf.format(chosen.length - place)} khách nữa trong tệp tải về.` }));
}

/** The cautions an owner needs before acting on the list. */
function renderCaution(study) {
  const H = state.horizon, c = study.caution;
  $("as-of").textContent = `Danh sách tính đến ngày ${date(state.lastDay)} (ngày cuối trong tệp), không phải hôm nay. “Ngừng mua” nghĩa là không mua trong ${H} ngày sau ngày đó.`;
  const own = state.test.mean?.[state.test.chosen];
  const share = own ? state.test.folds.reduce((s, f) => s + f.gone / f.customers, 0) / state.test.folds.length : 0;
  const para = (bold, rest) => el("p", {}, el("b", { textContent: bold }), ` ${rest}`);
  $("caution").replaceChildren(
    para("Danh sách ưu tiên tiền, không ưu tiên số người.", `Ở lần thử cuối trên cửa hàng quà tặng mẫu, ${nf.format(c.first_100_stopped * 100)} trong 100 người đầu danh sách ngừng mua, còn chọn bừa là khoảng ${nf.format(c.stopped * 100)}.`
      + (own ? ` Thử lại trên tệp này, với mọi khách: ${nf.format(own.gone_among_calls * 100)} trong 100, chọn bừa khoảng ${nf.format(share * 100)}.` : "")),
    para("Xác suất đang hơi cao.", `Cũng ở lần thử đó, trang đoán trung bình ${pct(c.mean_probability)} khách sẽ ngừng mua, thật ra là ${pct(c.stopped)}. Vì vậy lãi kỳ vọng cũng nghiêng về phía cao.`));
}

function drawCurve(plan, worth) {
  const all = pool(), n = all.length;
  const holder = $("curve");
  if (!n) { $("curve-note").textContent = ""; return holder.replaceChildren(); }
  const sum = [0];
  for (const c of all) sum.push(sum[sum.length - 1] + gainOf(c, plan));
  const W = Math.max(260, holder.clientWidth), H = 170, L = 6, R = 10, T = 26, B = 22;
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
    <circle cx="${x(k)}" cy="${y(sum[k])}" r="7"/>
    <text x="${x(k) + dx}" y="12" text-anchor="${anchor}">bạn gọi ${nf.format(k)}: ${money(sum[k])}</text>
    <text x="${L}" y="${H - 6}">0 khách</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end">gọi hết ${nf.format(n)}: ${money(sum[n])}</text></svg>`;
  // drag along the curve to choose how many to call
  holder.onpointerdown = (e) => {
    const box = holder.getBoundingClientRect();
    const go = (ev) => {
      const calls = Math.round(((ev.clientX - box.left - L) / (W - L - R)) * n);
      $("plan").elements.calls.value = Math.min(n, Math.max(1, calls));
      renderPlan();
    };
    const stop = () => (removeEventListener("pointermove", go), removeEventListener("pointerup", stop), removeEventListener("pointercancel", stop));
    e.preventDefault();
    go(e);
    addEventListener("pointermove", go);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };
  $("curve-note").textContent = worth
    ? `Lãi cộng dồn cao nhất khi gọi ${nf.format(worth)} khách đầu danh sách; gọi thêm nữa thì mỗi cuộc tốn hơn thu. Kéo trên đường này để đổi số cuộc gọi.`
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
  box.replaceChildren(...found.map((g, i) => {
    const ad = el("article", { className: i ? "" : "lead-ad" },
      el("h3", { textContent: g.name }),
      el("p", { className: "big", textContent: `${nf.format(g.list.length)} khách · ${pct(g.spendShare)} doanh thu năm qua` }));
    ad.style.flexGrow = Math.max(1, Math.round(g.spendShare * 10));
    ad.insertAdjacentHTML("beforeend", months(g.list));
    ad.append(
      el("p", { textContent: `Một người điển hình: mua ${nf.format(g.v)} ngày, chi ${money(g.s)} trong năm qua, lần cuối ${nf.format(g.r)} ngày trước. Khả năng ngừng mua trung bình ${pct(g.risk)}.` }),
      el("p", { className: "advice", textContent: g.advice }));
    return ad;
  }));
}

/** Share of a group's customers who bought in each of the last 24 spells of 30 days. */
function months(list) {
  const count = new Array(24).fill(0);
  for (const c of list) for (const k of new Set(c.days.map((d) => 23 - Math.floor((state.lastDay - d) / 30)))) if (k >= 0) count[k]++;
  const top = Math.max(...count, 1);
  return `<svg class="months" viewBox="0 0 240 44" preserveAspectRatio="none" role="img" aria-label="Phần khách của nhóm có mua, từng 30 ngày trong hai năm; cao nhất ${pct(top / list.length)}">${
    count.map((v, k) => `<rect x="${k * 10 + 1}" y="${(43 - (v / top) * 42).toFixed(1)}" width="7" height="${((v / top) * 42 + 1).toFixed(1)}"/>`).join("")}</svg><small>Phần khách có mua, từng 30 ngày trong hai năm; cột cao nhất là ${pct(top / list.length)}.</small>`;
}

function renderTrust() {
  const { test, horizon } = state;
  const table = $("trust");
  if (!test.mean) {
    $("trust-lead").textContent = `Lịch sử đơn hàng còn ngắn (${nf.format(state.lastDay - state.firstDay + 1)} ngày), chưa đủ để thử lại trên quá khứ. Trang dùng ${METHOD.bgnbd}, cách không cần học từ quá khứ có nhãn. Hãy coi các xác suất là ước lượng chưa được kiểm trên cửa hàng của bạn.`;
    table.replaceChildren();
    $("hundred").replaceChildren();
    $("trust-note").textContent = "";
    return;
  }
  const best = test.mean[test.chosen];
  const share = test.folds.reduce((s, f) => s + f.gone / f.customers, 0) / test.folds.length;
  $("trust-lead").textContent = `Trang đã quay về ${test.folds.length} thời điểm trong quá khứ của chính tệp này, chỉ cho mỗi cách nhìn dữ liệu trước đó, rồi đếm ${horizon} ngày sau ai không mua (riêng con số ${horizon} ngày được chọn từ hai phần ba đầu của tệp). Trong 100 khách bị cách đang dùng (${METHOD[test.chosen]}) cho là dễ đi nhất, trung bình ${nf.format(best.gone_among_100 * 100)} người đã đi thật (chọn bừa thì được ${nf.format(share * 100)}). Danh sách gọi thì xếp theo tiền, nên trong 100 khách đầu danh sách chỉ ${nf.format(best.gone_among_calls * 100)} người đi thật: phần còn lại là khách lớn vẫn quay lại.`;
  const hundred = (label, v) => el("p", {}, el("b", { textContent: nf.format(v * 100) }), el("span", { textContent: label }), el("i", { style: `--n:${Math.round(v * 100)}%` }));
  $("hundred").replaceChildren(hundred("trong 100 khách trang cho là dễ đi nhất đã đi thật", best.gone_among_100), hundred("trong 100 khách chọn bừa đã đi", share));
  const titles = ["Cách chọn", "Xếp hạng đúng (PR-AUC)", "Sai số xác suất (Brier)", "Người đi thật trong 100 dễ đi nhất", "Người đi thật trong 100 cuộc gọi", "Tiền chạm tới bằng 100 cuộc"];
  const row = (cells, props = {}, tag = "td") => el("tr", props, ...cells.map((c, j) => {
    const node = el(tag, { textContent: c });
    if (tag === "td" && j) node.dataset.label = titles[j];
    return node;
  }));
  table.replaceChildren(
    el("thead", {}, row(titles, {}, "th")),
    el("tbody", {},
      ...Object.entries(test.mean).map(([m, v]) => row([METHOD[m] + (m === test.chosen ? " (đang dùng)" : ""), nf2.format(v.pr_auc), nf2.format(v.brier), nf.format(v.gone_among_100 * 100), nf.format(v.gone_among_calls * 100), money(v.money_at_100)], { className: m === test.chosen ? "used" : "" })),
      row(["Chỉ gọi khách chi nhiều nhất", "", "", "", "", money(test.baseline.biggest)]),
      row(["Chỉ gọi khách lâu chưa mua nhất", "", "", "", "", money(test.baseline.silent)])));
  $("trust-note").textContent = "PR-AUC càng cao càng tốt, Brier càng thấp càng tốt. Luật chọn: trong các cách có PR-AUC kém cách tốt nhất không quá 0,01, lấy cách có Brier thấp nhất. \"Tiền chạm tới\" là chi năm qua (quy ra một khoảng) của những người đã đi thật trong 100 người được gọi; chạm tới chưa phải là giữ được.";
}

function trialData(plan) {
  const all = pool();
  const worth = all.filter((c) => gainOf(c, plan) > 0);
  const everyone = worth.length < 2;
  const group = everyone ? all : worth;
  const keep = group.reduce((s, c) => s + 1 - c.p, 0) / (group.length || 1);
  return { group, everyone, worth: worth.length, keep, after: keep + plan.save * (1 - keep) };
}

function renderTrial(plan) {
  const { group, everyone, worth, keep, after } = trialData(plan);
  const n = trialSize(keep, after), H = state.horizon;
  const p = $("trial-size");
  $("half-call").textContent = `${nf.format(Math.ceil(group.length / 2))} khách`;
  $("half-not").textContent = `${nf.format(Math.floor(group.length / 2))} khách`;
  const who = everyone
    ? `Với các số này chỉ có ${nf.format(worth)} khách đáng gọi, nên phép tính và tệp chia nhóm lấy cả ${nf.format(group.length)} khách, kể cả khách không đáng gọi.`
    : `Phép thử lấy ${nf.format(group.length)} khách đáng gọi.`;
  const wait = ` Gọi xong, chờ đủ ${H} ngày kể từ ngày gọi rồi mới đếm ở cả hai nửa.`;
  if (!n) return void (p.textContent = `${who} Nhập tỉ lệ giữ được lớn hơn 0 để tính cần thử trên bao nhiêu khách.${wait}`);
  const weeks = Math.ceil(n / plan.calls);
  p.textContent = `${who} Nếu cuộc gọi thật sự giữ được ${pct(plan.save)} số người sắp đi, tỉ lệ còn mua sẽ tăng từ ${pct(keep)} lên ${pct(after)}. Để thấy được mức tăng đó (mức ý nghĩa 5%, khả năng phát hiện 80%) cần ${nf.format(n)} khách mỗi nửa, tức ${nf.format(n)} cuộc gọi, khoảng ${nf.format(weeks)} tuần với ${nf.format(plan.calls)} cuộc mỗi tuần. ` +
    (2 * n > group.length ? `Cần tổng cộng ${nf.format(2 * n)} khách nên một đợt sẽ không kết luận được.` : "Số khách đủ để thử.") + wait;
}

async function show() {
  const mine = ticket, study = await studyReady;
  if (mine !== ticket) return;
  if (!study) return fail("Trang chưa tải được số liệu kiểm chứng nên không hiện danh sách. Hãy tải lại trang rồi mở tệp lần nữa.");
  const r = state.report;
  document.body.classList.remove("busy");
  $("problem").hidden = true;
  $("results").hidden = false;
  $("status").textContent = `Xong trong ${nf2.format(state.seconds)} giây, tính trên máy bạn.`;
  const skipped = [[r.noCustomer, "thiếu mã khách"], [r.badDate, "ngày không đọc được"], [r.badAmount, "số tiền không đọc được"], [r.zero, "số tiền bằng 0"], [r.strayDropped, "ngày lạc, theo bạn chọn"]].filter(([n]) => n);
  let summary = `${isSample ? "Dữ liệu mẫu (cửa hàng quà tặng ở Anh, tiền là bảng Anh). " : ""}${nf.format(r.kept)} dòng từ ${date(state.firstDay)} đến ${date(state.lastDay)}, ${nf.format(state.allCustomers)} khách.`;
  if (r.refunds) summary += ` ${nf.format(r.refunds)} dòng trả hàng (số âm) được trừ vào doanh thu.`;
  if (skipped.length) summary += ` Bỏ qua: ${skipped.map(([n, why]) => `${nf.format(n)} dòng ${why}`).join(", ")}.`;
  $("summary").textContent = summary;

  const warnings = [];
  const unread = r.noCustomer + r.badDate + r.badAmount;
  if (unread >= 0.05 * r.read) warnings.push(`${nf.format(unread)} dòng trong ${nf.format(r.read)} không đọc được và không được tính, nên danh sách có thể sai. Ví dụ: ${r.examples.map((e) => `dòng ${e.line}: "${e.text}"`).join("; ")}.`);
  else if (unread) warnings.push(`${nf.format(unread)} dòng không đọc được, ví dụ dòng ${r.examples[0].line}: "${r.examples[0].text}".`);
  if (r.guessedOrder) warnings.push("Ngày nào trong tệp cũng đọc được theo hai thứ tự. Trang đang đọc là ngày/tháng/năm; nếu tệp viết tháng trước, hãy đổi ở mục “Trang đang đọc tệp thế nào?”.");
  if (r.stray && !r.strayDropped) warnings.push(`Đang giữ ${nf.format(r.stray)} dòng có ngày ở tương lai hoặc cách xa phần còn lại, theo bạn chọn.`);
  $("warnings").hidden = !warnings.length;
  $("warnings").replaceChildren(...warnings.map((w) => el("p", { textContent: w })));

  const col = (i) => r.header[i] || `cột ${i + 1}`;
  $("reading-note").textContent = `Mã khách lấy từ cột “${col(r.columns.customer)}”, ngày từ “${col(r.columns.date)}” (${r.order === "mdy" ? "tháng/ngày/năm" : "ngày/tháng/năm"}), số tiền từ “${col(r.columns.amount)}”. Dòng đầu đọc được: “${r.seen.date}” là ngày ${date(r.seen.day)}, “${r.seen.amount}” là ${money(r.seen.value)}.${r.guessedDecimal ? " Nhóm ba chữ số được hiểu là hàng nghìn." : ""}`;
  fillReading($("columns-now"), r.header, r.columns, r.order, r.decimal);

  if (!touched.has("cost")) $("plan").elements.cost.value = state.typicalAmount >= 10000 ? 5000 : 2;
  renderCaution(study);
  renderPlan();
  renderGroups();
  renderTrust();
  renderStudy(study);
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
  save("danh-sach-goi.csv", [["thu_tu", "ma_khach", "kha_nang_ngung_mua", `chi_nam_qua_quy_ra_${state.horizon}_ngay`, "lai_ky_vong", "vi_sao"],
    ...pool().slice(0, plan.calls).map((c, i) => [i + 1, c.id, c.p.toFixed(3), c.value.toFixed(0), gainOf(c, plan).toFixed(1), reasons(c)])]);
};

$("trial-download").onclick = () => {
  const { group } = trialData(planValues());
  let seed = 20240101;                       // fixed, so the same file is split the same way every time
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const order = group.map((c) => [random(), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  save("thu-nghiem-goi-khong-goi.csv", [["ma_khach", "nhom", "kha_nang_ngung_mua"], ...order.map((c, i) => [c.id, i % 2 ? "khong_goi" : "goi", c.p.toFixed(3)])]);
};

function renderStudy(study) {
  const sets = [["online_retail", "Quà tặng (Anh)"], ["cdnow", "Đĩa nhạc (Mỹ)"]];
  const n3 = new Intl.NumberFormat("vi-VN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const titles = sets.map(([k, label]) => `${label}, ${nf.format(study[k].customers)} khách`);
  const cell = (textContent, label) => { const td = el("td", { textContent }); if (label) td.dataset.label = label; return td; };
  $("study").replaceChildren(
    el("thead", {}, el("tr", {}, ...["Cách", ...titles].map((t) => el("th", { textContent: t })))),
    el("tbody", {}, ...Object.keys(METHOD).map((m) => el("tr", {}, cell(METHOD[m]), ...sets.map(([k], j) => {
      const { value, ci } = study[k].methods[m].pr_auc;
      return cell(`${n3.format(value)} (${n3.format(ci[0])}–${n3.format(ci[1])})`, titles[j]);
    })))));
}

/* ---------- wiring ---------- */

$("file").onchange = (e) => e.target.files[0] && open(e.target.files[0]).then(() => (e.target.value = ""));
$("sample").onclick = sample;
for (const type of ["dragover", "dragleave", "drop"]) document.addEventListener(type, (e) => {
  e.preventDefault();
  $("drop").classList.toggle("over", type === "dragover");
  if (type === "drop" && e.dataTransfer.files[0]) open(e.dataTransfer.files[0]);
});
for (const id of ["columns", "columns-now"]) $(id).onsubmit = (e) => {
  e.preventDefault();
  const f = e.target.elements, was = JSON.parse(e.target.dataset.was);
  // another column is read afresh, unless its reading was chosen at the same time
  if (f.date.value !== was.date && f.order.value === was.order) f.order.value = "";
  if (f.amount.value !== was.amount && f.decimal.value === was.decimal) f.decimal.value = "";
  // a different reading is a new question about the same file: what was chosen before is kept only if it is still on screen
  options = { columns: { customer: Number(f.customer.value), date: Number(f.date.value), amount: Number(f.amount.value) },
    order: f.order.value || null, decimal: f.decimal.value || null, outliers: options.outliers };
  ticket++;
  run();
};
$("more").onclick = () => { $("list").classList.add("all"); $("more").classList.add("done"); };
$("repeat").onchange = renderPlan;
$("plan").oninput = (e) => { touched.add(e.target.name); renderPlan(); };
$("plan").onsubmit = (e) => e.preventDefault();
$("horizon").onchange = () => { ticket++; run(); };
let wide = innerWidth;
addEventListener("resize", () => innerWidth !== wide && ((wide = innerWidth), renderPlan()));
sample();
