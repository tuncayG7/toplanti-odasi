import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginRateLimiter } from '../src/modules/auth/rate-limit.js';
import {
  ADMIN_PASSWORD,
  USER_PASSWORD,
  client,
  createWorld,
  login,
  makeApp,
  makePool,
  type World,
} from './support/app.js';

describe('kimlik doğrulama ve oturum', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const loginReq = (username: string, password: string, headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, headers });

  it('doğru bilgilerle giriş yapar; çerez httpOnly/SameSite=Lax; /me kullanıcıyı döner', async () => {
    const res = await loginReq('AYSE', USER_PASSWORD); // kullanıcı adı büyük/küçük harf duyarsız
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === 'sid');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie!.expires).toBeInstanceOf(Date);
    expect(res.json().user).toMatchObject({ username: 'ayse', fullName: 'Ayşe Yılmaz', role: 'user' });
    expect(res.body).not.toMatch(/password_hash|passwordHash|scrypt/);

    const me = await client(app, cookie!.value).get('/api/auth/me');
    expect(me.statusCode).toBe(200);
    expect(me.json().user.username).toBe('ayse');
  });

  it('oturum belirteci veritabanında düz saklanmaz (yalnızca SHA-256 özeti)', async () => {
    const sid = await login(app, 'ayse', USER_PASSWORD);
    const { rows } = await pool.query<{ id: string }>('SELECT id FROM sessions');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toBe(sid);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('yanlış parola ile bilinmeyen kullanıcı birebir aynı yanıtı verir', async () => {
    const wrongPw = await loginReq('ayse', 'yanlis-parola');
    const unknown = await loginReq('yok-boyle-biri', 'yanlis-parola');
    expect(wrongPw.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrongPw.json()).toEqual(unknown.json());
    expect(wrongPw.json().error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPw.cookies).toHaveLength(0);
  });

  it('pasif kullanıcı doğru parolayla bile giriş yapamaz', async () => {
    await pool.query(`UPDATE users SET is_active = false WHERE username = 'ayse'`);
    const res = await loginReq('ayse', USER_PASSWORD);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
  });

  it('çıkış yapınca oturum geçersiz olur', async () => {
    const sid = await login(app, 'ayse', USER_PASSWORD);
    const out = await client(app, sid).post('/api/auth/logout');
    expect(out.statusCode).toBe(204);
    expect((await client(app, sid).get('/api/auth/me')).statusCode).toBe(401);
    const { rows } = await pool.query('SELECT 1 FROM sessions');
    expect(rows).toHaveLength(0);
  });

  it('çerez yokken veya çerez geçersizken korumalı yollar 401 döner', async () => {
    expect((await client(app).get('/api/auth/me')).statusCode).toBe(401);
    expect((await client(app, 'uydurma-belirtec').get('/api/rooms')).statusCode).toBe(401);
    expect((await client(app).get('/api/buildings')).statusCode).toBe(401);
  });

  it('süresi dolan oturum reddedilir', async () => {
    const sid = await login(app, 'ayse', USER_PASSWORD);
    await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 minute'`);
    expect((await client(app, sid).get('/api/auth/me')).statusCode).toBe(401);
  });

  it('hesap pasifleştirilince açık oturum da geçersiz olur', async () => {
    const sid = await login(app, 'ayse', USER_PASSWORD);
    await pool.query(`UPDATE users SET is_active = false WHERE username = 'ayse'`);
    expect((await client(app, sid).get('/api/auth/me')).statusCode).toBe(401);
  });

  it('API yanıtları önbelleğe alınmaz', async () => {
    const sid = await login(app, 'ayse', USER_PASSWORD);
    const res = await client(app, sid).get('/api/auth/me');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  describe('giriş denemesi sınırı', () => {
    it('5 başarısız denemeden sonra 429 + Retry-After; doğru parola da reddedilir', async () => {
      const strict = await makeApp(
        pool,
        new LoginRateLimiter({ windowMs: 60_000, maxPerAccountIp: 5, maxPerAccount: 20, maxPerIp: 50 }),
      );
      const attempt = (pw: string) =>
        strict.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ayse', password: pw } });
      for (let i = 0; i < 5; i++) expect((await attempt('yanlis')).statusCode).toBe(401);

      const blocked = await attempt(USER_PASSWORD);
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('TOO_MANY_ATTEMPTS');
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(blocked.cookies).toHaveLength(0);

      // Aynı IP'den başka hesap etkilenmez.
      const other = await strict.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: ADMIN_PASSWORD },
      });
      expect(other.statusCode).toBe(200);
      await strict.close();
    });
  });

  describe('parola değiştirme', () => {
    it('mevcut parola yanlışsa reddeder', async () => {
      const sid = await login(app, 'ayse', USER_PASSWORD);
      const res = await client(app, sid).post('/api/auth/change-password', {
        currentPassword: 'yanlis',
        newPassword: 'YeniParola456',
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('INVALID_CURRENT_PASSWORD');
    });

    it('zayıf (kısa) ve aynı parolayı reddeder', async () => {
      const sid = await login(app, 'ayse', USER_PASSWORD);
      const c = client(app, sid);
      const short = await c.post('/api/auth/change-password', { currentPassword: USER_PASSWORD, newPassword: 'kisa' });
      expect(short.statusCode).toBe(400);
      expect(short.json().error.details[0].field).toBe('newPassword');
      const same = await c.post('/api/auth/change-password', {
        currentPassword: USER_PASSWORD,
        newPassword: USER_PASSWORD,
      });
      expect(same.json().error.code).toBe('PASSWORD_UNCHANGED');
    });

    it('başarılıysa diğer oturumları kapatır, bu oturumu korur; eski parola artık çalışmaz', async () => {
      const sid1 = await login(app, 'ayse', USER_PASSWORD);
      const sid2 = await login(app, 'ayse', USER_PASSWORD);
      const res = await client(app, sid1).post('/api/auth/change-password', {
        currentPassword: USER_PASSWORD,
        newPassword: 'YeniParola456',
      });
      expect(res.statusCode).toBe(204);
      expect((await client(app, sid1).get('/api/auth/me')).statusCode).toBe(200);
      expect((await client(app, sid2).get('/api/auth/me')).statusCode).toBe(401);
      expect((await loginReq('ayse', USER_PASSWORD)).statusCode).toBe(401);
      expect((await loginReq('ayse', 'YeniParola456')).statusCode).toBe(200);
    });
  });

  describe('zorunlu parola değişimi', () => {
    it('parolasını değiştirmeden diğer API\'lere erişemez; değiştirince erişir', async () => {
      await pool.query(`UPDATE users SET must_change_password = true WHERE username = 'ayse'`);
      const sid = await login(app, 'ayse', USER_PASSWORD);
      const c = client(app, sid);

      const blocked = await c.get('/api/rooms');
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect((await c.get('/api/buildings')).statusCode).toBe(403);

      const me = await c.get('/api/auth/me');
      expect(me.statusCode).toBe(200);
      expect(me.json().user.mustChangePassword).toBe(true);

      await c.post('/api/auth/change-password', { currentPassword: USER_PASSWORD, newPassword: 'YeniParola456' });
      expect((await c.get('/api/rooms')).statusCode).toBe(200);
    });
  });

  describe('çapraz site isteği (CSRF) savunması', () => {
    it('yabancı Origin ile durum değiştiren istek engellenir', async () => {
      const res = await loginReq('ayse', USER_PASSWORD, { host: 'rooms.local', origin: 'http://evil.example' });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('CROSS_ORIGIN_BLOCKED');
      expect(res.cookies).toHaveLength(0);
    });

    it('"null" veya bozuk Origin engellenir', async () => {
      expect((await loginReq('ayse', USER_PASSWORD, { host: 'rooms.local', origin: 'null' })).statusCode).toBe(403);
    });

    it('aynı kaynaktan gelen Origin geçer', async () => {
      const res = await loginReq('ayse', USER_PASSWORD, { host: 'rooms.local', origin: 'http://rooms.local' });
      expect(res.statusCode).toBe(200);
    });

    it('JSON olmayan içerik türü (form/metin) reddedilir', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'text/plain' },
        payload: 'username=ayse&password=x',
      });
      expect(res.statusCode).toBe(415);
    });

    it('form (urlencoded) ve multipart içerik türleri de 415 ile reddedilir; charset ekli JSON kabul edilir', async () => {
      for (const type of ['application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/html']) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          headers: { 'content-type': type },
          payload: 'username=ayse&password=x',
        });
        expect(res.statusCode, type).toBe(415);
        expect(res.json().error.message).toMatch(/JSON/);
      }
      const ok = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        payload: JSON.stringify({ username: 'ayse', password: USER_PASSWORD }),
      });
      expect(ok.statusCode).toBe(200);
    });

    it('okuma istekleri (GET) Origin kontrolünden etkilenmez', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: 'rooms.local', origin: 'http://baska.example' },
      });
      expect(res.statusCode).toBe(200);
    });
  });

  it('aşırı büyük istek gövdesi 413 ile reddedilir; büyük ama sınır içindeki dizi hızlıca doğrulanır', async () => {
    const sid = await login(app, 'admin', ADMIN_PASSWORD);
    const c = client(app, sid);
    const b = await c.post('/api/buildings', { name: 'Merkez' });
    const buildingId = b.json().building.id as string;

    const huge = await c.post('/api/rooms', { buildingId, name: 'X', capacity: 2, features: Array(30_000).fill('ekran') });
    expect(huge.statusCode).toBe(413);
    expect(huge.json().error.message).toBe('İstek çok büyük.');

    const t0 = Date.now();
    const many = await c.post('/api/rooms', { buildingId, name: 'X', capacity: 2, features: Array(5_000).fill('e') });
    expect(many.statusCode).toBe(400);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('bozuk JSON gövdesi iç ayrıntı sızdırmadan 400 döner', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{bozuk',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe('İstek geçersiz.');
    expect(w.orgId).toBeTruthy();
  });
});
