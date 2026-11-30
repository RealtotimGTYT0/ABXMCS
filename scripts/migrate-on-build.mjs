// Runs on every build (Vercel too): applies any new database updates to the database in DATABASE_URL.
// A failure never stops the build (the site still deploys); Admin > Health shows what is missing.
import { spawnSync } from "node:child_process";

if (!process.env.DATABASE_URL) {
  console.log("[migrate] DATABASE_URL is not set during the build, skipping database updates.");
  process.exit(0);
}
const r = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", shell: true, timeout: 120_000 });
if (r.status !== 0) console.log("[migrate] Database updates did NOT run (see above). Run `npx prisma migrate deploy` yourself, then check Admin > Health.");
process.exit(0);
