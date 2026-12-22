# RetailMiner machine learning

This covers the ML features: what they do, where they live, how to run and deploy them, and the
rules they follow. All models run inside the Node backend (`backend/services/ml/engine/`), so there is
no separate ML server to host. No paid API or outside AI service is called, and no data leaves the
backend.

## What managers get

| Page (sidebar) | What it shows | Model |
| --- | --- | --- |
| Analytics → Overview | Demand outlook, urgent reorder alerts, rising products and customer value, all from stored model results | all of the below |
| Analytics → Demand Forecasting | Forecasts for 7/15/30/60/90 days per product, category and store, with MAE, RMSE, WAPE and MAPE from backtests, and the best model picked automatically | Seasonal ARIMA (automatic order), Holt-Winters |
| Analytics → Emerging Trends | Products or categories that clearly rose, fell or appeared in the last 14/28/56 days compared with the period before | Poisson test on sales lines |
| Analytics → Customer Segmentation | Customer groups by recency, frequency and spend, plus RFM segments | K-Means + RFM |
| Analytics → Customer Lifetime Value | Expected value per customer for 3/6/12 months, and the chance each customer is still active | BG/NBD + Gamma-Gamma |
| Analytics → Sales Heatmap | Sales by weekday and hour, and day by day | counted, not modelled |
| Analytics → Cohort Analysis | Share of each month's new customers who bought again in later months | counted, not modelled |
| Analytics → Historical Data Management | How much history is stored, gaps by month, whether each model has enough data, imports with templates | — |
| Analytics → ML Management | Engine status, training state, training history, automatic retraining and reorder settings | — |
| Inventory → Intelligent Reorder Alerts | Products at or below their reorder point, with severity and a recommended quantity | forecasts + safety stock |
| Inventory → Purchase Orders | Draft orders from alerts. A manager must approve them; stock only increases when an order is received | — |

The older Sales Analytics and Trend Analytics pages remain, as do the per-customer Purchase History
pages and every billing, smart basket, product and inventory feature.

## How it fits together

```
Browser ──/api──> Node backend (Express, MongoDB)
                     │  builds datasets from stored sales,
                     │  trains the models in short batches (services/ml/engine),
                     │  stores results per business,
                     └─ serves every page from stored results
```

- The browser only talks to the backend.
- **Training runs in batches.** Starting a run stores one work item per series (or one for the
  customer analysis) in MongoDB (`MlJobItem`). Each status request from the dashboard, and the daily
  job, claims items and trains them for up to `ML_BATCH_SECONDS` (8 s by default), then saves the
  results. No request runs longer than the host allows, and a run survives restarts: unfinished
  items are picked up by the next request. On a long-running server (local, Docker, a VM) the run
  also continues in the background, so it finishes even if nobody keeps a page open.
- Pages read stored results, so opening a page never waits for a whole training run.
- Every query is filtered by the signed-in user's business (`organizationId`). Tests check that one
  business cannot read another's forecasts, alerts, customers or imports.

## The models

| Model | How it works |
| --- | --- |
| ARIMA | Seasonal ARIMA(p,d,q)(P,D,Q)₇. The weekly seasonal difference is used when the weekly pattern is strong, the ordinary difference when a KPSS test finds a trend. Orders are chosen by a stepwise search on AICc and fitted by conditional least squares. 80% intervals come from the model's ψ-weights |
| Holt-Winters | Additive exponential smoothing with a damped trend and a weekly season (ETS A,Ad,A), parameters fitted by least squares |
| Baseline | Same day last week, reported next to both models so their accuracy can be judged |
| Backtests | Up to 3 rolling-origin folds of 7–28 days. The model with the lowest WAPE (then MAE) is recommended |
| K-Means + RFM | Recency, purchase days and spend, log-scaled and standardised. K-Means++ (10 starts, fixed seed) for k = 2–8; the k with the best silhouette score is kept. Clusters are named by comparing their median customer with the overall median. RFM quintile scores 1–5 |
| BG/NBD | Purchase rate and drop-out (Fader, Hardie & Lee 2005), fitted by maximum likelihood. Gives the chance each customer is still active and expected purchases |
| Gamma-Gamma | Spend per purchase (Fader & Hardie 2013), fitted by maximum likelihood on repeat customers. CLV = expected purchases × expected spend |
| CLV accuracy check | BG/NBD is refitted on history up to a cut-off and compared with the purchases in the held-out 60–90 days |

The earlier Python service (`ml-service/`, with StatsForecast, Prophet, scikit-learn and
PyMC-Marketing) is kept in the repository for reference but is no longer used by the dashboard.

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
| GET | `/ml/health` | analytics.view | Built-in engine status |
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
  CLV. Each series takes about 0.1–1 second, so a catalogue of a few hundred products trains in a few
  minutes; customer models take seconds. While a page is open it keeps the run moving.
- **Automatically:** once a business has trained by hand, the daily job:
  1. continues unfinished runs for up to `ML_CRON_SECONDS` per business and stores finished results,
  2. retrains each model family when it is due (weekly by default; daily or off on ML Management)
     **and** sales were added since the last training,
  3. re-checks reorder alerts.
- On Vercel, `vercel.json` calls `/api/ml/cron/daily` at 02:30 UTC. Set `CRON_SECRET` in the
  project. On another host (Docker or a VM), set `ML_SCHEDULER_HOURS=24` on **one** API instance to
  run the same job in-process.
- On Vercel, training only advances while a request is running (the dashboard polls every 4 seconds
  during training). A run that is not finished when the page is closed continues the next time an ML
  page is opened or at the next daily job.

## Configuration

Backend (`backend/.env.example`):

| Variable | Purpose |
| --- | --- |
| `ML_BATCH_SECONDS` | Seconds of training per request (default 8). Keep it well below the host's request time limit |
| `ML_CRON_SECONDS` | Seconds the daily job spends on each business's training (default 20) |
| `ML_BACKGROUND` | `on`/`off`: keep training after the response. Default on, except on Vercel |
| `ML_MAX_PRODUCTS` | Cap on products forecast individually (default 300) |
| `CRON_SECRET` | Protects `/api/ml/cron/daily` |
| `ML_SCHEDULER_HOURS` | In-process scheduler interval for non-Vercel hosts |

`ML_SERVICE_URL` and `ML_SERVICE_KEY` are no longer used.

## Deployment

1. **Backend.** Deploy as usual; nothing extra is needed for ML. On Vercel, set `CRON_SECRET` so the
   daily job in `vercel.json` can run.
2. **First run.** Import sales history on *Historical Data Management*, then press *Train models*
   on *ML Management* for both model families. From then on, the daily job keeps them current.

## Local development

```powershell
cd backend; $env:DEV_FIXTURES="ml"; npm run dev:memory
```

With `DEV_FIXTURES=ml`, the in-memory database is filled with 420 days of synthetic sales and 160
customers. You can sign in as `dev@retailminer.test` / `DevPass123`. This happens only for the local
in-memory database.

Tests:

```powershell
cd backend; npm test
```

`tests/ml-engine.test.js` checks the models on synthetic data with known answers (weekly pattern,
growth, separable customer groups, holdout purchases).

## Known limits

- Prophet's holiday effects are not part of the built-in models. With a year or more of history,
  monthly effects are measured and shown, but festivals that move between months are not modelled.
- Forecasts are only as good as the history: products with short or patchy sales are marked "not
  enough history" rather than forecast.
- CLV ignores discounting and assumes customers behave as they did in the past. The holdout check on
  ML Management shows how far off the model was on the most recent 60–90 days.
- Imported sales without a time of day cannot be placed on the hour grid. The heatmap then shows
  weekday and daily patterns only.
- Cohorts and customer models only include sales linked to a customer (phone or customer code).
