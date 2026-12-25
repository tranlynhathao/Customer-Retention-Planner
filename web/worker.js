import { readOrders, TableError } from "./lib/parse.js";
import { analyse } from "./lib/core.js";

self.onmessage = ({ data: { text, options, horizon } }) => {
  try {
    self.postMessage({ step: "Reading the file" });
    const { rows, report } = readOrders(text, options);
    const amounts = rows.filter((r) => r[2] > 0).map((r) => r[2]).sort((a, b) => a - b);
    const result = analyse(rows, { horizon, onStep: (step) => self.postMessage({ step }) });
    self.postMessage({ result: { ...result, report, typicalAmount: amounts[amounts.length >> 1] } });
  } catch (e) {
    self.postMessage({ error: e instanceof TableError ? e.message : `The calculation failed: ${e.message}`, header: e.header ?? null, ask: e.ask ?? null });
  }
};
