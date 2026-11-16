import type pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrap } from '../src/bootstrap.js';
import { login, makeApp, makePool } from './support/app.js';
import { resetDb } from './support/fixtures.js';

describe('ilk açılış (bootstrap)', () => {
  const pool: pg.Pool = makePool();
  beforeEach(() => resetDb(pool));
  afterAll(() => pool.end());

  const opts = { organizationName: 'Deneme A.Ş.', adminUsername: 'admin', adminPassword: 'IlkParola-123' };

  it('boş veritabanında kurum ve ilk yöneticiyi oluşturur; yönetici giriş yapabilir', async () => {
    const r = await bootstrap(pool, opts);
    expect(r.adminCreated).toBe(true);
    const org = await pool.query(`SELECT name, timezone FROM organizations`);
    expect(org.rows).toEqual([{ name: 'Deneme A.Ş.', timezone: 'Europe/Istanbul' }]);

    const app = await makeApp(pool);
    const sid = await login(app, 'admin', 'IlkParola-123');
    expect(sid).toBeTruthy();
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', cookies: { sid } });
    expect(me.json().user).toMatchObject({ role: 'admin', mustChangePassword: false });
    await app.close();
  });

  it('tekrar çalıştırmak güvenlidir: yinelenen kurum/yönetici oluşturmaz', async () => {
    await bootstrap(pool, opts);
    const again = await bootstrap(pool, opts);
    expect(again.adminCreated).toBe(false);
    expect((await pool.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(1);
  });

  it('eş zamanlı iki açılışta tek kurum ve tek yönetici oluşur', async () => {
    await Promise.all([bootstrap(pool, opts), bootstrap(pool, opts), bootstrap(pool, opts)]);
    expect((await pool.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n).toBe(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(1);
  });

  it('kullanıcılar varsa bilgiler tanımlı olsa bile yeni yönetici açmaz', async () => {
    await bootstrap(pool, opts);
    await bootstrap(pool, { ...opts, adminUsername: 'sonradan', adminPassword: 'BaskaParola-123' });
    const { rows } = await pool.query('SELECT username FROM users');
    expect(rows.map((r) => r.username)).toEqual(['admin']);
  });

  it('yönetici bilgisi yoksa yalnızca kurumu oluşturur ve uyarı verir', async () => {
    const logs: string[] = [];
    const r = await bootstrap(pool, { organizationName: 'Sadece Kurum' }, (m) => logs.push(m));
    expect(r.adminCreated).toBe(false);
    expect((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(0);
    expect(logs.join('\n')).toMatch(/UYARI/);
  });

  it('zayıf parola veya geçersiz kullanıcı adıyla açılışı reddeder ve hiçbir şey kaydetmez', async () => {
    await expect(bootstrap(pool, { ...opts, adminPassword: '123' })).rejects.toThrow(/geçersiz/);
    await expect(bootstrap(pool, { ...opts, adminUsername: 'a b' })).rejects.toThrow(/geçersiz/);
    expect((await pool.query('SELECT count(*)::int AS n FROM organizations')).rows[0].n).toBe(0);
  });
});
