import { loadConfig } from './config.js';
import { createPool } from './db.js';
import { loadDotEnv } from './env-file.js';
import { runMigrations } from './migrate.js';

loadDotEnv();
const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
try {
  const ran = await runMigrations(pool, undefined, console.log);
  console.log(ran.length ? `${ran.length} migration uygulandı.` : 'Uygulanacak migration yok.');
} finally {
  await pool.end();
}
