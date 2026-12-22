# RetailMiner ML service: forecasting with StatsForecast (ARIMA) and Prophet.
# Build:  docker build -t retailminer-ml ml-service
# Run:    docker run -p 8000:8000 -e ML_SERVICE_KEY=... -v retailminer-ml-data:/data retailminer-ml
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    ML_DATA_DIR=/data \
    PORT=8000

WORKDIR /srv
# g++ lets PyTensor (used by PyMC-Marketing) compile its fast C backend.
RUN apt-get update && apt-get install -y --no-install-recommends g++ && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
RUN useradd --create-home --uid 10001 ml && mkdir -p /data && chown ml:ml /data
USER ml

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s \
  CMD python -c "import urllib.request,os; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/health')" || exit 1
# One worker: jobs run in this process's thread pool and the job store is local to it.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --workers 1"]
