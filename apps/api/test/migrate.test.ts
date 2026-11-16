import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/migrate.js';
import { TEST_DATABASE_URL } from './support/env.js';

describe('migration çalıştırıcı', () => {
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  afterAll(() => pool.end());

  it('uygulanmış migration kaydı tutulur ve tekrar çalıştırmak bir şey yapmaz', async () => {
    const { rows } = await pool.query('SELECT filename FROM schema_migrations ORDER BY filename');
    expect(rows.map((r) => r.filename)).toContain('001_init.sql');
    expect(await runMigrations(pool)).toEqual([]);
  });

  it('aynı anda iki kez çalıştırılsa da hata vermez', async () => {
    const results = await Promise.all([runMigrations(pool), runMigrations(pool)]);
    expect(results).toEqual([[], []]);
  });
});
