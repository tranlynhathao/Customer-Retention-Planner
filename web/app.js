import { median, MIN_CUSTOMERS, MIN_DAYS, trialSize } from "./lib/core.js";
import { guessColumns } from "./lib/parse.js";

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const money = (v) => (Math.abs(v) < 100 ? new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(v) : nf.format(v));
const pct = (v) => (v > 0.99 && v < 1 ? "over 99%" : v > 0 && v < 0.01 ? "under 1%" : `${nf.format(v * 100)}%`);
const date = (day) => new Date(day * 86400000).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
/** "1 customer", "2,500 customers" */
const count = (n, one, many = `${one}s`) => `${nf.format(n)} ${n === 1 ? one : many}`;
const METHOD = { recency: "Longest silence", rfm: "RFM (recency, frequency, money)", bgnbd: "BG/NBD (buying rhythm)", logistic: "Logistic regression", lightgbm: "LightGBM" };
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
let picked = null;         // the customer whose history is open
const narrow = matchMedia("(max-width: 67.9375rem)"), phone = matchMedia("(max-width: 47.9375rem)");
const PAGE = narrow.matches ? 35 : 120;
let shown = PAGE;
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
  worker.onerror = (e) => mine === ticket && fail(`The browser could not run the calculation: ${e.message}`);
  worker.postMessage({ text, options, horizon: Number($("horizon").value) || null });
}

function fail(message, header = null, ask = null) {
  document.body.classList.remove("busy");
  $("results").hidden = true;
  $("problem").hidden = false;
  $("problem-title").textContent = ask ? "How should this file be read?" : "The file could not be read";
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
  const cols = [["-1", "choose a column"], ...header.map((h, i) => [String(i), h || `column ${i + 1}`])];
  form.replaceChildren(
    pick("Customer column", "customer", cols, at.customer), pick("Date column", "date", cols, at.date), pick("Amount column", "amount", cols, at.amount),
    pick("Date order", "order", [["", "work it out"], ["dmy", "day/month/year"], ["mdy", "month/day/year"]], order),
    pick("Decimals in amounts", "decimal", [["", "work it out"], [".", "after a point"], [",", "after a comma"], ["mixed", "decide for each number"]], decimal),
    el("button", { className: "button primary", textContent: "Read again" }));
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
  picked = null;
  shown = PAGE;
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
  if (file.size > 80e6) return fail("The file is larger than 80 MB. Export only the three columns customer, date and amount.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (mine !== ticket) return;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return fail("This is an Excel file. In Excel choose Save As, CSV UTF-8, and drop that file here.");
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
  text = new TextDecoder(encoding).decode(bytes);
  run();
}

async function sample() {
  const mine = newFile(true);
  $("status").textContent = "Loading the sample shop (1 MB)…";
  const response = await fetch("data/sample-orders.csv").catch(() => null);
  const body = response?.ok ? await response.text() : null;
  if (mine !== ticket) return;
  if (body === null) return fail("The sample shop did not load.");
  text = body;
  run();
}

/* ---------- reading the result ---------- */

/** Days between a last purchase and the last day in the file; the model itself counts from the day after. */
const silence = (recency) => recency - 1;
const ago = (recency) => (silence(recency) ? `${count(silence(recency), "day")} ago` : "on the last day of the file");

function reasons(c) {
  const out = [];
  if (c.visits === 1) out.push(`Bought on one day only, ${ago(c.recency)}; no buying habit yet`);
  else if (c.recency > 1.5 * c.gap) out.push(`Silent for ${count(silence(c.recency), "day")}, yet usually buys every ${Math.round(Math.max(c.gap, 1)) === 1 ? "day" : `${nf.format(c.gap)} days`}`);
  else out.push(`Bought on ${count(c.visits, "day")}, most recently ${ago(c.recency)}`);
  const usual90 = (c.spend365 * 90) / Math.min(Math.max(c.tenure, 90), 365);
  if (c.tenure > 180 && usual90 > 0 && c.spend90 < 0.5 * usual90) out.push(c.spend90 > 0 ? "spent less than half their usual in the last 3 months" : "spent nothing in the last 3 months");
  if (c.refundShare > 0.2) out.push(`often returns goods (${pct(c.refundShare)} of the value)`);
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
/** The start of each year inside the strips, as a share of their width. */
function years() {
  const start = state.lastDay - SPAN + 1, out = [];
  for (let y = new Date(start * 86400000).getUTCFullYear(); ; y++) {
    const at = (Date.UTC(y, 0, 1) / 86400000 - start) / SPAN;
    if (at > 0.97) return out;
    if (at >= 0) out.push([y, at]);
  }
}
const axis = () => years().map(([y, at]) => el("span", { textContent: y, style: `left:${(at * 100).toFixed(2)}%` }));

/** Purchases as solid bars, and the ones missed at the customer's own pace as empty bars. */
function rhythm(c) {
  const start = state.lastDay - SPAN + 1, x = (day) => Math.min(((day - start) / SPAN) * 1000, 993);
  const last = c.days.at(-1), step = Math.max(c.gap, 1), missed = [];
  if (c.visits > 1 && step < 6 && last + step <= state.lastDay) missed.push([x(last + step), 1000 - x(last + step)]);  // too close to tell apart: one band
  else if (c.visits > 1) for (let d = last + step; d <= state.lastDay; d += step) missed.push([x(d), 8]);
  return `<svg class="rhythm" viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true"><path class="base" d="M0 38H1000"/>${
    c.days.filter((d) => d >= start).map((d) => `<rect x="${x(d).toFixed(1)}" y="3" width="7" height="35"/>`).join("")}${
    missed.map(([v, w]) => `<rect class="missed" x="${v.toFixed(1)}" y="7" width="${w.toFixed(1)}" height="30"/>`).join("")}</svg>`;
}

/** Order of calling for these settings: the expected gain is highest for the most money at risk. */
function renderPlan() {
  if (!state) return;
  const plan = planValues();
  for (const id of ["download", "trial-download"]) $(id).disabled = state.thin;
  if (state.thin) return renderThin(plan);
  $("curve").parentElement.hidden = false;
  const list = pool(), H = state.horizon;
  const chosen = list.slice(0, plan.calls);
  const total = chosen.reduce((s, c) => s + gainOf(c, plan), 0);
  const kept = chosen.reduce((s, c) => s + c.p * plan.save, 0);
  const worth = list.filter((c) => gainOf(c, plan) > 0).length;
  const atRisk = chosen.reduce((s, c) => s + c.p * c.value, 0);
  const waiting = ["cost", "save", "margin"].filter((n) => !touched.has(n));
  for (const n of ["cost", "save", "margin"]) $("plan").elements[n].parentElement.querySelector(".example").hidden = touched.has(n);
  $("examples-note").textContent = waiting.length
    ? "Numbers marked “example” were filled in by the page. Put in your shop's own; until then the profit only illustrates. It also assumes that a call wins back the same share of every kind of customer."
    : "The profit assumes that a call wins back the same share of every kind of customer.";
  const entry = (label, value, note, extra = "") => el("div", { className: extra }, el("dt", { textContent: label }), el("dd", {}, value, ...(note ? [el("small", { textContent: note })] : [])));
  $("money").replaceChildren(
    entry(total >= 0 ? "Expected profit" : "Expected loss", money(total), `after ${money(chosen.length * plan.cost)} for the calls${waiting.length ? ", with example numbers" : ""}`, total < 0 ? "first bad" : "first"),
    entry("Customers won back", nf2.format(kept), "if the rate is right"),
    entry("Sales at risk", money(atRisk), `over ${H} days`),
  );
  drawCurve(plan, worth);
  const notWorth = chosen.filter((c) => gainOf(c, plan) <= 0).length;
  $("list-title").textContent = notWorth
    ? `The first ${count(chosen.length, "customer")}, ${nf.format(notWorth)} of them not worth a call with these numbers`
    : `${count(chosen.length, "customer")} to call`;
  $("value-note").textContent = `Ordered by the money at risk (chance of leaving × last year's spending scaled to ${H} days), so big customers come first even when others are more likely to leave. For customers of less than a year, the total is divided by the days since the first purchase (at least ${H}) and scaled to ${H} days; for someone who bought once, this number says nothing about habit yet.`;
  $("th-spend").textContent = `Spending, ${H} days`;
  $("years").replaceChildren(...axis());
  drawList(chosen, plan);
  renderTrial(plan);
}

/** Too few customers or days for a chance that means anything: the page shows what it read and nothing it would have to guess. */
function renderThin(plan) {
  $("money").replaceChildren(el("div", { className: "first" }, el("dt", { textContent: "Expected profit" }), el("dd", {}, "–", el("small", { textContent: "too little data to say" }))));
  $("curve").parentElement.hidden = true;
  $("examples-note").textContent = "";
  $("list-title").textContent = `${count(state.customers.length, "customer")} read, no call list`;
  $("value-note").textContent = "Ordered by last year's spending.";
  $("th-spend").textContent = `Spending, ${state.horizon} days`;
  $("years").replaceChildren(...axis());
  drawList([], plan);
  $("half-call").textContent = $("half-not").textContent = "–";
  $("trial-size").textContent = "There is too little data to plan a test.";
}

/** Everyone in the order of calling: a tick means on this week's list, a line marks where the calls run out. */
function drawList(chosen, plan) {
  const called = new Set(chosen.map((c) => c.id)), all = roll();
  const until = chosen.length ? all.indexOf(chosen.at(-1)) + 1 : 0;
  const held = $("list").contains(document.activeElement) ? [document.activeElement.type, document.activeElement.closest("tr").dataset.id] : null;
  if (!all.some((c) => c.id === picked)) picked = all[0]?.id ?? null;
  let place = 0;
  const rows = [];
  all.slice(0, shown).forEach((c, k) => {
    if (k === until && k && !state.thin) rows.push(el("tr", { className: "cut" }, el("td", { colSpan: phone.matches ? 5 : 8, textContent: `Not called this week with ${count(plan.calls, "call")}. Next in line:` })));
    const gain = gainOf(c, plan), call = called.has(c.id), out = struck.has(c.id);
    const tick = el("input", { type: "checkbox", checked: call });
    tick.setAttribute("aria-label", out ? `Put ${c.id} back on the list` : call ? `Leave ${c.id} out this week` : `${c.id} is not on this week's list`);
    tick.disabled = state.thin || (!call && !out);
    tick.onchange = () => leaveOut(c.id, !out);
    const name = el("button", { type: "button", textContent: c.id });
    const cell = (className, ...inside) => el("td", { className }, ...inside);
    const row = el("tr", { className: `${call ? "called" : ""}${out ? " out" : ""}${gain > 0 || state.thin ? "" : " nogain"}` },
      cell("tick", el("label", {}, tick)), cell("num rank", call ? String(place += 1) : ""), cell("id", name), cell("strip"),
      cell("num last", silence(c.recency) ? `${count(silence(c.recency), "day")} ago` : "that day"), cell("num", state.thin ? "–" : pct(c.p)), cell("num spend", money(c.value)), cell("num", state.thin ? "–" : money(gain)));
    row.querySelector(".strip").innerHTML = rhythm(c);
    row.dataset.id = c.id;
    row.onclick = (e) => { if (!e.target.closest(".tick")) pick(c.id, true); };
    rows.push(row);
  });
  $("list").tBodies[0].replaceChildren(...rows);
  $("more").hidden = all.length <= shown;
  $("more").textContent = `Show more of ${count(all.length, "customer")}`;
  if (held) [...$("list").tBodies[0].rows].find((r) => r.dataset.id === held[1])?.querySelector(held[0] === "checkbox" ? "input" : "button")?.focus({ preventScroll: true });
  pick(picked);
}

function leaveOut(id, out) {
  struck[out ? "add" : "delete"](id);
  renderPlan();
}

/** One customer's history and figures, beside the list. */
function pick(id, asked = false) {
  picked = id;
  for (const r of $("list").tBodies[0].rows) {
    r.classList.toggle("on", r.dataset.id === id);
    r.querySelector(".id button")?.setAttribute("aria-current", String(r.dataset.id === id));
  }
  const c = roll().find((x) => x.id === id), box = $("customer");
  if (!c) return void box.replaceChildren(el("h2", { id: "customer-name", textContent: "No customer to show" }));
  const plan = planValues(), out = struck.has(id), gain = gainOf(c, plan);
  const facts = [...(state.thin ? [] : [["Chance of leaving", pct(c.p), "lead"], [gain > 0 ? "Expected profit of a call" : "Expected loss of a call", money(gain), "lead"]]), [`Spending per ${state.horizon} days`, money(c.value)],
    ["Spent in the last year", money(c.spend365)], ["Spent in the last 90 days", money(c.spend90)], ["Days with a purchase", nf.format(c.visits)],
    ...(c.visits > 1 ? [["Usually buys every", Math.round(Math.max(c.gap, 1)) === 1 ? "day" : `${nf.format(c.gap)} days`]] : []), ["Last bought", date(state.cutoff - c.recency)]];
  const history = el("div", { className: "history" });
  history.innerHTML = rhythm(c);
  history.append(el("div", { className: "axis", ariaHidden: "true" }, ...axis()));
  box.replaceChildren(
    el("div", { className: "who" }, el("h2", { id: "customer-name", textContent: `Customer ${c.id}` }),
      ...(state.thin ? [] : [el("button", { type: "button", textContent: out ? "Put back" : "Leave out this week", onclick: () => { leaveOut(id, !out); box.querySelector("button").focus(); } })])),
    el("p", { className: "why", textContent: reasons(c) }), history,
    el("dl", { className: "facts" }, ...facts.flatMap(([label, value, lead = ""]) => [el("dt", { textContent: label, className: lead }), el("dd", { textContent: value, className: lead })])));
  if (asked && narrow.matches) document.querySelector(".customer-pane").scrollIntoView();
}

/** The cautions an owner needs before acting on the list. */
function renderCaution(study) {
  const H = state.horizon, c = study.caution;
  $("as-of").textContent = `As of ${date(state.lastDay)}, the last day in the file, not today. Leaving: no purchase in the ${H} days after it.`;
  if (state.thin) return void $("caution").replaceChildren(el("p", { textContent: "The chances of leaving are left out. On short and small copies of the sample shop, the order the page gave was often no better than chance." }));
  const own = state.test.mean?.[state.test.chosen];
  const share = own ? state.test.folds.reduce((s, f) => s + f.gone / f.customers, 0) / state.test.folds.length : 0;
  const met = own?.money_at_100, big = state.test.baseline?.biggest;
  const para = (bold, rest) => el("p", {}, el("b", { textContent: bold }), ` ${rest}`);
  $("caution").replaceChildren(
    para("The list puts money first, not the number of people.", (own ? `Replayed on this file's own past, 100 calls met ${money(met)} of spending by customers who really left; calling the 100 biggest spenders met ${money(big)}. ` : "") + `Counted by heads it looks worse, because big customers often come back: in the final test on the sample gift shop, ${nf.format(c.first_100_stopped * 100)} of the first 100 on the list stopped buying; picking at random gives about ${nf.format(c.stopped * 100)}.`
      + (own ? ` Replayed on this file, with every customer: ${nf.format(own.gone_among_calls * 100)} of 100, at random about ${nf.format(share * 100)}.` : "")),
    para("The chances run a little high.", `In the same test the page expected ${pct(c.mean_probability)} of the customers to stop buying on average; in fact ${pct(c.stopped)} did. The expected profit leans high for the same reason.`));
}

function drawCurve(plan, worth) {
  const all = pool(), n = all.length;
  const holder = $("curve");
  if (!n) { $("curve-note").textContent = ""; return holder.replaceChildren(); }
  const sum = [0];
  for (const c of all) sum.push(sum[sum.length - 1] + gainOf(c, plan));
  const W = Math.max(220, holder.clientWidth), H = 150, L = 6, R = 10, T = 26, B = 20;
  const lo = Math.min(0, ...sum), hi = Math.max(0, ...sum), span = hi - lo || 1;
  const x = (i) => L + ((W - L - R) * i) / n, y = (v) => T + ((H - T - B) * (hi - v)) / span;
  const step = Math.max(1, Math.floor(n / 300));
  const points = [];
  for (let i = 0; i <= n; i += step) points.push(`${x(i).toFixed(1)},${y(sum[i]).toFixed(1)}`);
  points.push(`${x(n).toFixed(1)},${y(sum[n]).toFixed(1)}`);
  const k = Math.min(plan.calls, n), anchor = x(k) > W * 0.6 ? "end" : "start", dx = anchor === "end" ? -6 : 6;
  holder.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Running profit or loss by number of customers called">
    <line class="zero" x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}"/>
    <polyline points="${points.join(" ")}"/>
    <line class="mark" x1="${x(k)}" x2="${x(k)}" y1="${T - 6}" y2="${H - B}"/>
    <circle cx="${x(k)}" cy="${y(sum[k])}" r="5"/>
    <text class="now" x="${x(k) + dx}" y="13" text-anchor="${anchor}">call ${nf.format(k)}: ${money(sum[k])}</text>
    <text x="${L}" y="${H - 6}">nobody</text>
    <text x="${W - R}" y="${H - 6}" text-anchor="end">all ${nf.format(n)}: ${money(sum[n])}</text></svg>`;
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
    ? `Calls pay up to the first ${count(worth, "customer")}; beyond that each costs more than it brings in. Drag to change the number of calls.`
    : "With these numbers no call pays: each costs more than the profit it can be expected to save.";
}

function renderGroups() {
  const all = state.customers, H = state.horizon;
  const box = $("groups");
  const inactive = state.allCustomers - all.length;
  $("gone-long").textContent = inactive ? `Another ${count(inactive, "customer")} bought nothing for more than a year and ${inactive === 1 ? "is" : "are"} left out of the groups and the call list.` : "";
  if (!all.length || all[0].group === null) return void box.replaceChildren(el("p", { textContent: "Fewer than 20 customers bought in the last year, too few to form groups." }));
  const overall = { visits: median(all.map((c) => c.visits)), spend: median(all.map((c) => c.spend365)) };
  const totalSpend = all.reduce((s, c) => s + c.spend365, 0) || 1;
  const found = [...new Set(all.map((c) => c.group))].map((g) => {
    const list = all.filter((c) => c.group === g);
    const r = median(list.map((c) => c.recency)), v = median(list.map((c) => c.visits)), s = median(list.map((c) => c.spend365));
    const when = r <= H / 2 ? "Bought recently" : r <= 1.5 * H ? "Cooling off" : "Away for long";
    const often = v >= Math.max(3, 2 * overall.visits) ? "buys often" : v >= 2 ? "bought a few times" : "bought once";
    const much = s >= 2 * overall.spend ? "spends a lot" : s >= overall.spend / 2 ? "spends an average amount" : "spends little";
    const advice = r <= H / 2 ? (much === "spends a lot" ? "Look after them, with something special now and then; no need for a discount to hold them." : "Invite the next purchase while they still remember the shop.")
      : much === "spends a lot" ? "Worth a personal call: losing one of them costs a lot." : often === "bought once" ? "A cheap message or email; a phone call rarely pays." : "A well-timed reminder of what they bought before.";
    const spendShare = list.reduce((a, c) => a + c.spend365, 0) / totalSpend;
    return { list, r, v, s, name: `${when}, ${often}, ${much}`, advice, spendShare, risk: list.reduce((a, c) => a + c.p, 0) / list.length };
  }).sort((a, b) => b.spendShare - a.spendShare);
  const titles = ["Group", "Customers", "Share of last year's sales", "Share who bought, by 30 days over two years", "Typical days with a purchase", "Typical spending last year", "Last seen", "Chance of leaving", "What to do"];
  box.replaceChildren(el("table", { className: "plain" },
    el("thead", {}, el("tr", {}, ...titles.map((t, k) => el("th", { scope: "col", textContent: t, className: [1, 2, 4, 5, 6, 7].includes(k) ? "num" : "" })))),
    el("tbody", {}, ...found.map((g) => {
      const cell = (k, text, className = "num") => { const td = el("td", { className, textContent: text }); td.dataset.label = titles[k]; return td; };
      const strip = el("td", { className: "months-cell" });
      strip.innerHTML = months(g.list);
      return el("tr", {}, el("th", { scope: "row", textContent: g.name }), cell(1, nf.format(g.list.length)), cell(2, pct(g.spendShare)), strip,
        cell(4, nf.format(Math.round(g.v))), cell(5, money(g.s)), cell(6, silence(Math.round(g.r)) ? `${count(silence(Math.round(g.r)), "day")} ago` : "that day"), cell(7, state.thin ? "–" : pct(g.risk)), cell(8, g.advice, "advice"));
    }))));
}

/** Share of a group's customers who bought in each of the last 24 spells of 30 days. */
function months(list) {
  const count = new Array(24).fill(0);
  for (const c of list) for (const k of new Set(c.days.map((d) => 23 - Math.floor((state.lastDay - d) / 30)))) if (k >= 0) count[k]++;
  const top = Math.max(...count, 1);
  return `<svg class="months" viewBox="0 0 240 44" preserveAspectRatio="none" role="img" aria-label="Share of the group that bought in each spell of 30 days over two years; the highest is ${pct(top / list.length)}">${
    count.map((v, k) => `<rect x="${k * 10 + 1}" y="${(43 - (v / top) * 42).toFixed(1)}" width="7" height="${((v / top) * 42 + 1).toFixed(1)}"/>`).join("")}</svg><small class="note">tallest bar ${pct(top / list.length)}</small>`;
}

function renderTrust() {
  const { test, horizon } = state;
  const table = $("trust");
  if (!test.mean || state.thin) {
    const why = test.mean ? `${count(state.customers.length, "customer")} are too few to replay the past.` : `The order history is short (${count(state.lastDay - state.firstDay + 1, "day")}), too short to replay the past.`;
    $("trust-lead").textContent = `${why} ${state.thin ? "With this little data the page gives no chances at all." : `The page uses ${METHOD.bgnbd}, which needs no labelled past to learn from. Treat the chances as estimates that have not been checked on your shop.`}`;
    table.replaceChildren();
    $("hundred").replaceChildren();
    $("trust-note").textContent = "";
    return;
  }
  const best = test.mean[test.chosen];
  const share = test.folds.reduce((s, f) => s + f.gone / f.customers, 0) / test.folds.length;
  $("trust-lead").textContent = `The page went back to ${count(test.folds.length, "moment")} in this file's own past, showed each method only what came before, and counted who did not buy in the next ${horizon} days (the ${horizon} days themselves were chosen from the first two thirds of the file). Of the 100 customers that the method in use (${METHOD[test.chosen]}) called most likely to leave, ${nf.format(best.gone_among_100 * 100)} really left on average; picking at random finds ${nf.format(share * 100)}. The call list is ordered by money, so of its first 100 customers only ${nf.format(best.gone_among_calls * 100)} really left: the rest are big customers who came back.`;
  const hundred = (label, v) => el("p", {}, el("b", { textContent: nf.format(v * 100) }), el("span", { textContent: label }), el("i", { style: `--n:${Math.round(v * 100)}%` }));
  $("hundred").replaceChildren(hundred("of the 100 the page called most likely to leave really left", best.gone_among_100), hundred("of 100 picked at random left", share));
  const titles = ["Method", "Ranking (PR-AUC)", "Error of the chances (Brier)", "Really left, of the 100 most likely", "Really left, of 100 calls", "Money reached by 100 calls"];
  const row = (cells, props = {}, tag = "td") => el("tr", props, ...cells.map((c, j) => {
    const node = el(tag, { textContent: c });
    if (tag === "td" && j) node.dataset.label = titles[j];
    return node;
  }));
  table.replaceChildren(
    el("thead", {}, row(titles, {}, "th")),
    el("tbody", {},
      ...Object.entries(test.mean).map(([m, v]) => row([METHOD[m] + (m === test.chosen ? " (in use)" : ""), nf2.format(v.pr_auc), nf2.format(v.brier), nf.format(v.gone_among_100 * 100), nf.format(v.gone_among_calls * 100), money(v.money_at_100)], { className: m === test.chosen ? "used" : "" })),
      row(["Call only the biggest spenders", "", "", "", "", money(test.baseline.biggest)]),
      row(["Call only the longest silent", "", "", "", "", money(test.baseline.silent)])));
  $("trust-note").textContent = "Higher is better for PR-AUC, lower for Brier. The rule: among the methods whose PR-AUC is within 0.01 of the best, take the one with the lowest Brier score. “Money reached” is last year's spending, scaled to one period, of those who really left among the 100 called; reaching them is not yet winning them back.";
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
  $("half-call").textContent = nf.format(Math.ceil(group.length / 2));
  $("half-not").textContent = nf.format(Math.floor(group.length / 2));
  const who = everyone
    ? `With these numbers only ${count(worth, "customer")} ${worth === 1 ? "is" : "are"} worth a call, so the sum and the split file take all ${nf.format(group.length)}, including those not worth a call.`
    : `The test takes the ${count(group.length, "customer")} worth calling.`;
  const wait = ` After the calls, wait the full ${H} days before counting both halves.`;
  if (!n) return void (p.textContent = `${who} Enter a win-back rate above 0 to see how many customers the test needs.${wait}`);
  const weeks = Math.ceil(n / plan.calls);
  p.textContent = `${who} If calls really win back ${pct(plan.save)} of those leaving, the share who still buy rises from ${pct(keep)} to ${pct(after)}. To see that rise (5% significance, 80% power) each half needs ${count(n, "customer")}, which means ${count(n, "call")}, about ${count(weeks, "week")} at ${nf.format(plan.calls)} a week. ` +
    (2 * n > group.length ? `That is ${count(2 * n, "customer")} in all, so one round will not settle it.` : "There are enough customers for the test.") + wait;
}

async function show() {
  const mine = ticket, study = await studyReady;
  if (mine !== ticket) return;
  if (!study) return fail("The figures from the tests did not load, so the list is not shown. Reload the page and open the file again.");
  const r = state.report;
  if (state.thin) state.customers.sort((a, b) => b.spend365 - a.spend365 || (a.id < b.id ? -1 : 1));
  document.body.classList.remove("busy");
  $("problem").hidden = true;
  $("results").hidden = false;
  $("status").textContent = "";
  $("sample-note").hidden = !isSample;
  const skipped = [[r.noCustomer, "without a customer"], [r.badDate, "with an unreadable date"], [r.badAmount, "with an unreadable amount"], [r.zero, "with an amount of 0"], [r.strayDropped, "with a stray date, as you chose"]].filter(([n]) => n);
  let summary = `${isSample ? "Sample shop (gifts, UK, amounts in pounds). " : ""}${count(r.kept, "line")} from ${date(state.firstDay)} to ${date(state.lastDay)}, ${count(state.allCustomers, "customer")}.`;
  if (r.refunds) summary += ` ${count(r.refunds, "refund line")} (negative amounts) ${r.refunds === 1 ? "is" : "are"} taken off the sales.`;
  if (skipped.length) summary += ` Left out: ${skipped.map(([n, why]) => `${count(n, "line")} ${why}`).join(", ")}.`;
  $("summary").textContent = `${summary} Read in ${nf2.format(state.seconds)} seconds.`;

  const warnings = [];
  const unread = r.noCustomer + r.badDate + r.badAmount;
  if (unread >= 0.05 * r.read) warnings.push(`${nf.format(unread)} of ${count(r.read, "line")} could not be read and ${unread === 1 ? "is" : "are"} not counted, so the list may be wrong. For example ${r.examples.map((e) => `line ${e.line}: "${e.text}"`).join("; ")}.`);
  else if (unread) warnings.push(`${count(unread, "line")} could not be read, for example line ${r.examples[0].line}: "${r.examples[0].text}".`);
  if (r.guessedOrder) warnings.push("Every date in this file can be read in two orders. The page takes them as day/month/year; if your file puts the month first, change it under “About this file”.");
  if (r.stray && !r.strayDropped) warnings.push(`Keeping ${count(r.stray, "line")} dated in the future or far from the rest, as you chose.`);
  if (state.thin) warnings.unshift(`Too little to say who is leaving: ${count(state.customers.length, "customer")} bought in the last year of a file that covers ${count(state.lastDay - state.firstDay + 1, "day")}. A call list needs at least ${MIN_CUSTOMERS} customers and ${MIN_DAYS} days.`);
  else if (!state.test.mean) warnings.push("The chances of leaving have not been checked on this shop: its history is too short to replay. Use them with care.");
  $("warnings").hidden = !warnings.length;
  $("warnings").replaceChildren(...warnings.map((w) => el("p", { textContent: w })));

  const col = (i) => r.header[i] || `column ${i + 1}`;
  $("reading-note").textContent = `Customers come from the column “${col(r.columns.customer)}”, dates from “${col(r.columns.date)}” (${r.order === "mdy" ? "month/day/year" : "day/month/year"}), amounts from “${col(r.columns.amount)}”. In the first line that could be read, “${r.seen.date}” is ${date(r.seen.day)} and “${r.seen.amount}” is ${money(r.seen.value)}.${r.guessedDecimal ? " Groups of three digits are taken as thousands." : ""}`;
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
  save("call-list.csv", [["rank", "customer", "chance_of_leaving", `last_year_spending_per_${state.horizon}_days`, "expected_profit", "why"],
    ...pool().slice(0, plan.calls).map((c, i) => [i + 1, c.id, c.p.toFixed(3), c.value.toFixed(0), gainOf(c, plan).toFixed(1), reasons(c)])]);
};

$("trial-download").onclick = () => {
  const { group } = trialData(planValues());
  let seed = 20240101;                       // fixed, so the same file is split the same way every time
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const order = group.map((c) => [random(), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  save("call-test-split.csv", [["customer", "group", "chance_of_leaving"], ...order.map((c, i) => [c.id, i % 2 ? "do_not_call" : "call", c.p.toFixed(3)])]);
};

function renderStudy(study) {
  const sets = [["online_retail", "Gifts (UK)"], ["cdnow", "CDs (US)"]];
  const n3 = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const titles = sets.map(([k, label]) => `${label}, ${count(study[k].customers, "customer")}`);
  const cell = (textContent, label) => { const td = el("td", { textContent }); if (label) td.dataset.label = label; return td; };
  $("study").replaceChildren(
    el("thead", {}, el("tr", {}, ...["Method", ...titles].map((t) => el("th", { textContent: t })))),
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
  $("drop").hidden = type !== "dragover";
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
  $("file-panel").close();
  run();
};
const more = () => { if (state) { shown += PAGE; renderPlan(); } };
$("more").onclick = more;
new IntersectionObserver(([e]) => e.isIntersecting && !narrow.matches && more(), { root: $("list-scroll"), rootMargin: "300px" }).observe($("more"));
$("list").onkeydown = (e) => { // the arrows walk down the list
  const way = { ArrowDown: "nextElementSibling", ArrowUp: "previousElementSibling" }[e.key];
  if (!way || e.target.type === "checkbox") return;
  let row = e.target.closest("tr")[way];
  if (row?.className === "cut") row = row[way];
  if (!row?.dataset.id) return;
  e.preventDefault();
  row.querySelector(".id button").focus();
  pick(row.dataset.id);
};
const tabs = [...document.querySelectorAll("[role=tab]")];
function view(tab) {
  for (const t of tabs) {
    t.setAttribute("aria-selected", String(t === tab));
    t.tabIndex = t === tab ? 0 : -1;
    $(t.getAttribute("aria-controls")).hidden = t !== tab;
  }
  if (tab === tabs[0]) renderPlan(); // the curve is drawn to the width it has when seen
}
tabs.forEach((t, i) => {
  t.onclick = () => view(t);
  t.onkeydown = (e) => {
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs.at(to % tabs.length);
    next.focus();
    view(next);
  };
});
$("file-open").onclick = () => $("file-panel").showModal();
$("file-close").onclick = () => $("file-panel").close();
$("file-panel").onclick = (e) => { if (e.target === $("file-panel")) $("file-panel").close(); };
$("repeat").onchange = renderPlan;
$("plan").oninput = (e) => { touched.add(e.target.name); renderPlan(); };
$("plan").onsubmit = (e) => e.preventDefault();
$("horizon").onchange = () => { ticket++; run(); };
let wide = innerWidth;
addEventListener("resize", () => innerWidth !== wide && ((wide = innerWidth), renderPlan()));
sample();
