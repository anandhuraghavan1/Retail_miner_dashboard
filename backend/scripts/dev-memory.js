// Local development without touching any real database: starts a throwaway in-memory MongoDB
// (from the mongodb-memory-server dev dependency) and runs the API against it. Data is lost on exit.
// UI check account used during development: dev@retailminer.test / DevPass123 (register it after each start).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";

// Reuse the binary the test suite already downloaded, whatever folder this is started from.
const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mongo = await MongoMemoryServer.create({
  binary: { downloadDir: path.join(backendDir, "node_modules", ".cache", "mongodb-memory-server") },
});
process.env.MONGODB_URI = mongo.getUri("retailminer_dev");
process.env.PORT = process.env.PORT || "5055";
process.env.JWT_SECRET = process.env.JWT_SECRET || "local-dev-only-secret-not-for-production";
process.env.CORS_ORIGIN = process.env.CORS_ORIGIN || "http://localhost:5174";
process.env.SEED_DEMO_DATA = process.env.SEED_DEMO_DATA || "false";
console.log(`In-memory MongoDB started (data is discarded on exit). API port ${process.env.PORT}.`);

await import("../server.js");

// DEV_FIXTURES=ml loads a dev sign-in and synthetic sales for trying the ML pages locally.
if (process.env.DEV_FIXTURES === "ml") {
  const { loadDevFixtures } = await import("./dev-fixtures.js");
  setTimeout(() => {
    fetch(`http://127.0.0.1:${process.env.PORT}/api/organizations/permissions`) // opens the DB connection
      .then(() => loadDevFixtures(process.env.PORT))
      .catch((err) => console.error("Dev fixtures failed:", err));
  }, 1500);
}

const stop = async () => {
  await mongo.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
