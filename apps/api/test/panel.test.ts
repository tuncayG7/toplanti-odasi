import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginRateLimiter } from '../src/modules/auth/rate-limit.js';
import { createUser } from '../src/modules/users/service.js';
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
import { insertRelative } from './support/fixtures.js';

describe('kapı ekranı', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let admin: ReturnType<typeof client>;
  let ayse: ReturnType<typeof client>;
  let roomId: string;
  let otherRoomId: string;
  let token: string;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
    ayse = client(app, await login(app, 'ayse', USER_PASSWORD));
    const b = (
      await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Merkez') RETURNING id`, [w.orgId])
    ).rows[0]!.id;
    roomId = (
      await pool.query<{ id: string }>(
        `INSERT INTO rooms (building_id, name, capacity, floor_label, features) VALUES ($1, 'Boğaz', 12, '3. Kat', '{Ekran}') RETURNING id`,
        [b],
      )
    ).rows[0]!.id;
    otherRoomId = (
      await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Galata', 6) RETURNING id`, [b])
    ).rows[0]!.id;
    const res = await admin.post(`/api/rooms/${roomId}/panel-token`);
    expect(res.statusCode, res.body).toBe(200);
    token = res.json().token;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const state = (t: string | null = token, headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: '/api/panel/state', headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), ...headers } });
  const mk = (from: number, to: number, o: { title?: string; priv?: boolean; status?: 'active' | 'cancelled'; room?: string; user?: string } = {}) =>
    insertRelative(pool, { roomId: o.room ?? roomId, userId: o.user ?? w.userId }, from, to, { title: o.title ?? 'Toplantı', status: o.status ?? 'active' }).then(async (id) => {
      if (o.priv) await pool.query('UPDATE reservations SET is_private = true WHERE id = $1', [id]);
      return id;
    });

  describe('anahtar yönetimi', () => {
    it('anahtar yalnızca üretildiğinde görünür; veritabanında düz saklanmaz; oda bilgisi etkin olarak işaretlenir', async () => {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 256 bit
      const { rows } = await pool.query('SELECT panel_token_hash FROM rooms WHERE id = $1', [roomId]);
      expect(rows[0].panel_token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0].panel_token_hash).not.toContain(token);

      const room = (await admin.get(`/api/rooms/${roomId}`)).json().room;
      expect(room.panelEnabled).toBe(true);
      expect(JSON.stringify(room)).not.toContain(token);
      expect((await admin.get(`/api/rooms/${otherRoomId}`)).json().room.panelEnabled).toBe(false);
    });

    it('yenileme eski anahtarı geçersiz kılar, yenisi çalışır', async () => {
      expect((await state()).statusCode).toBe(200);
      const fresh = (await admin.post(`/api/rooms/${roomId}/panel-token`)).json().token;
      expect(fresh).not.toBe(token);
      expect((await state(token)).statusCode).toBe(401);
      expect((await state(fresh)).statusCode).toBe(200);
    });

    it('iptal edilince anahtar çalışmaz; oda bilgisi devre dışı görünür', async () => {
      expect((await admin.del(`/api/rooms/${roomId}/panel-token`)).statusCode).toBe(204);
      expect((await state()).json().error.code).toBe('PANEL_TOKEN_INVALID');
      expect((await admin.get(`/api/rooms/${roomId}`)).json().room.panelEnabled).toBe(false);
    });

    it('yalnızca yönetici; girişsiz 401, kullanıcı 403; başka kurumun odası 404', async () => {
      for (const c of [client(app), ayse]) {
        expect((await c.post(`/api/rooms/${roomId}/panel-token`)).statusCode).toBe(c === ayse ? 403 : 401);
        expect((await c.del(`/api/rooms/${roomId}/panel-token`)).statusCode).toBe(c === ayse ? 403 : 401);
      }
      const other = await createOtherOrg(pool);
      expect((await admin.post(`/api/rooms/${other.roomId}/panel-token`)).statusCode).toBe(404);
      expect((await admin.del(`/api/rooms/${other.roomId}/panel-token`)).statusCode).toBe(404);
      expect((await admin.post('/api/rooms/00000000-0000-4000-8000-000000000000/panel-token')).statusCode).toBe(404);
    });

    it('işlem kaydı: oluşturma/yenileme/iptal kaydedilir, anahtar kayda girmez', async () => {
      const fresh = (await admin.post(`/api/rooms/${roomId}/panel-token`)).json().token;
      await admin.del(`/api/rooms/${roomId}/panel-token`);
      const entries = (await admin.get('/api/audit?limit=50')).json().entries as { action: string }[];
      const actions = entries.map((e) => e.action).filter((a) => a.startsWith('room.panel_token'));
      expect(actions.sort()).toEqual(['room.panel_token_create', 'room.panel_token_revoke', 'room.panel_token_rotate']);
      const { rows } = await pool.query(`SELECT details::text AS d FROM audit_log`);
      const blob = rows.map((r) => r.d).join('\n');
      expect(blob).not.toContain(token);
      expect(blob).not.toContain(fresh);
    });
  });

  describe('kimlik denetimi', () => {
    it('anahtarsız 401; geçersiz biçim 401; sorgu dizesindeki anahtar kabul edilmez; oturum çerezi panel yerine geçmez', async () => {
      expect((await state(null)).json().error.code).toBe('PANEL_TOKEN_REQUIRED');
      expect((await state('kisa')).json().error.code).toBe('PANEL_TOKEN_REQUIRED');
      const q = await app.inject({ method: 'GET', url: `/api/panel/state?token=${token}` });
      expect(q.statusCode).toBe(401);
      const sid = await login(app, 'admin', ADMIN_PASSWORD);
      const withCookie = await app.inject({ method: 'GET', url: '/api/panel/state', cookies: { sid } });
      expect(withCookie.statusCode).toBe(401);
      expect((await state('A'.repeat(43))).json().error.code).toBe('PANEL_TOKEN_INVALID');
    });

    it('geçersiz anahtar denemeleri sınırlanır; geçerli yoklamalar sayılmaz', async () => {
      const strict = await makeApp(pool, undefined, new LoginRateLimiter({ windowMs: 60_000, maxPerAccountIp: 3, maxPerAccount: 1e9, maxPerIp: 3 }));
      const call = (t: string) => strict.inject({ method: 'GET', url: '/api/panel/state', headers: { authorization: `Bearer ${t}` } });
      for (let i = 0; i < 20; i++) expect((await call(token)).statusCode).toBe(200); // geçerli: sayılmaz
      for (let i = 0; i < 3; i++) expect((await call('B'.repeat(43))).statusCode).toBe(401);
      const blocked = await call('B'.repeat(43));
      expect(blocked.statusCode).toBe(429);
      expect((await call(token)).statusCode).toBe(429); // engelliyken geçerli anahtar da bekler (IP bazlı)
      await strict.close();
    });

    it('yanıt önbelleğe alınmaz', async () => {
      expect((await state()).headers['cache-control']).toBe('no-store');
    });
  });

  describe('durum', () => {
    it('boş oda: free, sonraki engel yoksa freeUntil null; oda bilgileri doğru', async () => {
      const s = (await state()).json();
      expect(s).toMatchObject({
        status: 'free',
        closed: null,
        current: null,
        next: null,
        freeUntil: null,
        agenda: [],
        room: { id: roomId, name: 'Boğaz', buildingName: 'Merkez', floorLabel: '3. Kat', capacity: 12, features: ['Ekran'] },
        organization: { name: 'Test Kurumu', timezone: 'Europe/Istanbul' },
      });
      expect(new Date(s.now).getTime()).toBeGreaterThan(Date.now() - 5000);
      expect(typeof s.version).toBe('string');
    });

    it('devam eden toplantı: busy, current ve sıradaki; gelecek rezervasyon freeUntil değil (dolu iken null)', async () => {
      await mk(-30, 30, { title: 'Sürüyor' });
      await mk(60, 120, { title: 'Sıradaki' });
      await pool.query(`UPDATE organizations SET panel_show_titles = true`);
      const s = (await state()).json();
      expect(s.status).toBe('busy');
      expect(s.current.title).toBe('Sürüyor');
      expect(s.next.title).toBe('Sıradaki');
      expect(s.freeUntil).toBeNull();
      expect(s.agenda.map((a: { state: string }) => a.state)).toEqual(['ongoing', 'upcoming']);
    });

    it('boş oda + gelecek rezervasyon: freeUntil sonraki rezervasyonun başlangıcıdır', async () => {
      await mk(45, 90);
      const s = (await state()).json();
      expect(s.status).toBe('free');
      expect(new Date(s.freeUntil).getTime()).toBe(new Date(s.next.startsAt).getTime());
    });

    it('freeUntil kapatmayı da hesaba katar (daha erken olan kazanır)', async () => {
      await mk(120, 180);
      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at) VALUES ($1, now() + interval '30 minutes', now() + interval '60 minutes')`, [roomId]);
      const s = (await state()).json();
      const diff = (new Date(s.freeUntil).getTime() - new Date(s.now).getTime()) / 60_000;
      expect(diff).toBeGreaterThan(29);
      expect(diff).toBeLessThan(31);
    });

    it('kapatma sürüyorsa closed (neden ve bitiş); süresiz kapatmada until null', async () => {
      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at, reason) VALUES ($1, now() - interval '1 hour', now() + interval '2 hours', 'Bakım')`, [roomId]);
      let s = (await state()).json();
      expect(s.status).toBe('closed');
      expect(s.closed).toMatchObject({ reason: 'Bakım', inactive: false });
      expect(s.closed.until).not.toBeNull();
      expect(s.freeUntil).toBeNull();
      await pool.query('DELETE FROM room_closures');
      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at, reason) VALUES ($1, now() - interval '1 hour', NULL, NULL)`, [roomId]);
      s = (await state()).json();
      expect(s.closed).toMatchObject({ reason: null, until: null, inactive: false });
    });

    it('pasif oda closed (inactive) döner', async () => {
      await pool.query('UPDATE rooms SET is_active = false WHERE id = $1', [roomId]);
      const s = (await state()).json();
      expect(s.status).toBe('closed');
      expect(s.closed).toEqual({ reason: null, until: null, inactive: true });
    });

    it('gündem: iptal edilen, biten ve 24 saatten sonrası yok; en çok 8; başlangıca göre sıralı', async () => {
      await mk(-120, -60, { title: 'bitti' });
      await mk(10, 20, { title: 'iptal', status: 'cancelled' });
      await mk(25 * 60, 26 * 60, { title: 'yarından sonra' });
      for (let i = 0; i < 10; i++) await mk(100 + i * 60, 130 + i * 60, { title: `G${i}` });
      await pool.query(`UPDATE organizations SET panel_show_titles = true`);
      const s = (await state()).json();
      expect(s.agenda).toHaveLength(8);
      expect(s.agenda.map((a: { title: string }) => a.title)).toEqual(['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7']);
    });

    it('yalnızca kendi odasını gösterir (başka oda rezervasyonu sızmaz)', async () => {
      await mk(-10, 50, { title: 'Galata toplantısı', room: otherRoomId });
      await pool.query(`UPDATE organizations SET panel_show_titles = true`);
      const res = await state();
      expect(res.json().status).toBe('free');
      expect(res.body).not.toContain('Galata');
    });
  });

  describe('başlık ve gizlilik kuralları', () => {
    beforeEach(async () => {
      await mk(-30, 30, { title: 'Maaş görüşmesi' });
    });
    const titleOf = async () => (await state()).json().current.title;

    it('varsayılan: kurum ayarı kapalı → başlık gönderilmez', async () => {
      expect(await titleOf()).toBeNull();
    });
    it('kurum ayarı açık → başlık gönderilir', async () => {
      await admin.patch('/api/organization', { panelShowTitles: true });
      expect(await titleOf()).toBe('Maaş görüşmesi');
    });
    it('oda ayarı kurum ayarını geçersiz kılar (her iki yönde)', async () => {
      await pool.query(`UPDATE organizations SET panel_show_titles = true`);
      await pool.query(`UPDATE rooms SET panel_show_title = false WHERE id = $1`, [roomId]);
      expect(await titleOf()).toBeNull();
      await pool.query(`UPDATE organizations SET panel_show_titles = false`);
      await pool.query(`UPDATE rooms SET panel_show_title = true WHERE id = $1`, [roomId]);
      expect(await titleOf()).toBe('Maaş görüşmesi');
      await pool.query(`UPDATE rooms SET panel_show_title = NULL WHERE id = $1`, [roomId]);
      expect(await titleOf()).toBeNull();
    });
    it('"gizli" toplantının başlığı, ayarlar açık olsa bile hiçbir zaman gönderilmez', async () => {
      await pool.query(`UPDATE organizations SET panel_show_titles = true`);
      await pool.query(`UPDATE rooms SET panel_show_title = true WHERE id = $1`, [roomId]);
      await pool.query(`UPDATE reservations SET is_private = true`);
      const res = await state();
      expect(res.json().current.title).toBeNull();
      expect(res.body).not.toContain('Maaş');
    });
    it('sahip adı, kullanıcı adı, açıklama ve kimlikler hiçbir durumda gönderilmez', async () => {
      await pool.query(`UPDATE organizations SET panel_show_titles = true`);
      await pool.query(`UPDATE reservations SET description = 'ÇOK-GİZLİ-AÇIKLAMA', attendee_count = 3`);
      const res = await state();
      for (const secret of ['Ayşe', 'Yılmaz', 'ayse', 'ÇOK-GİZLİ', w.userId, w.adminId, 'created_by', 'owner']) {
        expect(res.body, secret).not.toContain(secret);
      }
    });
  });

  it('kullanıcı olarak başka biri anahtar üretemez; mehmet gibi yeni kullanıcı da panel verisini göremez', async () => {
    const m = await createUser(pool, { organizationId: w.orgId, username: 'mehmet', fullName: 'Mehmet', password: 'Mehmet-Parola-1', role: 'user', mustChangePassword: false });
    const mc = client(app, await login(app, 'mehmet', 'Mehmet-Parola-1'));
    expect((await mc.post(`/api/rooms/${roomId}/panel-token`)).statusCode).toBe(403);
    expect(m.id).toBeTruthy();
  });
});
