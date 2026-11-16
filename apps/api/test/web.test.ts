import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/server.js';
import { ADMIN_PASSWORD, USER_PASSWORD, client, createOtherOrg, createWorld, login, makeApp, makePool, relaxedLimiter, type World } from './support/app.js';
import { TEST_DATABASE_URL } from './support/env.js';

const day = (n: number, h = 10, m = 0) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n, h, m)).toISOString();
};

describe('arayüz dosyalarının sunumu', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;

  beforeAll(async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'web-'));
    await mkdir(path.join(dir, 'assets'));
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>Odalar</title><div id="root"></div>');
    await writeFile(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL });
    app = await buildApp({ config, pool, limiter: relaxedLimiter(), webDir: dir });
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('kök ve istemci yolları index.html döner; güvenlik başlıkları ve önbellek yok', async () => {
    for (const url of ['/', '/rezervasyonlarim', '/yonetim/kullanicilar?x=1']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(200);
      expect(res.body).toContain('<div id="root">');
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(res.headers['content-security-policy']).toContain("font-src 'self'");
    }
  });

  it('içerik özetli varlık dosyaları uzun süre önbelleğe alınır; olmayan dosya SPA\'ya düşmez (404)', async () => {
    const ok = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect((await app.inject({ method: 'GET', url: '/assets/yok.js' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/favicon.ico' })).statusCode).toBe(404);
  });

  it('bilinmeyen API yolu JSON 404 döner (HTML değil); API aynen çalışır', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/yok' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
  });

  it('dizin geçişi (../) denemeleri dışarıdaki dosyayı sızdırmaz', async () => {
    for (const url of ['/..%2f..%2fetc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/assets/..%2f..%2f..%2fetc%2fpasswd']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.body, url).not.toContain('root:');
    }
  });

  it('POST istekleri SPA\'ya düşmez', async () => {
    const res = await app.inject({ method: 'POST', url: '/rezervasyonlarim', payload: {} });
    expect(res.statusCode).toBe(404);
  });
});

describe('GET /api/closures (takvim için toplu kapatmalar)', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let ayse: ReturnType<typeof client>;
  let admin: ReturnType<typeof client>;
  let roomA: string;
  let roomB: string;
  let buildingA: string;
  let buildingB: string;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
    ayse = client(app, await login(app, 'ayse', USER_PASSWORD));
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
    const mk = async (name: string) =>
      (await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, $2) RETURNING id`, [w.orgId, name])).rows[0]!.id;
    buildingA = await mk('A Bina');
    buildingB = await mk('B Bina');
    const room = async (b: string, n: string, active = true) =>
      (await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity, is_active) VALUES ($1, $2, 4, $3) RETURNING id`, [b, n, active])).rows[0]!.id;
    roomA = await room(buildingA, 'Oda A');
    roomB = await room(buildingB, 'Oda B');
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const closure = (room: string, s: string, e: string | null, reason = 'Bakım') =>
    pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at, reason) VALUES ($1, $2, $3, $4)`, [room, s, e, reason]);

  it('aralıkla kesişen kapatmaları tüm odalar için döner; bitişik olanlar ve dışarıdakiler hariç', async () => {
    await closure(roomA, day(1, 9), day(1, 11), 'iç');
    await closure(roomB, day(1, 20), null, 'süresiz'); // süresiz, aralığın içinde başlıyor
    await closure(roomA, day(1, 0), day(1, 1), 'tam başında biter'); // [00,01) pencere [01,..) ile bitişik
    await closure(roomA, day(5, 9), day(5, 10), 'uzakta');
    const res = await ayse.get(`/api/closures?from=${day(1, 1)}&to=${day(2, 0)}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().closures.map((c: { reason: string }) => c.reason)).toEqual(['iç', 'süresiz']);
  });

  it('bina filtresi, kurum yalıtımı ve pasif oda kuralı', async () => {
    await closure(roomA, day(1, 9), day(1, 11), 'A');
    await closure(roomB, day(1, 9), day(1, 11), 'B');
    const inactive = (
      await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity, is_active) VALUES ($1, 'Pasif', 4, false) RETURNING id`, [buildingA])
    ).rows[0]!.id;
    await closure(inactive, day(1, 9), day(1, 11), 'pasif');
    const other = await createOtherOrg(pool);
    await closure(other.roomId, day(1, 9), day(1, 11), 'yabancı');

    const q = `from=${day(1, 0)}&to=${day(2, 0)}`;
    const reasons = async (c: ReturnType<typeof client>, extra = '') =>
      (await c.get(`/api/closures?${q}${extra}`)).json().closures.map((x: { reason: string }) => x.reason).sort();
    expect(await reasons(ayse)).toEqual(['A', 'B']); // kullanıcı: pasif oda ve yabancı kurum yok
    expect(await reasons(admin)).toEqual(['A', 'B', 'pasif']);
    expect(await reasons(ayse, `&buildingId=${buildingB}`)).toEqual(['B']);
  });

  it('geçersiz aralık, çok geniş pencere ve girişsiz erişim reddedilir', async () => {
    expect((await ayse.get(`/api/closures?from=${day(2, 0)}&to=${day(1, 0)}`)).json().error.code).toBe('INVALID_RANGE');
    expect((await ayse.get(`/api/closures?from=${day(0, 0)}&to=${day(70, 0)}`)).json().error.code).toBe('RANGE_TOO_LARGE');
    expect((await ayse.get('/api/closures')).statusCode).toBe(400);
    expect((await client(app).get(`/api/closures?from=${day(1, 0)}&to=${day(2, 0)}`)).statusCode).toBe(401);
  });
});
