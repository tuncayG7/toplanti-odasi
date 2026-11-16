import { bootstrap } from './bootstrap.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { describeTrustProxy } from './trust-proxy.js';
import { createPool } from './db.js';
import { loadDotEnv } from './env-file.js';
import { runMigrations } from './migrate.js';
import { buildApp } from './server.js';

loadDotEnv();
const config = loadConfig();
console.log(`Ters vekil güveni: ${describeTrustProxy(config.TRUST_PROXY)}`);
const pool = createPool(config.DATABASE_URL);

if (config.MIGRATE_ON_START) {
  await runMigrations(pool, undefined, (m) => console.log(m));
}

await bootstrap(
  pool,
  {
    organizationName: config.ORGANIZATION_NAME,
    adminUsername: config.BOOTSTRAP_ADMIN_USERNAME,
    adminPassword: config.BOOTSTRAP_ADMIN_PASSWORD,
  },
  (m) => console.log(m),
);

// Derlenmiş arayüz (apps/web/dist) varsa aynı sunucudan sunulur.
const webDir = process.env.WEB_DIST_DIR ?? path.resolve(import.meta.dirname, '../../web/dist');
const app = await buildApp({ config, pool, webDir: existsSync(path.join(webDir, 'index.html')) ? webDir : undefined });

async function shutdown(signal: string) {
  app.log.info(`${signal} alındı, kapatılıyor...`);
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.HOST, port: config.PORT });
