import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
import { insertReservation } from './support/fixtures.js';

describe('kurum, bina, oda ve oda kapatma', () => {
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

  async function mkBuilding(name = 'Merkez') {
    const res = await admin.post('/api/buildings', { name });
    expect(res.statusCode).toBe(201);
    return res.json().building.id as string;
  }
  async function mkRoom(buildingId: string, over: Record<string, unknown> = {}) {
    const res = await admin.post('/api/rooms', { buildingId, name: 'Oda A', capacity: 8, ...over });
    expect(res.statusCode, res.body).toBe(201);
    return res.json().room as { id: string; [k: string]: any };
  }

  describe('kurum ayarları', () => {
    it('her giriş yapan kullanıcı okuyabilir; yalnızca yönetici değiştirebilir', async () => {
      const get = await user.get('/api/organization');
      expect(get.json().organization).toMatchObject({
        name: 'Test Kurumu',
        timezone: 'Europe/Istanbul',
        maxBookingMinutes: null,
        panelShowTitles: false,
      });
      expect((await user.patch('/api/organization', { name: 'X' })).statusCode).toBe(403);
      expect((await client(app).get('/api/organization')).statusCode).toBe(401);
    });

    it('yönetici ad, saat dilimi, süre sınırı ve panel ayarını günceller', async () => {
      const res = await admin.patch('/api/organization', {
        name: 'Yeni Ad',
        timezone: 'Europe/Berlin',
        maxBookingMinutes: 240,
        panelShowTitles: true,
      });
      expect(res.json().organization).toMatchObject({
        name: 'Yeni Ad',
        timezone: 'Europe/Berlin',
        maxBookingMinutes: 240,
        panelShowTitles: true,
      });
      const clear = await admin.patch('/api/organization', { maxBookingMinutes: null });
      expect(clear.json().organization.maxBookingMinutes).toBeNull();
    });

    it('geçersiz saat dilimi, sıfır/negatif süre ve boş gövde reddedilir', async () => {
      expect((await admin.patch('/api/organization', { timezone: 'Mars/Olympus' })).statusCode).toBe(400);
      expect((await admin.patch('/api/organization', { maxBookingMinutes: 0 })).statusCode).toBe(400);
      expect((await admin.patch('/api/organization', { maxBookingMinutes: -5 })).statusCode).toBe(400);
      expect((await admin.patch('/api/organization', {})).json().error.code).toBe('EMPTY_UPDATE');
    });
  });

  describe('binalar', () => {
    it('kullanıcı listeleyebilir ama oluşturamaz/değiştiremez/silemez', async () => {
      const id = await mkBuilding();
      expect((await user.get('/api/buildings')).statusCode).toBe(200);
      expect((await user.get(`/api/buildings/${id}`)).statusCode).toBe(200);
      expect((await user.post('/api/buildings', { name: 'Hack' })).statusCode).toBe(403);
      expect((await user.patch(`/api/buildings/${id}`, { name: 'Hack' })).statusCode).toBe(403);
      expect((await user.del(`/api/buildings/${id}`)).statusCode).toBe(403);
      expect((await client(app).post('/api/buildings', { name: 'Hack' })).statusCode).toBe(401);
    });

    it('oluşturur, listeler (aktif oda sayısıyla), günceller; ad büyük/küçük harf duyarsız tekildir', async () => {
      const id = await mkBuilding('Merkez');
      const dup = await admin.post('/api/buildings', { name: 'MERKEZ' });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('BUILDING_NAME_TAKEN');

      await mkRoom(id, { name: 'Aktif' });
      await mkRoom(id, { name: 'Pasif', isActive: false });
      const list = await user.get('/api/buildings');
      expect(list.json().buildings).toHaveLength(1);
      expect(list.json().buildings[0]).toMatchObject({ name: 'Merkez', roomCount: 1 });

      const upd = await admin.patch(`/api/buildings/${id}`, { name: 'Ana Bina', description: 'Birinci blok' });
      expect(upd.json().building).toMatchObject({ name: 'Ana Bina', description: 'Birinci blok' });
      const clear = await admin.patch(`/api/buildings/${id}`, { description: '' });
      expect(clear.json().building.description).toBeNull();
    });

    it('odası olan bina silinemez; boş bina silinir', async () => {
      const id = await mkBuilding('Dolu');
      await mkRoom(id);
      const blocked = await admin.del(`/api/buildings/${id}`);
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().error.code).toBe('BUILDING_HAS_ROOMS');

      const empty = await mkBuilding('Boş');
      expect((await admin.del(`/api/buildings/${empty}`)).statusCode).toBe(204);
      expect((await admin.get(`/api/buildings/${empty}`)).statusCode).toBe(404);
    });

    it('başka kurumun binası görünmez ve değiştirilemez', async () => {
      const other = await createOtherOrg(pool);
      expect((await admin.get(`/api/buildings/${other.buildingId}`)).statusCode).toBe(404);
      expect((await admin.patch(`/api/buildings/${other.buildingId}`, { name: 'Ele geçirildi' })).statusCode).toBe(404);
      expect((await admin.del(`/api/buildings/${other.buildingId}`)).statusCode).toBe(404);
      const list = await admin.get('/api/buildings');
      expect(list.body).not.toContain('Yabancı Bina');
      const { rows } = await pool.query(`SELECT name FROM buildings WHERE id = $1`, [other.buildingId]);
      expect(rows[0].name).toBe('Yabancı Bina');
    });
  });

  describe('odalar', () => {
    it('kullanıcı oluşturamaz/değiştiremez/silemez', async () => {
      const b = await mkBuilding();
      const r = await mkRoom(b);
      expect((await user.post('/api/rooms', { buildingId: b, name: 'X', capacity: 2 })).statusCode).toBe(403);
      expect((await user.patch(`/api/rooms/${r.id}`, { capacity: 99 })).statusCode).toBe(403);
      expect((await user.del(`/api/rooms/${r.id}`)).statusCode).toBe(403);
    });

    it('özellikler kırpılır ve tekilleştirilir; alanlar doğru döner', async () => {
      const b = await mkBuilding();
      const r = await mkRoom(b, {
        floorLabel: '2. Kat',
        capacity: 12,
        description: 'Ekranlı oda',
        features: [' Ekran ', 'ekran', 'Kamera', 'KAMERA', 'Beyaz Tahta'],
      });
      expect(r).toMatchObject({
        name: 'Oda A',
        buildingName: 'Merkez',
        floorLabel: '2. Kat',
        capacity: 12,
        isActive: true,
        panelShowTitle: null,
        features: ['Ekran', 'Kamera', 'Beyaz Tahta'],
      });
    });

    it('geçersiz kapasite/ad/bina reddedilir', async () => {
      const b = await mkBuilding();
      expect((await admin.post('/api/rooms', { buildingId: b, name: 'X', capacity: 0 })).statusCode).toBe(400);
      expect((await admin.post('/api/rooms', { buildingId: b, name: 'X', capacity: 2.5 })).statusCode).toBe(400);
      expect((await admin.post('/api/rooms', { buildingId: b, name: '  ', capacity: 2 })).statusCode).toBe(400);
      expect((await admin.post('/api/rooms', { buildingId: 'degil', name: 'X', capacity: 2 })).statusCode).toBe(400);
      const ghost = await admin.post('/api/rooms', {
        buildingId: '00000000-0000-4000-8000-000000000000',
        name: 'X',
        capacity: 2,
      });
      expect(ghost.statusCode).toBe(404);
    });

    it('başka kurumun binasına oda eklenemez veya odası taşınamaz', async () => {
      const other = await createOtherOrg(pool);
      const b = await mkBuilding();
      const r = await mkRoom(b);
      const add = await admin.post('/api/rooms', { buildingId: other.buildingId, name: 'Sızıntı', capacity: 2 });
      expect(add.statusCode).toBe(404);
      const move = await admin.patch(`/api/rooms/${r.id}`, { buildingId: other.buildingId });
      expect(move.statusCode).toBe(404);
    });

    it('aynı binada aynı ad (büyük/küçük harf duyarsız) engellenir; farklı binada serbesttir', async () => {
      const b1 = await mkBuilding('Bir');
      const b2 = await mkBuilding('İki');
      await mkRoom(b1, { name: 'Toplantı 1' });
      const dup = await admin.post('/api/rooms', { buildingId: b1, name: 'TOPLANTI 1', capacity: 4 });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.code).toBe('ROOM_NAME_TAKEN');
      await mkRoom(b2, { name: 'Toplantı 1' });
    });

    it('Türkçe harf kuralları: I/ı ve İ/i aynı sayılır, i/ı ayrı harftir (oda ve bina adları)', async () => {
      const b = await mkBuilding('Işık Binası');
      expect((await admin.post('/api/buildings', { name: 'IŞIK BİNASI' })).statusCode).toBe(409);
      expect((await admin.post('/api/buildings', { name: 'ışık binası' })).statusCode).toBe(409);

      await mkRoom(b, { name: 'Toplantı Odası' });
      const upper = await admin.post('/api/rooms', { buildingId: b, name: 'TOPLANTI ODASI', capacity: 4 });
      expect(upper.statusCode).toBe(409);
      expect(upper.json().error.code).toBe('ROOM_NAME_TAKEN');
      await mkRoom(b, { name: 'İstanbul' });
      expect((await admin.post('/api/rooms', { buildingId: b, name: 'istanbul', capacity: 4 })).statusCode).toBe(409);
      // Noktasız ı ile noktalı i farklı harflerdir: "Toplanti Odasi" farklı bir addır.
      expect((await admin.post('/api/rooms', { buildingId: b, name: 'Toplanti Odasi', capacity: 4 })).statusCode).toBe(201);
    });

    it('listeler Türkçe alfabe ve sayısal sıraya göre sıralanır (Çay, Şişli; Oda 2 < Oda 10)', async () => {
      const b = await mkBuilding('Merkez');
      for (const name of ['Zeytin', 'Oda 10', 'Şişli', 'Oda 2', 'Çay Odası', 'Cam', 'Sultan']) await mkRoom(b, { name });
      const names = (await admin.get('/api/rooms')).json().rooms.map((r: { name: string }) => r.name);
      expect(names).toEqual(['Cam', 'Çay Odası', 'Oda 2', 'Oda 10', 'Sultan', 'Şişli', 'Zeytin']);

      for (const n of ['Zebra', 'Çınar', 'Ankara', 'Şile']) await mkBuilding(n);
      const buildings = (await admin.get('/api/buildings')).json().buildings.map((x: { name: string }) => x.name);
      expect(buildings).toEqual(['Ankara', 'Çınar', 'Merkez', 'Şile', 'Zebra']);
    });

    it('listeleme: kullanıcı yalnızca aktif odaları görür, yönetici includeInactive ile hepsini; bina filtresi çalışır', async () => {
      const b1 = await mkBuilding('Bir');
      const b2 = await mkBuilding('İki');
      await mkRoom(b1, { name: 'A' });
      const inactive = await mkRoom(b1, { name: 'B', isActive: false });
      await mkRoom(b2, { name: 'C' });

      const names = async (c: ReturnType<typeof client>, q = '') =>
        (await c.get(`/api/rooms${q}`)).json().rooms.map((r: { name: string }) => r.name);
      expect(await names(user)).toEqual(['A', 'C']);
      expect(await names(admin)).toEqual(['A', 'C']);
      expect(await names(admin, '?includeInactive=true')).toEqual(['A', 'B', 'C']);
      // Kullanıcı bayrağı gönderse de pasif odayı göremez.
      expect(await names(user, '?includeInactive=true')).toEqual(['A', 'C']);
      expect(await names(admin, `?buildingId=${b2}&includeInactive=true`)).toEqual(['C']);

      expect((await user.get(`/api/rooms/${inactive.id}`)).statusCode).toBe(404);
      expect((await admin.get(`/api/rooms/${inactive.id}`)).statusCode).toBe(200);
    });

    it('günceller: kat etiketini temizler, pasifleştirir, özellikleri yeniler', async () => {
      const b = await mkBuilding();
      const r = await mkRoom(b, { floorLabel: 'Zemin', features: ['Ekran'] });
      const res = await admin.patch(`/api/rooms/${r.id}`, {
        floorLabel: null,
        isActive: false,
        capacity: 20,
        features: ['Kamera'],
        panelShowTitle: true,
      });
      expect(res.json().room).toMatchObject({
        floorLabel: null,
        isActive: false,
        capacity: 20,
        features: ['Kamera'],
        panelShowTitle: true,
      });
      expect((await admin.patch(`/api/rooms/${r.id}`, {})).json().error.code).toBe('EMPTY_UPDATE');
    });

    it('başka kurumun odası görünmez/değiştirilemez/silinemez', async () => {
      const other = await createOtherOrg(pool);
      expect((await admin.get(`/api/rooms/${other.roomId}`)).statusCode).toBe(404);
      expect((await admin.patch(`/api/rooms/${other.roomId}`, { capacity: 1 })).statusCode).toBe(404);
      expect((await admin.del(`/api/rooms/${other.roomId}`)).statusCode).toBe(404);
      expect((await admin.get('/api/rooms?includeInactive=true')).body).not.toContain('Yabancı Oda');
    });

    it('rezervasyon geçmişi olan oda silinemez (pasifleştirilir); geçmişi olmayan silinir', async () => {
      const b = await mkBuilding();
      const used = await mkRoom(b, { name: 'Kullanılmış' });
      const fresh = await mkRoom(b, { name: 'Yeni' });
      await insertReservation(pool, { roomId: used.id, userId: w.userId }, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');

      const blocked = await admin.del(`/api/rooms/${used.id}`);
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().error.code).toBe('ROOM_HAS_RESERVATIONS');
      expect((await admin.del(`/api/rooms/${fresh.id}`)).statusCode).toBe(204);
      expect((await admin.get(`/api/rooms/${fresh.id}`)).statusCode).toBe(404);
    });
  });

  describe('oda kapatma (bakım)', () => {
    const IN = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

    it('yönetici kapatır; kullanıcı listeleyebilir ama oluşturamaz/silemez', async () => {
      const r = await mkRoom(await mkBuilding());
      expect((await user.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(1) })).statusCode).toBe(403);

      const res = await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(1), endsAt: IN(3), reason: 'Bakım' });
      expect(res.statusCode).toBe(201);
      const closure = res.json().closure;
      expect(closure).toMatchObject({ roomId: r.id, reason: 'Bakım' });

      const list = await user.get(`/api/rooms/${r.id}/closures`);
      expect(list.json().closures).toHaveLength(1);
      expect((await user.del(`/api/rooms/${r.id}/closures/${closure.id}`)).statusCode).toBe(403);

      expect((await admin.del(`/api/rooms/${r.id}/closures/${closure.id}`)).statusCode).toBe(204);
      expect((await admin.del(`/api/rooms/${r.id}/closures/${closure.id}`)).statusCode).toBe(404);
    });

    it('bitiş verilmezse süresiz kapatır', async () => {
      const r = await mkRoom(await mkBuilding());
      const res = await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(1) });
      expect(res.json().closure.endsAt).toBeNull();
    });

    it('geçersiz aralık ve saat dilimsiz tarih reddedilir', async () => {
      const r = await mkRoom(await mkBuilding());
      const back = await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(3), endsAt: IN(1) });
      expect(back.json().error.code).toBe('INVALID_RANGE');
      const same = await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(1), endsAt: IN(1) });
      expect(same.json().error.code).toBe('INVALID_RANGE');
      const naive = await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: '2030-01-10T10:00:00' });
      expect(naive.statusCode).toBe(400);
      expect((await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: 'yarın' })).statusCode).toBe(400);
    });

    it('aktif rezervasyonla çakışıyorsa 409 + çakışanların listesi; iptal edilmiş ve bitişik olanlar engel olmaz', async () => {
      const r = await mkRoom(await mkBuilding());
      const s = { roomId: r.id, userId: w.userId };
      await insertReservation(pool, s, '2030-05-10T10:00:00Z', '2030-05-10T11:00:00Z'); // çakışan
      await insertReservation(pool, s, '2030-05-10T12:00:00Z', '2030-05-10T13:00:00Z', 'cancelled'); // iptal
      await insertReservation(pool, s, '2030-05-10T09:00:00Z', '2030-05-10T09:30:00Z'); // öncesinde

      const blocked = await admin.post(`/api/rooms/${r.id}/closures`, {
        startsAt: '2030-05-10T10:30:00Z',
        endsAt: '2030-05-10T14:00:00Z',
      });
      expect(blocked.statusCode).toBe(409);
      expect(blocked.json().error.code).toBe('ROOM_HAS_RESERVATIONS');
      expect(blocked.json().error.details).toHaveLength(1);

      // 10:00-11:00 biter, kapatma 11:00'da başlar → çakışma yok (yarı açık aralık)
      const adjacent = await admin.post(`/api/rooms/${r.id}/closures`, {
        startsAt: '2030-05-10T11:00:00Z',
        endsAt: '2030-05-10T14:00:00Z',
      });
      expect(adjacent.statusCode).toBe(201);
    });

    it('süresiz kapatma, gelecekteki aktif rezervasyon varsa engellenir', async () => {
      const r = await mkRoom(await mkBuilding());
      await insertReservation(pool, { roomId: r.id, userId: w.userId }, '2031-01-01T10:00:00Z', '2031-01-01T11:00:00Z');
      const res = await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: '2030-01-01T00:00:00Z' });
      expect(res.statusCode).toBe(409);
    });

    it('listede geçmiş kapatmalar varsayılan olarak gizlenir, includePast=true ile görünür', async () => {
      const r = await mkRoom(await mkBuilding());
      await pool.query(
        `INSERT INTO room_closures (room_id, starts_at, ends_at, reason) VALUES ($1, now() - interval '10 days', now() - interval '5 days', 'eski')`,
        [r.id],
      );
      await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(1), endsAt: IN(2), reason: 'yeni' });
      const current = (await admin.get(`/api/rooms/${r.id}/closures`)).json().closures;
      expect(current.map((c: { reason: string }) => c.reason)).toEqual(['yeni']);
      const all = (await admin.get(`/api/rooms/${r.id}/closures?includePast=true`)).json().closures;
      expect(all.map((c: { reason: string }) => c.reason)).toEqual(['eski', 'yeni']);
    });

    it('başka kurumun odasında kapatma işlemleri 404 döner', async () => {
      const other = await createOtherOrg(pool);
      expect((await admin.get(`/api/rooms/${other.roomId}/closures`)).statusCode).toBe(404);
      expect((await admin.post(`/api/rooms/${other.roomId}/closures`, { startsAt: IN(1) })).statusCode).toBe(404);
    });

    it('oda silinince kapatma kayıtları da silinir (rezervasyonu yoksa)', async () => {
      const r = await mkRoom(await mkBuilding());
      await admin.post(`/api/rooms/${r.id}/closures`, { startsAt: IN(1) });
      expect((await admin.del(`/api/rooms/${r.id}`)).statusCode).toBe(204);
      expect((await pool.query('SELECT 1 FROM room_closures')).rows).toHaveLength(0);
    });
  });
});
