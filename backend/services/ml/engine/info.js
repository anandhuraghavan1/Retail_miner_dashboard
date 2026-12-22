// Describes the built-in ML engine for the health check and the ML Management page.
import { CUSTOMER_MODEL_INFO, HORIZON_DAYS, MIN_CLV_CUSTOMERS, MIN_REPEAT_CUSTOMERS, MIN_SEGMENT_CUSTOMERS } from "./customers.js";
import { INTERVAL, MAX_HORIZON, MIN_DAYS, MIN_SALE_DAYS, MODEL_INFO } from "./forecasting.js";
import { backgroundEnabled, batchBudgetMs } from "./runner.js";

export const ENGINE_VERSION = "2.0.0";

export function engineInfo() {
  return {
    engine: "built-in",
    version: ENGINE_VERSION,
    runtime: `Node.js ${process.versions.node}`,
    models: { ...MODEL_INFO, ...CUSTOMER_MODEL_INFO },
    limits: {
      minHistoryDays: MIN_DAYS,
      minSaleDays: MIN_SALE_DAYS,
      maxHorizonDays: MAX_HORIZON,
      intervalPct: INTERVAL,
      minSegmentCustomers: MIN_SEGMENT_CUSTOMERS,
      minClvCustomers: MIN_CLV_CUSTOMERS,
      minRepeatCustomers: MIN_REPEAT_CUSTOMERS,
      clvHorizonDays: HORIZON_DAYS,
    },
    batchSeconds: batchBudgetMs() / 1000,
    background: backgroundEnabled(),
  };
}
