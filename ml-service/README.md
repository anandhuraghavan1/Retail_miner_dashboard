# RetailMiner ML service (no longer used)

> **The dashboard no longer uses this service.** All models now run inside the Node backend
> (`backend/services/ml/engine/`); see [docs/ML_INTEGRATION.md](../docs/ML_INTEGRATION.md). This
> folder is kept for reference and for anyone who wants Prophet or PyMC-Marketing later.

A small private FastAPI service that does the heavy machine-learning work for the RetailMiner
dashboard. It uses only free, open-source libraries and no paid or external AI APIs.

| Feature | Libraries |
| --- | --- |
| Demand forecasting | StatsForecast `AutoARIMA`, Prophet (with Indian holidays once a year of history exists) |
| Accuracy | Rolling-origin backtests: MAE, RMSE, WAPE, MAPE, compared with a seasonal-naive baseline |
| Customer segmentation | RFM scores (1–5) and scikit-learn K-Means on scaled RFM features; k = 2–8 chosen by silhouette score |
| Customer lifetime value | PyMC-Marketing BG/NBD (purchases, probability active) + Gamma-Gamma (spend per visit), 3/6/12 months |

PyCaret is not used because it does not support Python 3.12. StatsForecast and Prophet are used
directly instead.

## How it fits together

```
Browser ──> Node backend (/api/ml/*) ──X-ML-Key──> ML service (this folder)
                 │
                 └── MongoDB (sales history, saved forecasts)
```

- **Only the backend calls this service.** The browser never sees its URL or key.
- **The service never connects to MongoDB.** The backend builds daily sales series for one business
  and sends them in. The service fits the models and returns the results. The backend then saves the
  results per business (tenant isolation stays in one place).
- **Training is asynchronous.** `POST /v1/forecast/jobs` returns a job id at once. The backend polls
  the job and stores the results when it is done. The dashboard always reads saved results, so pages
  stay fast and keep working while the service is down.

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/health` | none | Liveness check for the host |
| GET | `/v1/info` | key | Versions, models, limits, running jobs |
| POST | `/v1/forecast/jobs` | key | Start a forecast job (`orgId`, `horizon` 7–90, `models`, `series[]`) |
| POST | `/v1/customers/jobs` | key | Start a segmentation + CLV job (`orgId`, `asOf`, `customers[]`, optional `calibration`) |
| GET | `/v1/jobs/{id}` | key | Job status and progress |
| GET | `/v1/jobs/{id}/results` | key | Results of a finished job |

Requests under `/v1` must send the header `X-ML-Key: <ML_SERVICE_KEY>`.

## Forecasting rules

- A series needs **at least 56 days** of history and **sales on at least 14 days**. Otherwise it is
  marked `insufficient` with a reason, and no forecast is invented.
- Backtest folds are `min(28, max(7, n/8))` days long. Up to 3 folds are used, always forecasting
  days the model has not seen.
- The recommended model is the one with the lowest WAPE. MAPE is reported only when at least 80% of
  days had sales, because it is meaningless when many days are zero.
- Forecasts include an 80% prediction interval. Negative values are clipped to 0.

## Customer rules

- Customers are sent with internal ids and purchase summaries only. Names, phones and emails never
  reach this service. Purchases on the same day count as one visit.
- Segmentation needs **20+ customers**. Features are days since the last visit, number of visit
  days and total spend, each log-scaled and standardised. Clusters are named by comparing their
  median customer with the median of all customers ("Best customers", "At risk", and so on).
- CLV needs **50+ customers, of whom 20+ came back on another day**. Both models are fitted by
  maximum a posteriori, which takes seconds rather than the minutes full MCMC sampling would.
  Expected value = expected visits x expected spend per visit, without discounting. The backend
  multiplies by the gross margin when cost prices cover 80%+ of sales. Otherwise the value is
  labelled as expected revenue.
- With 6+ months of history, the backend also sends a calibration set. BG/NBD is re-fitted on data
  up to 60–90 days ago and its predicted purchases are compared with what really happened.

## Run locally

```powershell
cd ml-service
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
$env:ML_SERVICE_KEY = "local-dev-ml-key"
.venv\Scripts\python -m uvicorn app.main:app --port 8008
```

Point the backend at it with `ML_SERVICE_URL=http://127.0.0.1:8008` and the same `ML_SERVICE_KEY`.

To run the tests (the slow test fits both models):

```powershell
.venv\Scripts\python -m pytest
```

## Deploy (Docker)

The backend runs on Vercel serverless, which cannot run Prophet. Deploy this service separately on
any Docker host, for example Render, Railway or Fly.io:

1. Create a web service from this repository with **root directory `ml-service`**. It is built from
   the `Dockerfile`.
2. Set the environment variables from `.env.example`. `ML_SERVICE_KEY` is required: generate a long
   random value.
3. Attach a persistent disk at `/data`. Without one, job results are lost on restart, but saved
   forecasts in MongoDB are not affected.
4. Use **1 instance**. Jobs run inside the process, so the service must not be scaled horizontally.
   About 1 GB RAM and 1–2 CPUs is enough for a few hundred series.
5. In the backend's environment (Vercel), set `ML_SERVICE_URL` to the service's URL and
   `ML_SERVICE_KEY` to the same key, then redeploy.
6. In the dashboard, open **Analytics → ML Management** and press **Train models** for demand
   forecasting and for customer models. After that, the backend's daily job retrains them when
   new sales arrive (see [docs/ML_INTEGRATION.md](../docs/ML_INTEGRATION.md)).

Training time grows with the number of series. In local tests, 15 series with 14 months of history
took about 2 minutes. `ML_MAX_PRODUCTS` (backend) caps how many products are forecast individually.
