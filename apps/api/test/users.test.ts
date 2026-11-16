import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuthUser } from '../src/modules/auth/sessions.js';
import { createUser, updateUser } from '../src/modules/users/service.js';
import { insertRelative } from './support/fixtures.js';
import {
  ADMIN_PASSWORD,
  USER_PASSWORD,
  client,
  createOtherOrg,
  createWorld,
  login,
  makeApp,
  makePool,
  type World,
} from './support/app.js';

describe('kullanıcı yönetimi', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let admin: ReturnType<typeof client>;
  let user: ReturnType<typeof client>;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
    user = client(app, await login(app, 'ayse', USER_PASSWORD));
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const newUser = { username: 'mehmet', fullName: 'Mehmet Demir', password: 'Mehmet-Parola-1' };

  describe('yetkilendirme (arayüz atlanarak doğrudan API çağrısı)', () => {
    it('girişsiz istek 401, normal kullanıcı 403 alır', async () => {
      const anon = client(app);
      const targets: Array<[string, string, object?]> = [
        ['get', '/api/users'],
        ['get', `/api/users/${w.userId}`],
        ['post', '/api/users', newUser],
        ['patch', `/api/users/${w.userId}`, { role: 'admin' }],
        ['post', `/api/users/${w.userId}/reset-password`],
      ];
      for (const [method, url, body] of targets) {
        const a = await (anon as any)[method](url, body);
        expect(a.statusCode, `anon ${method} ${url}`).toBe(401);
        const u = await (user as any)[method](url, body);
        expect(u.statusCode, `user ${method} ${url}`).toBe(403);
        expect(u.json().error.code).toBe('FORBIDDEN');
      }
    });

    it('normal kullanıcı kendini yönetici yapamaz', async () => {
      const res = await user.patch(`/api/users/${w.userId}`, { role: 'admin' });
      expect(res.statusCode).toBe(403);
      const { rows } = await pool.query(`SELECT role FROM users WHERE id = $1`, [w.userId]);
      expect(rows[0].role).toBe('user');
    });
  });

  describe('oluşturma', () => {
    it('parolayla oluşturur; kullanıcı girebilir; parola/özet yanıtta ve düz halde yoktur', async () => {
      const res = await admin.post('/api/users', newUser);
      expect(res.statusCode).toBe(201);
      expect(res.json().user).toMatchObject({
        username: 'mehmet',
        role: 'user',
        isActive: true,
        mustChangePassword: true,
      });
      expect(res.json().temporaryPassword).toBeUndefined();
      expect(res.body).not.toMatch(/Mehmet-Parola-1|scrypt/);

      const { rows } = await pool.query(`SELECT password_hash FROM users WHERE username = 'mehmet'`);
      expect(rows[0].password_hash).toMatch(/^scrypt\$/);
      expect(rows[0].password_hash).not.toContain('Mehmet-Parola-1');

      expect((await login(app, 'mehmet', 'Mehmet-Parola-1')).length).toBeGreaterThan(10);
    });

    it('parola verilmezse geçici parola üretir ve bir kez gösterir', async () => {
      const res = await admin.post('/api/users', { username: 'zeynep', fullName: 'Zeynep Kaya' });
      expect(res.statusCode).toBe(201);
      const temp = res.json().temporaryPassword as string;
      expect(temp).toHaveLength(12);
      expect(await login(app, 'zeynep', temp)).toBeTruthy();
      // Listede / detayda görünmez.
      const list = await admin.get('/api/users');
      expect(list.body).not.toContain(temp);
    });

    it('kullanıcı adı büyük/küçük harf duyarsız tekildir', async () => {
      await admin.post('/api/users', newUser);
      const dup = await admin.post('/api/users', { ...newUser, username: 'MEHMET' });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('USERNAME_TAKEN');
    });

    it('geçersiz kullanıcı adı, kısa parola ve geçersiz rol alan bazlı hata verir', async () => {
      const bad = await admin.post('/api/users', { username: 'a b', fullName: '', password: 'kisa', role: 'root' });
      expect(bad.statusCode).toBe(400);
      const fields = bad.json().error.details.map((d: { field: string }) => d.field).sort();
      expect(fields).toEqual(['fullName', 'password', 'role', 'username']);
    });

    it('yönetici rolüyle de oluşturulabilir', async () => {
      const res = await admin.post('/api/users', { ...newUser, role: 'admin' });
      expect(res.json().user.role).toBe('admin');
    });
  });

  describe('listeleme ve kurum yalıtımı', () => {
    it('yönetici kendi kurumunun kullanıcılarını görür; başka kurumunkileri göremez/değiştiremez', async () => {
      const other = await createOtherOrg(pool);
      const list = await admin.get('/api/users');
      const names = list.json().users.map((u: { username: string }) => u.username).sort();
      expect(names).toEqual(['admin', 'ayse']);
      expect(list.body).not.toMatch(/password_hash|scrypt/);

      expect((await admin.get(`/api/users/${other.userId}`)).statusCode).toBe(404);
      expect((await admin.patch(`/api/users/${other.userId}`, { isActive: false })).statusCode).toBe(404);
      expect((await admin.post(`/api/users/${other.userId}/reset-password`)).statusCode).toBe(404);
      const { rows } = await pool.query(`SELECT is_active FROM users WHERE id = $1`, [other.userId]);
      expect(rows[0].is_active).toBe(true);
    });

    it('bilinmeyen kimlik 404, geçersiz kimlik 400 döner', async () => {
      expect((await admin.get('/api/users/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
      expect((await admin.get('/api/users/degil')).statusCode).toBe(400);
    });
  });

  describe('güncelleme', () => {
    it('ad ve rolü günceller', async () => {
      const res = await admin.patch(`/api/users/${w.userId}`, { fullName: 'Ayşe Y. Kaya', role: 'admin' });
      expect(res.statusCode).toBe(200);
      expect(res.json().user).toMatchObject({ fullName: 'Ayşe Y. Kaya', role: 'admin' });
    });

    it('boş gövde ve geçersiz rol reddedilir', async () => {
      expect((await admin.patch(`/api/users/${w.userId}`, {})).json().error.code).toBe('EMPTY_UPDATE');
      expect((await admin.patch(`/api/users/${w.userId}`, { role: 'root' })).statusCode).toBe(400);
    });

    it('izin verilmeyen alanlar (parola özeti, kurum) yok sayılır', async () => {
      const other = await createOtherOrg(pool);
      const res = await admin.patch(`/api/users/${w.userId}`, {
        fullName: 'Yeni Ad',
        passwordHash: 'x',
        organizationId: other.orgId,
      });
      expect(res.statusCode).toBe(200);
      const { rows } = await pool.query(`SELECT organization_id, password_hash FROM users WHERE id = $1`, [w.userId]);
      expect(rows[0].organization_id).toBe(w.orgId);
      expect(rows[0].password_hash).toMatch(/^scrypt\$/);
    });

    it('kullanıcıyı pasifleştirince girişi engellenir ve açık oturumu kapanır', async () => {
      const res = await admin.patch(`/api/users/${w.userId}`, { isActive: false });
      expect(res.json().user.isActive).toBe(false);
      expect((await user.get('/api/auth/me')).statusCode).toBe(401);
      await expect(login(app, 'ayse', USER_PASSWORD)).rejects.toThrow(/401/);

      // Yeniden etkinleştirince tekrar girebilir.
      await admin.patch(`/api/users/${w.userId}`, { isActive: true });
      expect(await login(app, 'ayse', USER_PASSWORD)).toBeTruthy();
    });

    it('kullanıcı adı değiştirilebilir; çakışma 409 verir', async () => {
      await admin.post('/api/users', newUser);
      expect((await admin.patch(`/api/users/${w.userId}`, { username: 'ayse.yilmaz' })).statusCode).toBe(200);
      const clash = await admin.patch(`/api/users/${w.userId}`, { username: 'Mehmet' });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().error.code).toBe('USERNAME_TAKEN');
    });
  });

  describe('yönetici kilitlenmesinin önlenmesi', () => {
    it('yönetici kendini pasifleştiremez veya yetkisini düşüremez', async () => {
      const a = await admin.patch(`/api/users/${w.adminId}`, { isActive: false });
      expect(a.statusCode).toBe(409);
      expect(a.json().error.code).toBe('SELF_LOCKOUT');
      const b = await admin.patch(`/api/users/${w.adminId}`, { role: 'user' });
      expect(b.json().error.code).toBe('SELF_LOCKOUT');
      // Adını değiştirmek serbesttir.
      expect((await admin.patch(`/api/users/${w.adminId}`, { fullName: 'Baş Yönetici' })).statusCode).toBe(200);
    });

    it('API: iki yönetici aynı anda birbirini düşürmeye çalışırsa yalnızca biri başarılı olur, en az bir yönetici kalır', async () => {
      const bRes = await admin.post('/api/users', { ...newUser, role: 'admin', password: 'Mehmet-Parola-1' });
      const bId = bRes.json().user.id as string;
      const bClient = client(app, await login(app, 'mehmet', 'Mehmet-Parola-1'));
      await bClient.post('/api/auth/change-password', { currentPassword: 'Mehmet-Parola-1', newPassword: 'Mehmet-Yeni-2' });

      const [r1, r2] = await Promise.all([
        admin.patch(`/api/users/${bId}`, { role: 'user' }),
        bClient.patch(`/api/users/${w.adminId}`, { role: 'user' }),
      ]);
      // Zamanlamaya göre kaybeden ya yetki kontrolünde (403: artık yönetici değil) ya da kilit yolunda (409) düşer.
      const codes = [r1.statusCode, r2.statusCode].sort();
      expect(codes[0]).toBe(200);
      expect([403, 409]).toContain(codes[1]);

      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND is_active`);
      expect(rows[0].n).toBe(1);
    });

    it('servis: yetki kontrolü atlansa bile eş zamanlı karşılıklı düşürmede kilit yolu en az bir yönetici bırakır (25 tekrar, kilitlenme yok)', async () => {
      const b = await createUser(pool, {
        organizationId: w.orgId,
        username: 'yonetici2',
        fullName: 'İkinci Yönetici',
        password: 'Ikinci-Parola-1',
        role: 'admin',
        mustChangePassword: false,
      });
      const as = (id: string, username: string): AuthUser => ({
        id,
        organizationId: w.orgId,
        username,
        fullName: username,
        role: 'admin',
        mustChangePassword: false,
        sessionId: 'x',
      });
      const actorA = as(w.adminId, 'admin');
      const actorB = as(b.id, 'yonetici2');

      for (let i = 0; i < 25; i++) {
        await pool.query(`UPDATE users SET role = 'admin', is_active = true WHERE id IN ($1, $2)`, [w.adminId, b.id]);
        const results = await Promise.allSettled([
          updateUser(pool, actorA, b.id, { role: 'user' }),
          updateUser(pool, actorB, w.adminId, { isActive: false }),
        ]);
        const ok = results.filter((r) => r.status === 'fulfilled');
        const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(ok, `tur ${i}`).toHaveLength(1);
        expect(bad[0]!.reason).toMatchObject({ code: 'LAST_ADMIN', statusCode: 409 });
        const { rows } = await pool.query(`SELECT count(*)::int AS n FROM users WHERE role = 'admin' AND is_active`);
        expect(rows[0].n, `tur ${i}`).toBe(1);
      }
    });
  });

  describe('pasifleştirirken rezervasyonların akıbeti', () => {
    let roomId: string;
    const mk = (fromMin: number, toMin: number, status: 'active' | 'cancelled' = 'active') =>
      insertRelative(pool, { roomId, userId: w.userId }, fromMin, toMin, { status });

    beforeEach(async () => {
      const b = (
        await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Merkez') RETURNING id`, [w.orgId])
      ).rows[0]!.id;
      roomId = (
        await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Oda A', 8) RETURNING id`, [b])
      ).rows[0]!.id;
    });

    const statusOf = async (id: string) =>
      (await pool.query(`SELECT status, cancelled_by, ends_at <= now() AS finished FROM reservations WHERE id = $1`, [id])).rows[0];

    it('kullanıcı listesi bitmemiş aktif rezervasyon sayısını verir (iptal ve biten sayılmaz)', async () => {
      await mk(60, 120);
      await mk(-30, 30);
      await mk(200, 260, 'cancelled');
      await mk(-120, -60);
      const list = (await admin.get('/api/users')).json().users;
      expect(list.find((u: { username: string }) => u.username === 'ayse').upcomingReservations).toBe(2);
      expect(list.find((u: { username: string }) => u.username === 'admin').upcomingReservations).toBe(0);
      expect((await admin.get(`/api/users/${w.userId}`)).json().user.upcomingReservations).toBe(2);
    });

    it('seçenek verilirse gelecek rezervasyonlar iptal, devam eden bitirilir, biten ve iptal olan dokunulmaz', async () => {
      const future = await mk(60, 120);
      const ongoing = await mk(-30, 30);
      const ended = await mk(-120, -60);
      const alreadyCancelled = await mk(200, 260, 'cancelled');

      const res = await admin.patch(`/api/users/${w.userId}`, { isActive: false, cancelFutureReservations: true });
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json().released).toEqual({ cancelled: 1, ended: 1 });
      expect(res.json().user).toMatchObject({ isActive: false, upcomingReservations: 0 });

      expect(await statusOf(future)).toMatchObject({ status: 'cancelled', cancelled_by: w.adminId });
      expect(await statusOf(ongoing)).toMatchObject({ status: 'active', finished: true });
      expect(await statusOf(ended)).toMatchObject({ status: 'active', finished: true });
      expect((await statusOf(alreadyCancelled)).status).toBe('cancelled');
      expect((await user.get('/api/auth/me')).statusCode).toBe(401);

      // Oda hemen yeniden alınabilir.
      const rebook = await admin.post('/api/reservations', {
        roomId,
        title: 'Yeni',
        startsAt: new Date(Math.floor(Date.now() / 60_000) * 60_000 + 60 * 60_000).toISOString(),
        endsAt: new Date(Math.floor(Date.now() / 60_000) * 60_000 + 120 * 60_000).toISOString(),
      });
      expect(rebook.statusCode, rebook.body).toBe(201);

      const audit = (await admin.get('/api/audit?limit=20')).json().entries.find((e: { action: string }) => e.action === 'user.update');
      expect(audit.details.released).toEqual({ cancelled: 1, ended: 1 });
    });

    it('seçenek verilmezse rezervasyonlar olduğu gibi kalır', async () => {
      const future = await mk(60, 120);
      const res = await admin.patch(`/api/users/${w.userId}`, { isActive: false });
      expect(res.json().released).toEqual({ cancelled: 0, ended: 0 });
      expect(res.json().user.upcomingReservations).toBe(1);
      expect((await statusOf(future)).status).toBe('active');
    });

    it('pasifleştirme dışında bir güncellemede seçenek etkisizdir; tek başına gönderilirse EMPTY_UPDATE', async () => {
      const future = await mk(60, 120);
      const res = await admin.patch(`/api/users/${w.userId}`, { fullName: 'Yeni Ad', cancelFutureReservations: true });
      expect(res.json().released).toEqual({ cancelled: 0, ended: 0 });
      expect((await statusOf(future)).status).toBe('active');
      expect((await admin.patch(`/api/users/${w.userId}`, { cancelFutureReservations: true })).json().error.code).toBe('EMPTY_UPDATE');
    });

    it('yönetici kendini pasifleştiremez: rezervasyonları da etkilenmez', async () => {
      const own = await insertRelative(pool, { roomId, userId: w.adminId }, 60, 120);
      const res = await admin.patch(`/api/users/${w.adminId}`, { isActive: false, cancelFutureReservations: true });
      expect(res.json().error.code).toBe('SELF_LOCKOUT');
      expect((await statusOf(own)).status).toBe('active');
    });
  });

  describe('parola sıfırlama', () => {
    it('geçici parola üretir; eski parola ve açık oturumlar geçersiz olur; ilk girişte değişim zorunludur', async () => {
      const res = await admin.post(`/api/users/${w.userId}/reset-password`);
      expect(res.statusCode).toBe(200);
      const temp = res.json().temporaryPassword as string;
      expect(temp).toHaveLength(12);

      expect((await user.get('/api/auth/me')).statusCode).toBe(401);
      await expect(login(app, 'ayse', USER_PASSWORD)).rejects.toThrow(/401/);

      const sid = await login(app, 'ayse', temp);
      const me = await client(app, sid).get('/api/auth/me');
      expect(me.json().user.mustChangePassword).toBe(true);
      expect((await client(app, sid).get('/api/rooms')).json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    });

    it('yönetici parolayı kendisi belirleyebilir', async () => {
      const res = await admin.post(`/api/users/${w.userId}/reset-password`, { password: 'Belirlenen-Parola-9' });
      expect(res.json()).toEqual({});
      expect(await login(app, 'ayse', 'Belirlenen-Parola-9')).toBeTruthy();
    });

    it('zayıf parola reddedilir', async () => {
      const res = await admin.post(`/api/users/${w.userId}/reset-password`, { password: '123' });
      expect(res.statusCode).toBe(400);
    });
  });
});
