# RetailMiner ML service

A small private FastAPI service that does the heavy machine-learning work for the RetailMiner
dashboard. It uses only free, open-source libraries and no paid or external AI APIs.

| Feature | Libraries |
| --- | --- |
| Demand forecasting | StatsForecast `AutoARIMA`, Prophet (with Indian holidays once a year of history exists) |
| Accuracy | Rolling-origin backtests: MAE, RMSE, WAPE, MAPE, compared with a seasonal-naive baseline |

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
6. In the dashboard, open **Demand Forecasting** and press **Train models**.

Training time grows with the number of series. In local tests, 15 series with 14 months of history
took about 2 minutes. `ML_MAX_PRODUCTS` (backend) caps how many products are forecast individually.
