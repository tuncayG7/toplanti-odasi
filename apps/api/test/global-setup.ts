import pg from 'pg';
import { runMigrations } from '../src/migrate.js';
import { TEST_ADMIN_URL, TEST_DATABASE_URL, TEST_DB_NAME } from './support/env.js';

// Her test çalıştırmasında temiz bir veritabanı oluşturup migration'ları uygular.
export default async function setup() {
  if (!/^[a-z0-9_]+$/.test(TEST_DB_NAME)) throw new Error('Geçersiz test veritabanı adı');

  const admin = new pg.Client({ connectionString: TEST_ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DB_NAME}`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  await runMigrations(pool);
  await pool.end();
}
