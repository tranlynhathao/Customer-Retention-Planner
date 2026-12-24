// node scripts/run_js.mjs orders.csv  -> the page's analysis as JSON, without a browser
import { readFileSync } from "node:fs";
import { readOrders } from "../web/lib/parse.js";
import { analyse } from "../web/lib/core.js";
const { rows, report } = readOrders(readFileSync(process.argv[2], "utf8"));
console.log(JSON.stringify({ report, ...analyse(rows) }));
