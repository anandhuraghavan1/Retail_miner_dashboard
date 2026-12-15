// Usage: npm run migrate            (applies the tenancy migration)
//        npm run migrate -- --dry-run (reports what would change, writes nothing)
import "../utils/env.js";
import mongoose from "mongoose";
import { runTenancyMigration } from "../services/migration.js";

const dryRun = process.argv.includes("--dry-run");
await mongoose.connect(process.env.MONGODB_URI);
try {
  const result = await runTenancyMigration({ dryRun });
  console.log(JSON.stringify(result, null, 2));
} finally {
  await mongoose.disconnect();
}
