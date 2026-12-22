# RetailMiner machine learning

This covers the ML features added in four phases: what they do, where they live, how to run and
deploy them, and the rules they follow. Everything uses free, open-source libraries. No paid API or
outside AI service is called.

## What managers get

| Page (sidebar) | What it shows | Model |
| --- | --- | --- |
| Analytics → Overview | Demand outlook, urgent reorder alerts, rising products and customer value, all from stored model results | all of the below |
| Analytics → Demand Forecasting | Forecasts for 7/15/30/60/90 days per product, category and store, with MAE, RMSE, WAPE and MAPE from backtests, and the best model picked automatically | StatsForecast AutoARIMA, Prophet |
| Analytics → Emerging Trends | Products or categories that clearly rose, fell or appeared in the last 14/28/56 days compared with the period before | Poisson test on sales lines |
| Analytics → Customer Segmentation | Customer groups by recency, frequency and spend, plus RFM segments | K-Means (scikit-learn) |
| Analytics → Customer Lifetime Value | Expected value per customer for 3/6/12 months, and the chance each customer is still active | BG/NBD + Gamma-Gamma (PyMC-Marketing) |
| Analytics → Sales Heatmap | Sales by weekday and hour, and day by day | counted, not modelled |
| Analytics → Cohort Analysis | Share of each month's new customers who bought again in later months | counted, not modelled |
| Analytics → Historical Data Management | How much history is stored, gaps by month, whether each model has enough data, imports with templates | — |
| Analytics → ML Management | Service status, training state, training history, automatic retraining and reorder settings | — |
| Inventory → Intelligent Reorder Alerts | Products at or below their reorder point, with severity and a recommended quantity | forecasts + safety stock |
| Inventory → Purchase Orders | Draft orders from alerts. A manager must approve them; stock only increases when an order is received | — |

The older Sales Analytics and Trend Analytics pages remain, as do the per-customer Purchase History
pages and every billing, smart basket, product and inventory feature.

## How it fits together

```
Browser ──/api──> Node backend (Express, MongoDB) ──X-ML-Key──> ML service (FastAPI, Python)
                     │  builds datasets from stored sales,          trains models, returns results
                     │  stores results per business,                (never sees names or phones)
                     └─ serves every page from stored results
```

- The browser only talks to the backend. The ML service URL and key stay in the backend's
  environment.
- Training runs in the background. The backend submits a job, and the next status request or the
  daily job stores the results in MongoDB. Pages read those stored results, so opening a page never
  starts training.
- Every query is filtered by the signed-in user's business (`organizationId`). Tests check that one
  business cannot read another's forecasts, alerts, customers or imports.

## Rules the numbers follow

- Every figure is calculated from the business's own stored sales. When there is not enough data, a
  page says what is missing. It does not show sample or estimated numbers.
- Minimums:
  - Forecasting: 56 days of history with sales on 14 days per product.
  - Trends: 28 days of sales.
  - Segmentation: 20 customers with linked sales.
  - CLV: 50 customers, of whom 20 bought on more than one day.
  - CLV accuracy check: 180 days of history.
- Reorder point = demand during the lead time + safety stock. Safety stock = z(service level) ×
  backtest RMSE × √lead time. Inventory position = available + incoming − reserved.
- CLV is shown as gross profit only when cost prices cover 80% or more of sales. Otherwise it is
  labelled expected revenue.
- Nothing is bought automatically. Alerts can create **draft** purchase orders. Approving one needs
  the `purchasing.approve` permission, and stock only increases when the order is received.

## API

All endpoints are under `/api`, need a signed-in user and only return the current business's data.

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/ml/health` | analytics.view | Whether the ML service is reachable |
| GET | `/ml/models` | analytics.view | Available models, training state, settings |
| GET / PUT | `/ml/settings` | view / ml.manage | Automatic retraining, service level, lead time, order cover |
| POST | `/ml/train` | ml.manage | Start training: `{ "type": "forecast" \| "customers" }` |
| GET | `/ml/training/status?type=` | analytics.view | Latest run and what has been trained |
| GET | `/ml/training/jobs` | analytics.view | Training history |
| GET | `/ml/forecast` | analytics.view | Forecasts: `level`, `key`, `horizon`, `model` |
| GET | `/ml/forecast/accuracy` | analytics.view | Median error by model and level |
| GET | `/ml/trends` | analytics.view | Emerging trends: `window`, `level`, `type` |
| GET | `/ml/reorder-alerts` | analytics.view | Alerts with filters and summary counts |
| POST | `/ml/reorder-alerts/:id/acknowledge` and `/dismiss` | inventory.manage | Alert actions |
| POST | `/ml/reorder-alerts/purchase-orders` | inventory.manage | Draft purchase orders from alerts |
| GET | `/ml/customer-segments` | analytics.view | Segments, RFM groups, customer list |
| GET | `/ml/customer-clv?horizon=3m\|6m\|12m` | analytics.view | CLV totals, distribution, customer list |
| POST | `/ml/history/import` | imports.manage | Step 1 of a sales history import (same body as `POST /import-jobs`) |
| GET | `/ml/history/imports` | analytics.view | History coverage, model readiness, imports |
| GET | `/ml/dashboard-summary` | analytics.view | Overview numbers |
| GET | `/analytics/sales-heatmap?days=30\|90\|180\|365` | analytics.view | Weekday × hour and daily sales |
| GET | `/analytics/cohorts?months=6\|12\|24` | analytics.view | Monthly customer cohorts |
| GET | `/ml/cron/daily` | `Bearer CRON_SECRET` | Daily maintenance (see below) |

After `POST /ml/history/import`, the client sends the rows to `/import-jobs/:id/rows`, then calls
`/validate` and `/process`. The dashboard's import wizard does this. Files are parsed in the
browser. Limits: 50 MB, 250,000 rows and 200 columns per file; every cell is checked before it is
stored.

## Training and scheduling

- **By hand:** press *Train models* on ML Management, Demand Forecasting, Customer Segmentation or
  CLV. Forecasting takes a few minutes; customer models take seconds.
- **Automatically:** once a business has trained by hand, the daily job:
  1. stores finished results,
  2. retrains each model family when it is due (weekly by default; daily or off on ML Management)
     **and** sales were added since the last training,
  3. re-checks reorder alerts.
- On Vercel, `vercel.json` calls `/api/ml/cron/daily` at 02:30 UTC. Set `CRON_SECRET` in the
  project. On another host (Docker or a VM), set `ML_SCHEDULER_HOURS=24` on **one** API instance to
  run the same job in-process.

## Configuration

Backend (`backend/.env.example`):

| Variable | Purpose |
| --- | --- |
| `ML_SERVICE_URL` | Base URL of the ML service. Leave empty to turn the ML features off |
| `ML_SERVICE_KEY` | Shared secret sent as `X-ML-Key`. Must match the service |
| `ML_MAX_PRODUCTS` | Cap on products forecast individually (default 300) |
| `CRON_SECRET` | Protects `/api/ml/cron/daily` |
| `ML_SCHEDULER_HOURS` | In-process scheduler interval for non-Vercel hosts |

ML service (`ml-service/.env.example`): `ML_SERVICE_KEY`, `ML_DATA_DIR`, worker and size limits. See
[ml-service/README.md](../ml-service/README.md).

## Deployment

1. **ML service.** Deploy `ml-service/` on a Docker host such as Render, Railway or Fly.io from its
   `Dockerfile`:
   - Use one instance, about 1 GB RAM, and a persistent disk at `/data`.
   - Set `ML_SERVICE_KEY` to a long random value.
   - The image includes `g++`, so PyMC compiles its fast backend.
2. **Backend.** In the Vercel project, set `ML_SERVICE_URL`, `ML_SERVICE_KEY` (the same value) and
   `CRON_SECRET`, then redeploy. The cron entry in `vercel.json` registers itself.
3. **First run.** Import sales history on *Historical Data Management*, then press *Train models*
   on *ML Management* for both model families. From then on, the daily job keeps them current.

## Local development

```powershell
cd ml-service; .venv\Scripts\python -m uvicorn app.main:app --port 8008
```

```powershell
cd backend; $env:ML_SERVICE_URL="http://127.0.0.1:8008"; $env:ML_SERVICE_KEY="local-dev-ml-key"; $env:DEV_FIXTURES="ml"; npm run dev:memory
```

With `DEV_FIXTURES=ml`, the in-memory database is filled with 420 days of synthetic sales and 160
customers. You can sign in as `dev@retailminer.test` / `DevPass123`. This happens only for the local
in-memory database.

Tests:

```powershell
cd backend; npm test
```

```powershell
cd ml-service; .venv\Scripts\python -m pytest
```

## Known limits

- Forecasts are only as good as the history: products with short or patchy sales are marked "not
  enough history" rather than forecast.
- CLV ignores discounting and assumes customers behave as they did in the past. The holdout check on
  ML Management shows how far off the model was on the most recent 60–90 days.
- Imported sales without a time of day cannot be placed on the hour grid. The heatmap then shows
  weekday and daily patterns only.
- Cohorts and customer models only include sales linked to a customer (phone or customer code).
