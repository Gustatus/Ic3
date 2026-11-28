/**
 * Applies the SQL migrations in ./drizzle to the database in DATABASE_URL.
 *
 *   npm run db:migrate
 *
 * Safe to run repeatedly — already-applied migrations are skipped. Uses its
 * own single connection so it works against a direct (non-pooled) URL too.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL saknas.");
    process.exit(1);
  }
  const local = /localhost|127\.0\.0\.1/.test(url);
  const sql = postgres(url, {
    max: 1,
    ssl: local ? false : "require",
    onnotice: () => {},
  });
  try {
    await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
    const host = new URL(url).host;
    console.log(`Migreringar klara mot ${host}.`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
