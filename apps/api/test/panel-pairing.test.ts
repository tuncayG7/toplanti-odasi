import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LoginRateLimiter } from '../src/modules/auth/rate-limit.js';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  MAX_PENDING_PAIRINGS,
  OFFLINE_AFTER_SECONDS,
  formatCode,
  generateCode,
  normalizeCode,
} from '../src/modules/panel/pairing.js';
import { ADMIN_PASSWORD, USER_PASSWORD, client, createOtherOrg, createWorld, login, makeApp, makePool, type World } from './support/app.js';

const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');
const CODE_RE = /^[2-9A-HJKMNP-Z]{3}-[2-9A-HJKMNP-Z]{3}$/;

describe('eşleştirme kodu: saf işlevler', () => {
  it('alfabe karışan karakterleri içermez; kod uzunluğu 6', () => {
    for (const ch of '01OIL') expect(CODE_ALPHABET).not.toContain(ch);
    expect(CODE_ALPHABET).toHaveLength(31);
    for (let i = 0; i < 200; i++) {
      const c = generateCode();
      expect(c).toHaveLength(CODE_LENGTH);
      expect([...c].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
    }
  });
  it('üretilen kodlar çeşitlidir', () => {
    expect(new Set(Array.from({ length: 300 }, generateCode)).size).toBeGreaterThan(290);
  });
  it('yazım biçimleri normalleşir', () => {
    expect(normalizeCode('k7m-2q9')).toBe('K7M2Q9');
    expect(normalizeCode(' K7M 2Q9 ')).toBe('K7M2Q9');
    expect(normalizeCode('K7M2Q9')).toBe('K7M2Q9');
    expect(formatCode('K7M2Q9')).toBe('K7M-2Q9');
  });
});

describe('kapı ekranı eşleştirme ve ekran listesi', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let admin: ReturnType<typeof client>;
  let ayse: ReturnType<typeof client>;
  let anon: ReturnType<typeof client>;
  let buildingId: string;
  let roomId: string;
  let room2Id: string;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
    ayse = client(app, await login(app, 'ayse', USER_PASSWORD));
    anon = client(app);
    buildingId = (await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Merkez') RETURNING id`, [w.orgId])).rows[0]!.id;
    roomId = (await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Boğaz', 12) RETURNING id`, [buildingId])).rows[0]!.id;
    room2Id = (await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Galata', 6) RETURNING id`, [buildingId])).rows[0]!.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const openPairing = async (headers: Record<string, string> = {}) => {
    const res = await app.inject({ method: 'POST', url: '/api/panel/pairings', headers });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as { code: string; token: string; expiresAt: string; expiresInSeconds: number };
  };
  const poll = (token: string | null) =>
    app.inject({ method: 'GET', url: '/api/panel/pairing', headers: token ? { authorization: `Bearer ${token}` } : {} });
  const state = (token: string) => app.inject({ method: 'GET', url: '/api/panel/state', headers: { authorization: `Bearer ${token}` } });
  const claim = (c: ReturnType<typeof client>, code: string, room = roomId) => c.post('/api/panel/pairings/claim', { code, roomId: room });

  describe('tablet tarafı', () => {
    it('kimliksiz kod açılır; kod biçimi doğru, anahtarın yalnızca özeti saklanır', async () => {
      const p = await openPairing({ 'user-agent': 'Mozilla/5.0 (Linux; Android 13) Chrome/120' });
      expect(p.code).toMatch(CODE_RE);
      expect(p.token.length).toBeGreaterThanOrEqual(40);
      expect(p.expiresInSeconds).toBe(600);
      const ttl = new Date(p.expiresAt).getTime() - Date.now();
      expect(ttl).toBeGreaterThan(590_000);
      expect(ttl).toBeLessThanOrEqual(600_500);
      const row = (await pool.query(`SELECT token_hash, user_agent, created_ip, claimed_at FROM panel_pairings`)).rows[0]!;
      expect(row.token_hash).toBe(sha256(p.token));
      expect(row.token_hash).not.toBe(p.token);
      expect(JSON.stringify(row)).not.toContain(p.token);
      expect(row.user_agent).toContain('Android 13');
      expect(row.claimed_at).toBeNull();
    });

    it('her istek ayrı kod ve anahtar alır', async () => {
      const a = await openPairing();
      const b = await openPairing();
      expect(a.code).not.toBe(b.code);
      expect(a.token).not.toBe(b.token);
    });

    it('yoklama: anahtarsız/biçimsiz 401, bekleyen istek "pending" ve aynı kodu döner', async () => {
      const p = await openPairing();
      expect((await poll(null)).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: '/api/panel/pairing', headers: { authorization: 'Bearer kisa' } })).statusCode).toBe(401);
      const res = await poll(p.token);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ status: 'pending', code: p.code });
      expect(res.json().expiresAt).toBeTruthy();
    });

    it('bilinmeyen anahtar "expired" döner ve hız sınırına SAYILMAZ (aynı ağdaki tabletler birbirini kilitlemez)', async () => {
      const tight = new LoginRateLimiter({ windowMs: 60_000, maxPerAccountIp: 3, maxPerAccount: 1e9, maxPerIp: 3 });
      const a2 = await makeApp(pool, undefined, tight);
      try {
        const unknown = 'A'.repeat(43);
        for (let i = 0; i < 12; i++) {
          const res = await a2.inject({ method: 'GET', url: '/api/panel/pairing', headers: { authorization: `Bearer ${unknown}` } });
          expect(res.statusCode).toBe(200);
          expect(res.json().status).toBe('expired');
        }
        // geçersiz anahtarla durum ucu hâlâ 401 (429 değil): sayaç şişmedi
        const st = await a2.inject({ method: 'GET', url: '/api/panel/state', headers: { authorization: `Bearer ${unknown}` } });
        expect(st.statusCode).toBe(401);
      } finally {
        await a2.close();
      }
    });

    it('süresi dolan istek "expired" olur', async () => {
      const p = await openPairing();
      await pool.query(`UPDATE panel_pairings SET expires_at = now() - interval '1 second'`);
      expect((await poll(p.token)).json().status).toBe('expired');
    });

    it('oluşturma IP başına sınırlıdır (429), geçerli yoklamalar sınırlanmaz', async () => {
      const tiny = new LoginRateLimiter({ windowMs: 60_000, maxPerAccountIp: 3, maxPerAccount: 1e9, maxPerIp: 3 });
      const a2 = await makeApp(pool, undefined, undefined, tiny);
      try {
        const first = await a2.inject({ method: 'POST', url: '/api/panel/pairings' });
        expect(first.statusCode).toBe(200);
        for (let i = 0; i < 2; i++) expect((await a2.inject({ method: 'POST', url: '/api/panel/pairings' })).statusCode).toBe(200);
        const blocked = await a2.inject({ method: 'POST', url: '/api/panel/pairings' });
        expect(blocked.statusCode).toBe(429);
        expect(blocked.json().error.code).toBe('TOO_MANY_ATTEMPTS');
        // yoklama etkilenmez
        for (let i = 0; i < 10; i++) {
          const res = await a2.inject({ method: 'GET', url: '/api/panel/pairing', headers: { authorization: `Bearer ${first.json().token}` } });
          expect(res.statusCode).toBe(200);
        }
      } finally {
        await a2.close();
      }
    });

    it('bekleyen istek tavanı aşılınca 503 PAIRING_BUSY (tablo şişirme koruması)', async () => {
      await pool.query(
        `INSERT INTO panel_pairings (code, token_hash, expires_at)
         SELECT 'Z' || lpad(i::text, 5, '0'), 'h' || i, now() + interval '5 minutes' FROM generate_series(1, $1) AS i`,
        [MAX_PENDING_PAIRINGS],
      );
      const res = await app.inject({ method: 'POST', url: '/api/panel/pairings' });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('PAIRING_BUSY');
    });

    it('eski kayıtlar oluşturma sırasında temizlenir', async () => {
      await pool.query(
        `INSERT INTO panel_pairings (code, token_hash, expires_at) VALUES ('OLDAAA', 'old1', now() - interval '2 hours')`,
      );
      await pool.query(
        `INSERT INTO panel_pairings (code, token_hash, expires_at, claimed_at, claimed_by, room_id)
         VALUES ('OLDBBB', 'old2', now() - interval '3 days', now() - interval '2 days', $1, $2)`,
        [w.adminId, roomId],
      );
      await pool.query(`INSERT INTO panel_pairings (code, token_hash, expires_at) VALUES ('KEEPAA', 'keep1', now() - interval '5 minutes')`);
      await openPairing();
      const codes = (await pool.query<{ code: string }>(`SELECT code FROM panel_pairings`)).rows.map((r) => r.code);
      expect(codes).not.toContain('OLDAAA');
      expect(codes).not.toContain('OLDBBB');
      expect(codes).toContain('KEEPAA'); // yakın zamanda dolan: tablet "expired" görebilsin
    });
  });

  describe('yönetici: kodu sorgula ve odaya bağla', () => {
    it('eşleştirme tam akış: kod → bağla → tablet "paired" → /panel/state aynı anahtarla çalışır', async () => {
      const p = await openPairing();
      const res = await claim(admin, p.code);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toEqual({ room: { id: roomId, name: 'Boğaz', buildingName: 'Merkez' }, replacedExisting: false });

      const polled = (await poll(p.token)).json();
      expect(polled).toEqual({ status: 'paired', room: { name: 'Boğaz', buildingName: 'Merkez' } });

      const st = await state(p.token);
      expect(st.statusCode, st.body).toBe(200);
      expect(st.json().room.name).toBe('Boğaz');

      const dbRoom = (await pool.query(`SELECT panel_token_hash, panel_token_created_at FROM rooms WHERE id = $1`, [roomId])).rows[0]!;
      expect(dbRoom.panel_token_hash).toBe(sha256(p.token));
      expect(dbRoom.panel_token_created_at).not.toBeNull();
      const pr = (await pool.query(`SELECT claimed_at, claimed_by, room_id FROM panel_pairings`)).rows[0]!;
      expect(pr.claimed_by).toBe(w.adminId);
      expect(pr.room_id).toBe(roomId);
    });

    it('kod yazımı esnektir: küçük harf, boşluk, tiresiz', async () => {
      const variants = (c: string) => [c.toLowerCase(), c.replace('-', ' '), c.replace('-', '')];
      const rooms = [roomId, room2Id, (await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Kule', 4) RETURNING id`, [buildingId])).rows[0]!.id];
      const fns = [0, 1, 2];
      for (const i of fns) {
        const p = await openPairing();
        const res = await claim(admin, variants(p.code)[i]!, rooms[i]!);
        expect(res.statusCode, `${variants(p.code)[i]} → ${res.body}`).toBe(200);
      }
    });

    it('işlem kaydı yazılır; anahtar ve özeti kayıtta YOKTUR', async () => {
      const p = await openPairing({ 'user-agent': 'X' });
      await claim(admin, p.code);
      const rows = (await pool.query(`SELECT action, entity_type, entity_id, details FROM audit_log WHERE action = 'room.panel_pair'`)).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]!.entity_id).toBe(roomId);
      const dump = JSON.stringify(rows[0]);
      expect(dump).not.toContain(p.token);
      expect(dump).not.toContain(sha256(p.token));
      expect(rows[0]!.details).toMatchObject({ name: 'Boğaz', replacedExisting: false });
    });

    it('odanın önceki ekranı anında geçersiz olur ve replacedExisting true döner', async () => {
      const oldToken = (await admin.post(`/api/rooms/${roomId}/panel-token`)).json().token as string;
      expect((await state(oldToken)).statusCode).toBe(200);
      const p = await openPairing();
      const res = await claim(admin, p.code);
      expect(res.json().replacedExisting).toBe(true);
      expect((await state(oldToken)).statusCode).toBe(401);
      expect((await state(p.token)).statusCode).toBe(200);
    });

    it('yeniden eşleştirme "son görülme"yi sıfırlar', async () => {
      const first = await openPairing();
      await claim(admin, first.code);
      await state(first.token);
      expect((await pool.query(`SELECT panel_last_seen_at FROM rooms WHERE id = $1`, [roomId])).rows[0]!.panel_last_seen_at).not.toBeNull();
      const second = await openPairing();
      await claim(admin, second.code);
      const r = (await pool.query(`SELECT panel_last_seen_at, panel_last_seen_ip FROM rooms WHERE id = $1`, [roomId])).rows[0]!;
      expect(r.panel_last_seen_at).toBeNull();
      expect(r.panel_last_seen_ip).toBeNull();
    });

    it('geçersiz / süresi dolmuş / zaten kullanılmış kod 404 PAIRING_CODE_INVALID', async () => {
      const bad = await claim(admin, 'ZZZ-ZZZ');
      expect(bad.statusCode).toBe(404);
      expect(bad.json().error.code).toBe('PAIRING_CODE_INVALID');

      const exp = await openPairing();
      await pool.query(`UPDATE panel_pairings SET expires_at = now() - interval '1 second' WHERE code = $1`, [normalizeCode(exp.code)]);
      expect((await claim(admin, exp.code)).statusCode).toBe(404);

      const used = await openPairing();
      expect((await claim(admin, used.code)).statusCode).toBe(200);
      expect((await claim(admin, used.code, room2Id)).statusCode).toBe(404);
    });

    it('yalnızca yönetici: kimliksiz 401, normal kullanıcı 403', async () => {
      const p = await openPairing();
      expect((await claim(anon, p.code)).statusCode).toBe(401);
      expect((await claim(ayse, p.code)).statusCode).toBe(403);
      expect((await ayse.get(`/api/panel/pairings/lookup?code=${p.code}`)).statusCode).toBe(403);
      expect((await ayse.get('/api/panel/screens')).statusCode).toBe(403);
      expect((await anon.get('/api/panel/screens')).statusCode).toBe(401);
      // hiçbiri kodu tüketmedi
      expect((await poll(p.token)).json().status).toBe('pending');
    });

    it('başka kurumun odası 404; istek tüketilmez ve doğru odaya hâlâ bağlanabilir', async () => {
      const other = await createOtherOrg(pool);
      const p = await openPairing();
      const res = await claim(admin, p.code, other.roomId);
      expect(res.statusCode).toBe(404);
      expect((await poll(p.token)).json().status).toBe('pending');
      expect((await claim(admin, p.code)).statusCode).toBe(200);
      // yabancı odaya anahtar yazılmadı
      expect((await pool.query(`SELECT panel_token_hash FROM rooms WHERE id = $1`, [other.roomId])).rows[0]!.panel_token_hash).toBeNull();
    });

    it('geçersiz gövde: 400', async () => {
      expect((await admin.post('/api/panel/pairings/claim', { code: 'ABC-DEF', roomId: 'oda-degil' })).statusCode).toBe(400);
      expect((await admin.post('/api/panel/pairings/claim', { roomId })).statusCode).toBe(400);
    });

    it('aynı kodu iki yönetici aynı anda bağlarsa yalnızca biri başarılı olur (12 tur; kaybedenin odasına anahtar yazılmaz)', async () => {
      const second = await createWorldAdmin();
      for (let round = 0; round < 12; round++) {
        const p = await openPairing();
        const [a, b] = await Promise.all([claim(admin, p.code, roomId), claim(second, p.code, room2Id)]);
        expect([a.statusCode, b.statusCode].sort(), `tur ${round}`).toEqual([200, 404]);
        const winner = a.statusCode === 200 ? roomId : room2Id;
        const loser = winner === roomId ? room2Id : roomId;
        const hashes = (await pool.query<{ id: string; h: string | null }>(`SELECT id, panel_token_hash AS h FROM rooms WHERE id IN ($1, $2)`, [roomId, room2Id])).rows;
        expect(hashes.find((r) => r.id === winner)!.h, `tur ${round}`).toBe(sha256(p.token));
        // kaybeden odanın anahtarı bu turun anahtarı OLMAMALI (önceki turdan kalan olabilir)
        expect(hashes.find((r) => r.id === loser)!.h, `tur ${round}`).not.toBe(sha256(p.token));
        expect((await pool.query(`SELECT count(*)::int AS n FROM panel_pairings WHERE claimed_at IS NOT NULL AND code = $1`, [normalizeCode(p.code)])).rows[0]!.n).toBe(1);
      }
    });

    async function createWorldAdmin() {
      const { createUser } = await import('../src/modules/users/service.js');
      await createUser(pool, { organizationId: w.orgId, username: 'admin2', fullName: 'Yönetici 2', password: ADMIN_PASSWORD, role: 'admin', mustChangePassword: false });
      return client(app, await login(app, 'admin2', ADMIN_PASSWORD));
    }

    it('sorgulama: ekran bilgisini (IP, tarayıcı) gösterir; eşleşmiş/geçersiz kod 404', async () => {
      const p = await openPairing({ 'user-agent': 'Mozilla/5.0 (Linux; Android 13; SM-X200) Chrome/120' });
      const res = await admin.get(`/api/panel/pairings/lookup?code=${encodeURIComponent(p.code.toLowerCase())}`);
      expect(res.statusCode, res.body).toBe(200);
      const { pairing } = res.json();
      expect(pairing.code).toBe(p.code);
      expect(pairing.userAgent).toContain('SM-X200');
      expect(pairing.ip).toBeTruthy();
      expect(JSON.stringify(res.json())).not.toContain(p.token);
      expect((await admin.get('/api/panel/pairings/lookup?code=ZZZ-ZZZ')).statusCode).toBe(404);
      await claim(admin, p.code);
      expect((await admin.get(`/api/panel/pairings/lookup?code=${p.code}`)).statusCode).toBe(404);
    });
  });

  describe('çevrimdışı ekran takibi', () => {
    const pairRoom = async (room: string) => {
      const p = await openPairing();
      expect((await claim(admin, p.code, room)).statusCode).toBe(200);
      return p.token;
    };
    const setSeen = (room: string, secondsAgo: number | null) =>
      pool.query(
        `UPDATE rooms SET panel_last_seen_at = CASE WHEN $2::int IS NULL THEN NULL ELSE now() - make_interval(secs => $2::int) END WHERE id = $1`,
        [room, secondsAgo],
      );
    const screens = async () => (await admin.get('/api/panel/screens')).json() as {
      offlineAfterSeconds: number;
      summary: Record<string, number>;
      screens: Array<{ roomId: string; roomName: string; status: string; lastSeenSecondsAgo: number | null; isActive: boolean; lastSeenIp: string | null }>;
    };

    it('geçerli her yoklama "son görülme"yi yazar (IP dahil); geçersiz anahtar yazmaz', async () => {
      const t = await pairRoom(roomId);
      expect((await pool.query(`SELECT panel_last_seen_at FROM rooms WHERE id = $1`, [roomId])).rows[0]!.panel_last_seen_at).toBeNull();
      await state(t);
      const r = (await pool.query(`SELECT panel_last_seen_at, panel_last_seen_ip FROM rooms WHERE id = $1`, [roomId])).rows[0]!;
      expect(r.panel_last_seen_at).not.toBeNull();
      expect(r.panel_last_seen_ip).toBeTruthy();
      await state('B'.repeat(43)); // geçersiz
      expect((await pool.query(`SELECT count(*)::int AS n FROM rooms WHERE panel_last_seen_at IS NOT NULL`)).rows[0]!.n).toBe(1);
    });

    it('yazım 30 sn içinde yinelenmez; 30 sn sonra güncellenir', async () => {
      const t = await pairRoom(roomId);
      await state(t);
      await setSeen(roomId, 10);
      const before = (await pool.query(`SELECT panel_last_seen_at AS s FROM rooms WHERE id = $1`, [roomId])).rows[0]!.s as Date;
      await state(t);
      const same = (await pool.query(`SELECT panel_last_seen_at AS s FROM rooms WHERE id = $1`, [roomId])).rows[0]!.s as Date;
      expect(same.getTime()).toBe(before.getTime()); // 10 sn önce görülmüştü: yeniden yazılmadı

      await setSeen(roomId, 45);
      await state(t);
      const age = Number((await pool.query(`SELECT extract(epoch FROM now() - panel_last_seen_at) AS a FROM rooms WHERE id = $1`, [roomId])).rows[0]!.a);
      expect(age).toBeLessThan(5); // 45 sn önce görülmüştü: güncellendi
    });

    it('IP değişirse hemen güncellenir', async () => {
      const t = await pairRoom(roomId);
      await state(t);
      await pool.query(`UPDATE rooms SET panel_last_seen_ip = '10.9.9.9' WHERE id = $1`, [roomId]);
      await state(t);
      expect((await pool.query(`SELECT panel_last_seen_ip AS ip FROM rooms WHERE id = $1`, [roomId])).rows[0]!.ip).not.toBe('10.9.9.9');
    });

    it('liste: çevrimiçi / çevrimdışı / hiç bağlanmadı / ekranı yok; sınır 90 sn; sorunlular üstte', async () => {
      const room3 = (await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Kule', 4) RETURNING id`, [buildingId])).rows[0]!.id;
      const room4 = (await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Moda', 4) RETURNING id`, [buildingId])).rows[0]!.id;
      await pairRoom(roomId); // Boğaz
      await pairRoom(room2Id); // Galata
      await pairRoom(room3); // Kule
      // Moda: ekran yok
      await setSeen(roomId, 5); // online
      await setSeen(room2Id, 600); // offline
      await setSeen(room3, null); // hiç bağlanmadı (eşleşti ama yoklamadı)

      const res = await screens();
      expect(res.offlineAfterSeconds).toBe(OFFLINE_AFTER_SECONDS);
      expect(res.summary).toEqual({ online: 1, offline: 1, never: 1, none: 1 });
      expect(res.screens.map((s) => [s.roomName, s.status])).toEqual([
        ['Galata', 'offline'],
        ['Kule', 'never'],
        ['Boğaz', 'online'],
        ['Moda', 'none'],
      ]);
      const galata = res.screens.find((s) => s.roomName === 'Galata')!;
      expect(galata.lastSeenSecondsAgo).toBeGreaterThanOrEqual(599);
      void room4;
    });

    it('90 sn sınırı: 85 sn çevrimiçi, 100 sn çevrimdışı', async () => {
      await pairRoom(roomId);
      await pairRoom(room2Id);
      await setSeen(roomId, OFFLINE_AFTER_SECONDS - 5);
      await setSeen(room2Id, OFFLINE_AFTER_SECONDS + 10);
      const res = await screens();
      expect(res.screens.find((s) => s.roomId === roomId)!.status).toBe('online');
      expect(res.screens.find((s) => s.roomId === room2Id)!.status).toBe('offline');
    });

    it('ekran iptal edilince (anahtar silinince) oda "ekranı yok" olur', async () => {
      await pairRoom(roomId);
      await setSeen(roomId, 5);
      expect((await admin.del(`/api/rooms/${roomId}/panel-token`)).statusCode).toBe(204);
      expect((await screens()).screens.find((s) => s.roomId === roomId)!.status).toBe('none');
    });

    it('pasif oda listede işaretlenir', async () => {
      await pairRoom(roomId);
      await pool.query(`UPDATE rooms SET is_active = false WHERE id = $1`, [roomId]);
      expect((await screens()).screens.find((s) => s.roomId === roomId)!.isActive).toBe(false);
    });

    it('kurum yalıtımı: başka kurumun odaları listede yok', async () => {
      const other = await createOtherOrg(pool);
      const res = await screens();
      expect(res.screens.map((s) => s.roomId)).not.toContain(other.roomId);
      expect(res.screens).toHaveLength(2);
    });

    it('bir odaya hiç ekran yoksa tümü "none" ve özet sayıları tutarlı', async () => {
      const res = await screens();
      expect(res.summary).toEqual({ online: 0, offline: 0, never: 0, none: 2 });
    });
  });
});
