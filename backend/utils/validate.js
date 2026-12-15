import { HttpError } from "../middleware/auth.js";

// Small input helpers: every value from the client is coerced and length-limited,
// and only whitelisted fields are ever written to the database.
export function str(value, { max = 200, required = false, field = "value" } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, `${field} is required.`, "VALIDATION");
    return undefined;
  }
  if (typeof value !== "string" && typeof value !== "number") {
    throw new HttpError(400, `${field} must be text.`, "VALIDATION");
  }
  const out = String(value).trim();
  if (required && !out) throw new HttpError(400, `${field} is required.`, "VALIDATION");
  if (out.length > max) throw new HttpError(400, `${field} must be at most ${max} characters.`, "VALIDATION");
  return out;
}

export function num(value, { min = -Infinity, max = Infinity, integer = false, field = "value" } = {}) {
  if (value === undefined || value === null || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new HttpError(400, `${field} is not a valid number.`, "VALIDATION");
  }
  return n;
}

export function bool(value) {
  if (value === undefined || value === null) return undefined;
  return value === true || value === "true";
}

export function oneOf(value, allowed, { field = "value", required = false } = {}) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, `${field} is required.`, "VALIDATION");
    return undefined;
  }
  if (!allowed.includes(value)) throw new HttpError(400, `${field} is not valid.`, "VALIDATION");
  return value;
}

export function email(value, { required = false, field = "Email" } = {}) {
  const out = str(value, { max: 254, required, field });
  if (out === undefined) return undefined;
  const lower = out.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) throw new HttpError(400, `${field} is not valid.`, "VALIDATION");
  return lower;
}

// Drops keys whose value is undefined so $set never writes "undefined".
export function compact(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

export function pageParams(query, { defaultLimit = 25, maxLimit = 200 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit, 10) || defaultLimit));
  return { page, limit, skip: (page - 1) * limit };
}
