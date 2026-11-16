import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/server.js';
import { TEST_DATABASE_URL } from './support/env.js';

const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL });

describe('GET /api/health', () => {
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
  afterAll(() => pool.end());

  it('veritabanı ayaktayken 200 ve database=up döner', async () => {
    const app = await buildApp({ config, pool });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok', database: 'up' });
    await app.close();
  });

  it('veritabanına ulaşılamıyorsa 503 ve database=down döner', async () => {
    const deadPool = new pg.Pool({ connectionString: TEST_DATABASE_URL });
    await deadPool.end(); // kapatılmış havuz sorgu çalıştıramaz
    const app = await buildApp({ config, pool: deadPool });
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ status: 'degraded', database: 'down' });
    await app.close();
  });

  it('bilinmeyen yol için iç ayrıntı sızdırmayan 404 döner', async () => {
    const app = await buildApp({ config, pool });
    const res = await app.inject({ method: 'GET', url: '/api/yok' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Kaynak bulunamadı.' } });
    await app.close();
  });
});

describe('yapılandırma', () => {
  it('DATABASE_URL yoksa anlaşılır hata verir', () => {
    expect(() => loadConfig({ NODE_ENV: 'test' })).toThrow(/DATABASE_URL/);
  });
});
