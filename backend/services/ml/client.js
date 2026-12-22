// The single integration point with the Python ML service. Its URL and key live only here
// (server-side environment variables) and are never sent to the browser.
import { HttpError } from "../../middleware/auth.js";

const TIMEOUT_MS = 20_000;

export function mlConfigured() {
  return Boolean(process.env.ML_SERVICE_URL && process.env.ML_SERVICE_KEY);
}

async function call(path, { method = "GET", body, timeoutMs = TIMEOUT_MS } = {}) {
  if (!mlConfigured()) {
    throw new HttpError(503, "The ML service is not configured. Set ML_SERVICE_URL and ML_SERVICE_KEY on the backend.", "ML_NOT_CONFIGURED");
  }
  const url = `${process.env.ML_SERVICE_URL.replace(/\/+$/, "")}${path}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json", "X-ML-Key": process.env.ML_SERVICE_KEY },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new HttpError(503, "The ML service is offline or not reachable.", "ML_OFFLINE");
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const detail = typeof data?.detail === "string" ? data.detail : `ML service error ${res.status}`;
    // 401 means the two keys differ: a configuration problem, not the user's fault.
    if (res.status === 401) throw new HttpError(503, "The ML service rejected the backend's key. Check ML_SERVICE_KEY on both sides.", "ML_AUTH");
    throw new HttpError(res.status === 404 ? 404 : 502, detail, "ML_ERROR");
  }
  return data;
}

export const mlClient = {
  info: () => call("/v1/info", { timeoutMs: 8000 }),
  submitForecast: (payload) => call("/v1/forecast/jobs", { method: "POST", body: payload, timeoutMs: 60_000 }),
  submitCustomers: (payload) => call("/v1/customers/jobs", { method: "POST", body: payload, timeoutMs: 60_000 }),
  job: (id) => call(`/v1/jobs/${encodeURIComponent(id)}`),
  results: (id) => call(`/v1/jobs/${encodeURIComponent(id)}/results`, { timeoutMs: 60_000 }),
};
