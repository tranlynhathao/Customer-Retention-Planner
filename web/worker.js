import { readOrders, TableError } from "./lib/parse.js";
import { analyse } from "./lib/core.js";

self.onmessage = ({ data: { text, columns, horizon } }) => {
  try {
    self.postMessage({ step: "Đọc tệp" });
    const { rows, report } = readOrders(text, columns);
    const amounts = rows.filter((r) => r[2] > 0).map((r) => r[2]).sort((a, b) => a - b);
    const result = analyse(rows, { horizon, onStep: (step) => self.postMessage({ step }) });
    self.postMessage({ result: { ...result, report, typicalAmount: amounts[amounts.length >> 1] } });
  } catch (e) {
    self.postMessage({ error: e instanceof TableError ? e.message : `Lỗi khi tính: ${e.message}`, header: e.header ?? null });
  }
};
