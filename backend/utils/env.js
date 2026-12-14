import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Load backend/.env for local runs (on Vercel, variables come from project settings).
dotenv.config({
  path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".env"),
});

// Tolerate values pasted as a whole .env line (KEY=value), with quotes or stray spaces.
for (const key of ["MONGODB_URI", "JWT_SECRET", "CORS_ORIGIN"]) {
  let value = process.env[key];
  if (typeof value !== "string") continue;
  value = value.trim();
  if (value.startsWith(`${key}=`)) value = value.slice(key.length + 1).trim();
  if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1).trim();
  process.env[key] = value;
}

// Repair a MongoDB Atlas URI whose "mongodb+srv:" prefix was lost when copying.
{
  const uri = process.env.MONGODB_URI;
  if (uri && !/^mongodb(\+srv)?:\/\//.test(uri) && /@[^/]*\.mongodb\.net/.test(uri)) {
    process.env.MONGODB_URI = `mongodb+srv://${uri.replace(/^(?:[a-z+]*:)?\/\//i, "")}`;
  }
}
