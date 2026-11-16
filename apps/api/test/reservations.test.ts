import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

const MIN = 60_000;
const nowMin = () => Math.floor(Date.now() / MIN) * MIN;
/** Şimdiye göre dakika cinsinden, dakikaya hizalı ISO zamanı. */
const at = (offsetMin: number) => new Date(nowMin() + offsetMin * MIN).toISOString();
/** Bugünden n gün sonrası, UTC hh:mm (n >= 1 her zaman gelecektir). */
const day = (n: number, h = 10, m = 0) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n, h, m)).toISOString();
};

describe('rezervasyon motoru', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let admin: ReturnType<typeof client>;
  let ayse: ReturnType<typeof client>;
  let mehmet: ReturnType<typeof client>;
  let mehmetId: string;
  let buildingId: string;
  let roomA: string; // kapasite 8, Ekran + Kamera
  let roomB: string; // kapasite 4, Ekran

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    // Dakika değişimine yakın çalışırsa "şimdi" karşılaştırmaları kararsızlaşır; yeni dakikayı bekle.
    const sec = (Date.now() % MIN) / 1000;
    if (sec > 56) await new Promise((r) => setTimeout(r, (60 - sec) * 1000 + 100));
    w = await createWorld(pool);
    mehmetId = (
      await createUser(pool, {
        organizationId: w.orgId,
        username: 'mehmet',
        fullName: 'Mehmet Demir',
        password: 'Mehmet-Parola-1',
        role: 'user',
        mustChangePassword: false,
      })
    ).id;
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
    ayse = client(app, await login(app, 'ayse', USER_PASSWORD));
    mehmet = client(app, await login(app, 'mehmet', 'Mehmet-Parola-1'));

    buildingId = (
      await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Merkez') RETURNING id`, [w.orgId])
    ).rows[0]!.id;
    roomA = await mkRoom('Oda A', 8, ['Ekran', 'Kamera']);
    roomB = await mkRoom('Oda B', 4, ['Ekran']);
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  async function mkRoom(name: string, capacity: number, features: string[] = [], isActive = true, bId = buildingId) {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO rooms (building_id, name, capacity, features, is_active) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [bId, name, capacity, features, isActive],
    );
    return rows[0]!.id;
  }
  const book = (c: ReturnType<typeof client>, roomId: string, startsAt: string, endsAt: string, extra: object = {}) =>
    c.post('/api/reservations', { roomId, title: 'Toplantı', startsAt, endsAt, ...extra });
  const bookOk = async (c: ReturnType<typeof client>, roomId: string, s: string, e: string, extra: object = {}) => {
    const res = await book(c, roomId, s, e, extra);
    expect(res.statusCode, res.body).toBe(201);
    return res.json().reservation as { id: string; [k: string]: any };
  };
  const ownerOf = (who: 'ayse' | 'mehmet') => ({ roomId: roomA, userId: who === 'ayse' ? w.userId : mehmetId });

  // -------------------------------------------------------------------------------------------------------------
  describe('oluşturma', () => {
    it('rezervasyonu oluşturur; sahip, durum ve izinler doğrudur', async () => {
      const r = await bookOk(ayse, roomA, at(60), at(120), { title: 'Haftalık', description: 'Gündem notları', attendeeCount: 5 });
      expect(r).toMatchObject({
        roomId: roomA,
        roomName: 'Oda A',
        buildingName: 'Merkez',
        title: 'Haftalık',
        description: 'Gündem notları',
        attendeeCount: 5,
        status: 'active',
        state: 'upcoming',
        startsAt: at(60),
        endsAt: at(120),
        owner: { id: w.userId, fullName: 'Ayşe Yılmaz' },
        permissions: { canEdit: true, canCancel: true, canEnd: false },
      });
    });

    it('girişsiz 401', async () => {
      expect((await book(client(app), roomA, at(60), at(120))).statusCode).toBe(401);
    });

    it('toplantıyı gizli olarak işaretleyebilir; işaret yalnızca sahibine ve yöneticiye görünür', async () => {
      const r = await bookOk(ayse, roomA, at(60), at(120), { isPrivate: true });
      expect(r.isPrivate).toBe(true);
      expect((await mehmet.get(`/api/reservations/${r.id}`)).json().reservation.isPrivate).toBe(false);
      expect((await admin.get(`/api/reservations/${r.id}`)).json().reservation.isPrivate).toBe(true);
      const off = await ayse.patch(`/api/reservations/${r.id}`, { isPrivate: false });
      expect(off.json().reservation.isPrivate).toBe(false);
      expect((await mehmet.patch(`/api/reservations/${r.id}`, { isPrivate: true })).statusCode).toBe(403);
    });

    it('alan doğrulaması: eksik/geçersiz alanlar alan bazlı hata verir', async () => {
      const bad = await ayse.post('/api/reservations', { roomId: 'degil', title: ' ', startsAt: 'yarın' });
      expect(bad.statusCode).toBe(400);
      const fields = bad.json().error.details.map((d: { field: string }) => d.field).sort();
      expect(fields).toEqual(['endsAt', 'roomId', 'startsAt', 'title']);

      expect((await book(ayse, roomA, at(60), at(120), { title: 'x'.repeat(201) })).statusCode).toBe(400);
      expect((await book(ayse, roomA, at(60), at(120), { attendeeCount: 0 })).statusCode).toBe(400);
      expect((await book(ayse, roomA, '2030-01-10T10:00:00', '2030-01-10T11:00:00')).statusCode).toBe(400); // saat dilimsiz
    });

    it('bitiş başlangıca eşit veya önce olamaz', async () => {
      expect((await book(ayse, roomA, at(60), at(60))).json().error.code).toBe('INVALID_RANGE');
      expect((await book(ayse, roomA, at(120), at(60))).json().error.code).toBe('INVALID_RANGE');
      // Aynı dakikanın içindeki iki zaman dakikaya yuvarlanınca eşit olur.
      const a = new Date(nowMin() + 60 * MIN + 10_000).toISOString();
      const b = new Date(nowMin() + 60 * MIN + 50_000).toISOString();
      expect((await book(ayse, roomA, a, b)).json().error.code).toBe('INVALID_RANGE');
    });

    it('saniye ve milisaniyeyi atarak dakika duyarlığında kaydeder; saat dilimi farkı sorun olmaz', async () => {
      const s = new Date(nowMin() + 60 * MIN + 37_123).toISOString();
      const e = new Date(nowMin() + 120 * MIN + 59_999).toISOString();
      const r = await bookOk(ayse, roomA, s, e);
      expect(r.startsAt).toBe(at(60));
      expect(r.endsAt).toBe(at(120));

      // +03:00 ofsetli aynı anlık zaman da kabul edilir ve UTC olarak saklanır.
      const plus3 = (offset: number) => {
        const d = new Date(nowMin() + offset * MIN + 3 * 60 * MIN);
        return d.toISOString().replace('Z', '+03:00');
      };
      const r2 = await bookOk(ayse, roomB, plus3(60), plus3(90));
      expect(r2.startsAt).toBe(at(60));
    });

    it('geçmişe rezervasyon yapılamaz; yalnızca içinde bulunulan dakika serbesttir', async () => {
      for (const offset of [-30, -5, -2, -1]) {
        const past = await book(ayse, roomA, at(offset), at(30));
        expect(past.statusCode, `offset ${offset}`).toBe(400);
        expect(past.json().error.code).toBe('START_IN_PAST');
      }
      const now = await bookOk(ayse, roomA, at(0), at(30)); // bu dakika: kabul
      expect(now.state).toBe('ongoing');
    });

    it('2 yıldan uzak tarih reddedilir', async () => {
      const far = new Date(Date.now() + 800 * 86_400_000);
      far.setUTCSeconds(0, 0);
      const res = await book(ayse, roomA, far.toISOString(), new Date(far.getTime() + 3600_000).toISOString());
      expect(res.json().error.code).toBe('TOO_FAR_AHEAD');
    });

    it('kurum azami süresi ve 7 günlük teknik sınır uygulanır', async () => {
      await pool.query(`UPDATE organizations SET max_booking_minutes = 120`);
      await bookOk(ayse, roomA, day(1, 8), day(1, 10)); // tam 120 dk
      const over = await book(ayse, roomA, day(2, 8), day(2, 10, 1));
      expect(over.statusCode).toBe(400);
      expect(over.json().error.code).toBe('DURATION_EXCEEDED');
      expect(over.json().error.message).toMatch(/120 dakika/);

      await pool.query(`UPDATE organizations SET max_booking_minutes = NULL`);
      await bookOk(ayse, roomB, day(3, 8), day(3, 20)); // 12 saat serbest
      expect((await book(ayse, roomB, day(10, 0), day(18, 0, 1))).json().error.code).toBe('DURATION_EXCEEDED'); // > 7 gün
    });

    it('katılımcı sayısı oda kapasitesini aşamaz', async () => {
      const over = await book(ayse, roomB, at(60), at(120), { attendeeCount: 5 });
      expect(over.statusCode).toBe(400);
      expect(over.json().error.code).toBe('ATTENDEES_EXCEED_CAPACITY');
      await bookOk(ayse, roomB, at(60), at(120), { attendeeCount: 4 });
    });

    it('pasif oda 409, olmayan oda ve başka kurumun odası 404', async () => {
      const inactive = await mkRoom('Pasif', 4, [], false);
      const res = await book(ayse, inactive, at(60), at(120));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('ROOM_INACTIVE');
      expect((await book(ayse, '00000000-0000-4000-8000-000000000000', at(60), at(120))).statusCode).toBe(404);
      const other = await createOtherOrg(pool);
      expect((await book(ayse, other.roomId, at(60), at(120))).statusCode).toBe(404);
    });

    it('çakışmayı 409 ile reddeder ve çakışan rezervasyonu (başlık, sahip) bildirir', async () => {
      await bookOk(ayse, roomA, day(1, 10), day(1, 11), { title: 'Bütçe toplantısı' });
      const res = await book(mehmet, roomA, day(1, 10, 30), day(1, 11, 30));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('ROOM_UNAVAILABLE');
      expect(res.json().error.details).toEqual([
        expect.objectContaining({ title: 'Bütçe toplantısı', ownerName: 'Ayşe Yılmaz', isOwn: false }),
      ]);
    });

    it('çakışma türleri: kapsayan, kapsanan, kısmi; bitişik aralıklar ve farklı oda serbesttir', async () => {
      await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      expect((await book(mehmet, roomA, day(1, 9), day(1, 12))).statusCode).toBe(409); // kapsayan
      expect((await book(mehmet, roomA, day(1, 10, 15), day(1, 10, 45))).statusCode).toBe(409); // kapsanan
      expect((await book(mehmet, roomA, day(1, 9), day(1, 10, 1))).statusCode).toBe(409); // 1 dk taşan
      expect((await book(mehmet, roomA, day(1, 9), day(1, 10))).statusCode).toBe(201); // bitişik (önce)
      expect((await book(mehmet, roomA, day(1, 11), day(1, 12))).statusCode).toBe(201); // bitişik (sonra)
      expect((await book(mehmet, roomB, day(1, 10), day(1, 11))).statusCode).toBe(201); // farklı oda
    });

    it('iptal edilmiş rezervasyon odayı bloklamaz', async () => {
      await insertRelative(pool, ownerOf('ayse'), 60, 120, { status: 'cancelled' });
      await bookOk(mehmet, roomA, at(60), at(120));
    });

    it('kapalı oda: kapatma aralığına rezervasyon yapılamaz, bitişik yapılabilir', async () => {
      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at, reason) VALUES ($1, $2, $3, 'Bakım')`, [
        roomA,
        day(2, 10),
        day(2, 12),
      ]);
      const res = await book(ayse, roomA, day(2, 11), day(2, 13));
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('ROOM_CLOSED');
      expect(res.json().error.details[0].reason).toBe('Bakım');
      expect((await book(ayse, roomA, day(2, 12), day(2, 13))).statusCode).toBe(201);
      expect((await book(ayse, roomA, day(2, 9), day(2, 10))).statusCode).toBe(201);

      // Süresiz kapatma, başlangıcından sonrasını engeller; öncesini değil.
      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at) VALUES ($1, $2, NULL)`, [roomB, day(5, 0)]);
      expect((await book(ayse, roomB, day(6, 10), day(6, 11))).json().error.code).toBe('ROOM_CLOSED');
      expect((await book(ayse, roomB, day(4, 10), day(4, 11))).statusCode).toBe(201);
    });

    it('aynı kullanıcının çift tıklaması: ikinci istek çakışır ve çakışan kendi kaydı olarak işaretlenir', async () => {
      await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      const dup = await book(ayse, roomA, day(1, 10), day(1, 11));
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error.details[0].isOwn).toBe(true);
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('eş zamanlılık', () => {
    it('aynı odaya aynı saat için 20 eş zamanlı istekten yalnızca biri başarılı olur', async () => {
      const callers = [ayse, mehmet, admin];
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => book(callers[i % 3]!, roomA, day(1, 14), day(1, 15))),
      );
      const codes = results.map((r) => r.statusCode);
      expect(codes.filter((c) => c === 201)).toHaveLength(1);
      expect(codes.filter((c) => c === 409)).toHaveLength(19);
      expect(results.filter((r) => r.statusCode === 409).every((r) => r.json().error.code === 'ROOM_UNAVAILABLE')).toBe(true);
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM reservations WHERE room_id = $1 AND status = 'active'`, [roomA]);
      expect(rows[0].n).toBe(1);
    });

    it('kısmen çakışan 12 eş zamanlı istekten yalnızca biri başarılı olur', async () => {
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) => book(ayse, roomA, day(1, 10, i * 5), day(1, 11, i * 5))),
      );
      expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
      expect(results.filter((r) => ![201, 409].includes(r.statusCode))).toHaveLength(0);
    });

    it('birbirini çakıştırmayan 10 eş zamanlı bitişik istek hepsi başarılı olur (yanlış çakışma yok)', async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) => book(i % 2 ? ayse : mehmet, roomA, day(2, 8 + i), day(2, 9 + i))),
      );
      expect(results.map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    });

    it('rezervasyon ile oda kapatma aynı anda gelirse ikisi birden başarılı olamaz (20 tekrar)', async () => {
      for (let i = 0; i < 20; i++) {
        await pool.query('DELETE FROM reservations');
        await pool.query('DELETE FROM room_closures');
        const [r, c] = await Promise.all([
          book(ayse, roomA, day(3, 10), day(3, 12)),
          admin.post(`/api/rooms/${roomA}/closures`, { startsAt: day(3, 11), endsAt: day(3, 13), reason: 'Bakım' }),
        ]);
        expect([r.statusCode, c.statusCode].sort(), `tur ${i}`).toEqual([201, 409]);
        const conflicts = await pool.query(
          `SELECT count(*)::int AS n FROM reservations r JOIN room_closures c ON c.room_id = r.room_id
            WHERE r.status = 'active' AND tstzrange(r.starts_at, r.ends_at) && tstzrange(c.starts_at, c.ends_at)`,
        );
        expect(conflicts.rows[0].n, `tur ${i}`).toBe(0);
      }
    });

    it('iki rezervasyon aynı anda aynı boş saate taşınırsa yalnızca biri taşınır', async () => {
      const r1 = await bookOk(ayse, roomA, day(1, 9), day(1, 10));
      const r2 = await bookOk(mehmet, roomA, day(1, 10), day(1, 11));
      const [a, b] = await Promise.all([
        ayse.patch(`/api/reservations/${r1.id}`, { startsAt: day(2, 10), endsAt: day(2, 11) }),
        mehmet.patch(`/api/reservations/${r2.id}`, { startsAt: day(2, 10), endsAt: day(2, 11) }),
      ]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    });

    it('aynı rezervasyon aynı anda iki kez iptal edilirse biri başarılı, diğeri 409', async () => {
      const r = await bookOk(ayse, roomA, day(1, 9), day(1, 10));
      const [a, b] = await Promise.all([
        ayse.post(`/api/reservations/${r.id}/cancel`),
        admin.post(`/api/reservations/${r.id}/cancel`),
      ]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('okuma', () => {
    it('başlık herkese görünür; açıklama yalnızca sahibine ve yöneticiye', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11), { title: 'Özel', description: 'Gizli not' });
      const asOwner = (await ayse.get(`/api/reservations/${r.id}`)).json().reservation;
      const asAdmin = (await admin.get(`/api/reservations/${r.id}`)).json().reservation;
      const asOther = (await mehmet.get(`/api/reservations/${r.id}`)).json().reservation;
      expect(asOwner.description).toBe('Gizli not');
      expect(asAdmin.description).toBe('Gizli not');
      expect(asOther.description).toBeNull();
      expect(asOther.title).toBe('Özel');
      expect(asOther.owner.fullName).toBe('Ayşe Yılmaz');
      expect(asOther.permissions).toEqual({ canEdit: false, canCancel: false, canEnd: false });
      expect(asAdmin.permissions).toEqual({ canEdit: true, canCancel: true, canEnd: false });
      // Listede de aynı kural.
      const list = (await mehmet.get(`/api/reservations?from=${day(1, 0)}&to=${day(2, 0)}`)).json().reservations;
      expect(list[0].description).toBeNull();
    });

    it('olmayan, geçersiz ve başka kurumun kimliği; başkasının iptal edilmiş kaydı', async () => {
      expect((await ayse.get('/api/reservations/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
      expect((await ayse.get('/api/reservations/degil')).statusCode).toBe(400);

      const other = await createOtherOrg(pool);
      const foreign = await insertRelative(pool, { roomId: other.roomId, userId: other.userId }, 60, 120);
      expect((await admin.get(`/api/reservations/${foreign}`)).statusCode).toBe(404);

      const cancelled = await insertRelative(pool, ownerOf('ayse'), 60, 120, { status: 'cancelled' });
      expect((await ayse.get(`/api/reservations/${cancelled}`)).statusCode).toBe(200);
      expect((await admin.get(`/api/reservations/${cancelled}`)).statusCode).toBe(200);
      expect((await mehmet.get(`/api/reservations/${cancelled}`)).statusCode).toBe(404);
    });

    it('liste: aralık ya da "when" zorunlu; ikisi birlikte, eksik veya çok geniş aralık reddedilir', async () => {
      const code = async (q: string) => (await ayse.get(`/api/reservations${q}`)).json().error?.code;
      expect(await code('')).toBe('RANGE_REQUIRED');
      expect(await code(`?from=${at(0)}`)).toBe('RANGE_REQUIRED');
      expect(await code(`?from=${at(0)}&to=${at(60)}&when=upcoming`)).toBe('RANGE_REQUIRED');
      expect(await code(`?from=${at(60)}&to=${at(0)}`)).toBe('INVALID_RANGE');
      expect(await code(`?from=${day(0, 0)}&to=${day(63, 0)}`)).toBe('RANGE_TOO_LARGE');
      expect((await ayse.get(`/api/reservations?from=${day(0, 0)}&to=${day(62, 0)}`)).statusCode).toBe(200);
    });

    it('aralık sınırları: bitişi "from"a eşit olan ve başlangıcı "to"ya eşit olan hariç tutulur', async () => {
      await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      const ids = async (from: string, to: string) =>
        (await ayse.get(`/api/reservations?from=${from}&to=${to}`)).json().reservations.length;
      expect(await ids(day(1, 11), day(1, 12))).toBe(0); // tam bitişte başlayan pencere
      expect(await ids(day(1, 9), day(1, 10))).toBe(0); // tam başlangıçta biten pencere
      expect(await ids(day(1, 10, 59), day(1, 12))).toBe(1);
      expect(await ids(day(1, 9), day(1, 10, 1))).toBe(1);
      expect(await ids(day(1, 0), day(2, 0))).toBe(1);
    });

    it('filtreler: oda, bina, "mine"; sıralama başlangıca göredir; kurum yalıtımı', async () => {
      const otherBuilding = (
        await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Ek Bina') RETURNING id`, [w.orgId])
      ).rows[0]!.id;
      const roomC = await mkRoom('Oda C', 6, [], true, otherBuilding);
      await bookOk(ayse, roomA, day(1, 12), day(1, 13), { title: 'A-ayşe' });
      await bookOk(mehmet, roomA, day(1, 9), day(1, 10), { title: 'A-mehmet' });
      await bookOk(ayse, roomB, day(1, 10), day(1, 11), { title: 'B-ayşe' });
      await bookOk(mehmet, roomC, day(1, 10), day(1, 12), { title: 'C-mehmet' }); // B ile aynı başlangıç, daha geç bitiş
      const other = await createOtherOrg(pool);
      await insertRelative(pool, { roomId: other.roomId, userId: other.userId }, 60, 120, { title: 'YABANCI' });

      const titles = async (q: string) =>
        (await ayse.get(`/api/reservations?from=${day(0, 0)}&to=${day(3, 0)}${q}`)).json().reservations.map((r: { title: string }) => r.title);
      expect(await titles('')).toEqual(['A-mehmet', 'B-ayşe', 'C-mehmet', 'A-ayşe']);
      expect(await titles(`&roomId=${roomA}`)).toEqual(['A-mehmet', 'A-ayşe']);
      expect(await titles(`&buildingId=${otherBuilding}`)).toEqual(['C-mehmet']);
      expect(await titles('&mine=true')).toEqual(['B-ayşe', 'A-ayşe']);
      expect(await titles('&limit=2')).toEqual(['A-mehmet', 'B-ayşe']);
    });

    it('durumlar ve "when": geçmiş / devam eden / gelecek doğru sınıflanır, sıralanır', async () => {
      await insertRelative(pool, ownerOf('ayse'), -120, -60, { title: 'bitti' });
      await insertRelative(pool, ownerOf('ayse'), -30, 30, { title: 'sürüyor' });
      await insertRelative(pool, ownerOf('ayse'), 60, 120, { title: 'gelecek' });
      await insertRelative(pool, ownerOf('ayse'), 200, 260, { title: 'iptal', status: 'cancelled' });

      const window = (await ayse.get(`/api/reservations?from=${at(-300)}&to=${at(300)}`)).json().reservations;
      expect(window.map((r: { title: string; state: string }) => [r.title, r.state])).toEqual([
        ['bitti', 'ended'],
        ['sürüyor', 'ongoing'],
        ['gelecek', 'upcoming'],
      ]);
      const upcoming = (await ayse.get('/api/reservations?when=upcoming')).json().reservations;
      expect(upcoming.map((r: { title: string }) => r.title)).toEqual(['sürüyor', 'gelecek']);
      const past = (await ayse.get('/api/reservations?when=past&mine=true')).json().reservations;
      expect(past.map((r: { title: string }) => r.title)).toEqual(['bitti']);

      const ongoing = window[1];
      expect(ongoing.permissions).toEqual({ canEdit: true, canCancel: false, canEnd: true });
      expect(window[0].permissions).toEqual({ canEdit: false, canCancel: false, canEnd: false });
    });

    it('iptal edilenler: varsayılan gizli; sahibi ve yönetici status ile görür, başkası göremez', async () => {
      await insertRelative(pool, ownerOf('ayse'), 60, 120, { title: 'iptalli', status: 'cancelled' });
      await insertRelative(pool, ownerOf('mehmet'), 130, 190, { title: 'aktif' });
      const q = (c: ReturnType<typeof client>, s: string) =>
        c.get(`/api/reservations?when=upcoming&status=${s}`).then((r) => r.json().reservations.map((x: { title: string }) => x.title));
      expect(await q(ayse, 'active')).toEqual(['aktif']);
      expect(await q(ayse, 'cancelled')).toEqual(['iptalli']);
      expect(await q(ayse, 'all')).toEqual(['iptalli', 'aktif']);
      expect(await q(mehmet, 'cancelled')).toEqual([]);
      expect(await q(mehmet, 'all')).toEqual(['aktif']);
      expect(await q(admin, 'cancelled')).toEqual(['iptalli']);
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('düzenleme', () => {
    it('sahibi başlık, açıklama ve katılımcı sayısını günceller', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      const res = await ayse.patch(`/api/reservations/${r.id}`, { title: 'Yeni başlık', description: 'Not', attendeeCount: 6 });
      expect(res.statusCode).toBe(200);
      expect(res.json().reservation).toMatchObject({ title: 'Yeni başlık', description: 'Not', attendeeCount: 6 });
      const clear = await ayse.patch(`/api/reservations/${r.id}`, { description: '', attendeeCount: null });
      expect(clear.json().reservation).toMatchObject({ description: null, attendeeCount: null });
    });

    it('başkası 403; yönetici başkasınınkini düzenleyebilir', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      const denied = await mehmet.patch(`/api/reservations/${r.id}`, { title: 'Hack' });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error.code).toBe('NOT_OWNER');
      expect((await admin.patch(`/api/reservations/${r.id}`, { title: 'Yönetici düzeltti' })).statusCode).toBe(200);
      expect((await ayse.get(`/api/reservations/${r.id}`)).json().reservation.title).toBe('Yönetici düzeltti');
    });

    it('boş gövde ve geçersiz değer reddedilir; olmayan kayıt 404', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      expect((await ayse.patch(`/api/reservations/${r.id}`, {})).json().error.code).toBe('EMPTY_UPDATE');
      expect((await ayse.patch(`/api/reservations/${r.id}`, { title: '' })).statusCode).toBe(400);
      expect((await ayse.patch('/api/reservations/00000000-0000-4000-8000-000000000000', { title: 'x' })).statusCode).toBe(404);
    });

    it('saati değiştirir; kendi eski aralığıyla örtüşen kaydırma çakışma sayılmaz', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      const moved = await ayse.patch(`/api/reservations/${r.id}`, { startsAt: day(1, 10, 30), endsAt: day(1, 11, 30) });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(moved.json().reservation).toMatchObject({ startsAt: day(1, 10, 30), endsAt: day(1, 11, 30) });
    });

    it('başka rezervasyonla veya kapatmayla çakışan taşıma 409', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      await bookOk(mehmet, roomA, day(1, 14), day(1, 15), { title: 'Diğeri' });
      const clash = await ayse.patch(`/api/reservations/${r.id}`, { startsAt: day(1, 14, 30), endsAt: day(1, 15, 30) });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().error.code).toBe('ROOM_UNAVAILABLE');
      expect(clash.json().error.details[0].title).toBe('Diğeri');

      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at) VALUES ($1, $2, $3)`, [roomA, day(1, 17), day(1, 18)]);
      const closed = await ayse.patch(`/api/reservations/${r.id}`, { startsAt: day(1, 17), endsAt: day(1, 18) });
      expect(closed.json().error.code).toBe('ROOM_CLOSED');
      // Başarısız taşıma kaydı değiştirmez.
      expect((await ayse.get(`/api/reservations/${r.id}`)).json().reservation.startsAt).toBe(day(1, 10));
    });

    it('değişen başlangıç geçmişte olamaz; yalnızca bitişi değiştirmek başlangıç denetimine takılmaz', async () => {
      const r = await bookOk(ayse, roomA, at(30), at(90));
      expect((await ayse.patch(`/api/reservations/${r.id}`, { startsAt: at(-60), endsAt: at(90) })).json().error.code).toBe('START_IN_PAST');
      expect((await ayse.patch(`/api/reservations/${r.id}`, { endsAt: at(120) })).statusCode).toBe(200);
    });

    it('başka odaya taşır; kapasite, pasif oda, olmayan ve başka kurumun odası denetlenir', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11), { attendeeCount: 6 });
      const tooSmall = await ayse.patch(`/api/reservations/${r.id}`, { roomId: roomB }); // kapasite 4 < 6
      expect(tooSmall.json().error.code).toBe('ATTENDEES_EXCEED_CAPACITY');

      const inactive = await mkRoom('Pasif', 10, [], false);
      expect((await ayse.patch(`/api/reservations/${r.id}`, { roomId: inactive })).json().error.code).toBe('ROOM_INACTIVE');
      expect((await ayse.patch(`/api/reservations/${r.id}`, { roomId: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
      const other = await createOtherOrg(pool);
      expect((await ayse.patch(`/api/reservations/${r.id}`, { roomId: other.roomId })).statusCode).toBe(404);

      const roomC = await mkRoom('Oda C', 10);
      const ok = await ayse.patch(`/api/reservations/${r.id}`, { roomId: roomC });
      expect(ok.json().reservation).toMatchObject({ roomId: roomC, roomName: 'Oda C' });
    });

    it('katılımcı sayısı artırılırken mevcut oda kapasitesi denetlenir', async () => {
      const r = await bookOk(ayse, roomB, day(1, 10), day(1, 11), { attendeeCount: 2 });
      expect((await ayse.patch(`/api/reservations/${r.id}`, { attendeeCount: 9 })).json().error.code).toBe('ATTENDEES_EXCEED_CAPACITY');
    });

    it('süre değiştiğinde kurum azami süresi yeniden denetlenir; yalnızca başlık değişirse denetlenmez', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 14)); // 4 saat
      await pool.query(`UPDATE organizations SET max_booking_minutes = 60`);
      expect((await ayse.patch(`/api/reservations/${r.id}`, { title: 'Başlık değişti' })).statusCode).toBe(200);
      expect((await ayse.patch(`/api/reservations/${r.id}`, { endsAt: day(1, 13) })).json().error.code).toBe('DURATION_EXCEEDED');
      expect((await ayse.patch(`/api/reservations/${r.id}`, { endsAt: day(1, 11) })).statusCode).toBe(200);
    });

    it('iptal edilmiş ve bitmiş rezervasyon değiştirilemez (yönetici dahil)', async () => {
      const cancelled = await insertRelative(pool, ownerOf('ayse'), 60, 120, { status: 'cancelled' });
      const ended = await insertRelative(pool, ownerOf('ayse'), -120, -60);
      for (const c of [ayse, admin]) {
        expect((await c.patch(`/api/reservations/${cancelled}`, { title: 'x' })).json().error.code).toBe('RESERVATION_CANCELLED');
        expect((await c.patch(`/api/reservations/${ended}`, { title: 'x' })).json().error.code).toBe('RESERVATION_ENDED');
      }
    });

    describe('devam eden toplantı', () => {
      let id: string;
      beforeEach(async () => {
        id = await insertRelative(pool, ownerOf('ayse'), -30, 30, { title: 'Sürüyor' });
      });

      it('bitişi uzatılabilir ve kısaltılabilir; başlık değişebilir', async () => {
        expect((await ayse.patch(`/api/reservations/${id}`, { endsAt: at(90) })).json().reservation.endsAt).toBe(at(90));
        expect((await ayse.patch(`/api/reservations/${id}`, { endsAt: at(10) })).json().reservation.endsAt).toBe(at(10));
        expect((await ayse.patch(`/api/reservations/${id}`, { title: 'Sürüyor (uzadı)' })).statusCode).toBe(200);
      });

      it('başlangıç ve oda değiştirilemez', async () => {
        const start = await ayse.patch(`/api/reservations/${id}`, { startsAt: at(-10) });
        expect(start.statusCode).toBe(409);
        expect(start.json().error.code).toBe('RESERVATION_STARTED');
        expect((await ayse.patch(`/api/reservations/${id}`, { roomId: roomB })).json().error.code).toBe('RESERVATION_STARTED');
        // Başlangıcı olduğu gibi göndermek değişiklik sayılmaz.
        const res = await ayse.patch(`/api/reservations/${id}`, { startsAt: at(-30), endsAt: at(45) });
        expect(res.statusCode, res.body).toBe(200);
      });

      it('bitiş geçmişe çekilemez (erken bitirme için ayrı işlem var)', async () => {
        const res = await ayse.patch(`/api/reservations/${id}`, { endsAt: at(-5) });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('END_IN_PAST');
      });

      it('uzatma sonraki rezervasyona veya kapatmaya çarpıyorsa 409', async () => {
        await insertRelative(pool, ownerOf('mehmet'), 60, 120, { title: 'Sıradaki' });
        const res = await ayse.patch(`/api/reservations/${id}`, { endsAt: at(90) });
        expect(res.statusCode).toBe(409);
        expect(res.json().error.code).toBe('ROOM_UNAVAILABLE');
        expect((await ayse.patch(`/api/reservations/${id}`, { endsAt: at(60) })).statusCode).toBe(200); // tam bitişik
      });
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('iptal', () => {
    it('sahibi iptal eder: kayıt silinmez, durum cancelled olur; oda hemen yeniden alınabilir', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      const res = await ayse.post(`/api/reservations/${r.id}/cancel`);
      expect(res.statusCode).toBe(200);
      expect(res.json().reservation).toMatchObject({
        status: 'cancelled',
        state: 'cancelled',
        permissions: { canEdit: false, canCancel: false, canEnd: false },
      });
      const { rows } = await pool.query(`SELECT status, cancelled_at, cancelled_by FROM reservations WHERE id = $1`, [r.id]);
      expect(rows[0].status).toBe('cancelled');
      expect(rows[0].cancelled_at).toBeInstanceOf(Date);
      expect(rows[0].cancelled_by).toBe(w.userId);
      await bookOk(mehmet, roomA, day(1, 10), day(1, 11));
    });

    it('başkası 403; yönetici başkasınınkini iptal eder (kayıtta cancelled_by yöneticidir)', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      expect((await mehmet.post(`/api/reservations/${r.id}/cancel`)).statusCode).toBe(403);
      expect((await admin.post(`/api/reservations/${r.id}/cancel`)).statusCode).toBe(200);
      const { rows } = await pool.query(`SELECT cancelled_by FROM reservations WHERE id = $1`, [r.id]);
      expect(rows[0].cancelled_by).toBe(w.adminId);
    });

    it('tekrar iptal 409; başlamış 409 (erken bitir önerilir); bitmiş 409; olmayan 404', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      await ayse.post(`/api/reservations/${r.id}/cancel`);
      expect((await ayse.post(`/api/reservations/${r.id}/cancel`)).json().error.code).toBe('RESERVATION_CANCELLED');

      const ongoing = await insertRelative(pool, ownerOf('ayse'), -30, 30);
      const started = await ayse.post(`/api/reservations/${ongoing}/cancel`);
      expect(started.json().error.code).toBe('RESERVATION_STARTED');
      expect(started.json().error.message).toMatch(/erken bitir/);

      const ended = await insertRelative(pool, ownerOf('ayse'), -120, -60);
      expect((await ayse.post(`/api/reservations/${ended}/cancel`)).json().error.code).toBe('RESERVATION_ENDED');
      expect((await ayse.post('/api/reservations/00000000-0000-4000-8000-000000000000/cancel')).statusCode).toBe(404);
    });

    it('başka kurumun rezervasyonu iptal edilemez', async () => {
      const other = await createOtherOrg(pool);
      const foreign = await insertRelative(pool, { roomId: other.roomId, userId: other.userId }, 60, 120);
      expect((await admin.post(`/api/reservations/${foreign}/cancel`)).statusCode).toBe(404);
      const { rows } = await pool.query(`SELECT status FROM reservations WHERE id = $1`, [foreign]);
      expect(rows[0].status).toBe('active');
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('erken bitirme', () => {
    it('devam eden toplantıyı bitirir; oda aynı dakikadan itibaren yeniden alınabilir', async () => {
      const id = await insertRelative(pool, ownerOf('ayse'), -30, 30);
      const res = await ayse.post(`/api/reservations/${id}/end`);
      expect(res.statusCode, res.body).toBe(200);
      const r = res.json().reservation;
      expect(r.state).toBe('ended');
      expect(r.permissions).toEqual({ canEdit: false, canCancel: false, canEnd: false });
      expect(new Date(r.endsAt).getTime()).toBeLessThanOrEqual(Date.now());
      expect(new Date(r.endsAt).getTime() % MIN).toBe(0); // dakikaya hizalı

      // Hemen yeni rezervasyon (şu dakikadan başlayarak) alınabilir.
      await bookOk(mehmet, roomA, at(0), at(30));
    });

    it('başlamamış 409 (iptal önerilir), bitmiş 409, iptal edilmiş 409', async () => {
      const upcoming = await insertRelative(pool, ownerOf('ayse'), 60, 120);
      const ended = await insertRelative(pool, ownerOf('ayse'), -120, -60);
      const cancelled = await insertRelative(pool, ownerOf('ayse'), 200, 260, { status: 'cancelled' });
      expect((await ayse.post(`/api/reservations/${upcoming}/end`)).json().error.code).toBe('RESERVATION_NOT_STARTED');
      expect((await ayse.post(`/api/reservations/${ended}/end`)).json().error.code).toBe('RESERVATION_ENDED');
      expect((await ayse.post(`/api/reservations/${cancelled}/end`)).json().error.code).toBe('RESERVATION_CANCELLED');
    });

    it('başkası 403; yönetici başkasının toplantısını bitirebilir', async () => {
      const id = await insertRelative(pool, ownerOf('ayse'), -30, 30);
      expect((await mehmet.post(`/api/reservations/${id}/end`)).statusCode).toBe(403);
      expect((await admin.post(`/api/reservations/${id}/end`)).statusCode).toBe(200);
    });

    it('bu dakika içinde başlamış toplantı en az 1 dakika sürmüş sayılır (bitiş > başlangıç kuralı korunur)', async () => {
      const id = await insertRelative(pool, ownerOf('ayse'), 0, 30); // tam şu dakikada başladı
      const res = await ayse.post(`/api/reservations/${id}/end`);
      expect(res.statusCode, res.body).toBe(200);
      const r = res.json().reservation;
      expect(new Date(r.endsAt).getTime() - new Date(r.startsAt).getTime()).toBe(MIN);
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('müsait oda arama', () => {
    let roomBusy: string;
    let roomClosed: string;

    beforeEach(async () => {
      roomBusy = await mkRoom('Dolu Oda', 12);
      roomClosed = await mkRoom('Kapalı Oda', 6, ['Ekran']);
      await mkRoom('Pasif Oda', 6, ['Ekran'], false);
      await insertRelative(pool, { roomId: roomBusy, userId: w.userId }, -10, 40);
      await pool.query(
        `INSERT INTO room_closures (room_id, starts_at, ends_at) VALUES ($1, now() - interval '10 minutes', now() + interval '1 hour')`,
        [roomClosed],
      );
    });
    const names = async (c: ReturnType<typeof client>, q = '') =>
      (await c.get(`/api/availability${q}`)).json().rooms.map((r: { name: string }) => r.name);

    it('parametresiz: şu an 30 dakika için boş odalar (dolu, kapalı ve pasif hariç)', async () => {
      const res = await ayse.get('/api/availability');
      expect(res.statusCode).toBe(200);
      expect(res.json().rooms.map((r: { name: string }) => r.name)).toEqual(['Oda A', 'Oda B']);
      const { startsAt, endsAt } = res.json();
      expect(new Date(endsAt).getTime() - new Date(startsAt).getTime()).toBe(30 * MIN);
    });

    it('kapasite, özellik (büyük/küçük harf ve Türkçe duyarsız) ve bina filtreleri', async () => {
      expect(await names(ayse, '?minCapacity=6')).toEqual(['Oda A']);
      expect(await names(ayse, '?features=kamera')).toEqual(['Oda A']);
      expect(await names(ayse, '?features=EKRAN,kamera')).toEqual(['Oda A']);
      expect(await names(ayse, '?features=Ekran')).toEqual(['Oda A', 'Oda B']);
      expect(await names(ayse, '?features=projeksiyon')).toEqual([]);

      await mkRoom('Pano Odası', 4, ['Işıklı Pano']);
      expect(await names(ayse, `?features=${encodeURIComponent('IŞIKLI PANO')}`)).toEqual(['Pano Odası']);
      expect(await names(ayse, `?features=${encodeURIComponent('isikli pano')}`)).toEqual([]); // i ≠ ı

      const otherBuilding = (
        await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Ek') RETURNING id`, [w.orgId])
      ).rows[0]!.id;
      await mkRoom('Ek Oda', 5, [], true, otherBuilding);
      expect(await names(ayse, `?buildingId=${otherBuilding}`)).toEqual(['Ek Oda']);
    });

    it('belirli aralık: çakışan rezervasyon odayı eler, bitişik olan elemez; freeUntil bir sonraki engeli gösterir', async () => {
      await bookOk(ayse, roomA, day(1, 10, 30), day(1, 11, 30));
      expect(await names(ayse, `?startsAt=${day(1, 10)}&endsAt=${day(1, 11)}`)).not.toContain('Oda A');
      expect(await names(ayse, `?startsAt=${day(1, 9)}&endsAt=${day(1, 10, 30)}`)).toContain('Oda A'); // bitişik
      expect(await names(ayse, `?startsAt=${day(1, 11, 30)}&endsAt=${day(1, 12)}`)).toContain('Oda A'); // bitişik (sonra)

      const res = await ayse.get(`/api/availability?startsAt=${day(1, 9)}&endsAt=${day(1, 10)}`);
      const byName = Object.fromEntries(res.json().rooms.map((r: { name: string; freeUntil: string | null }) => [r.name, r.freeUntil]));
      expect(byName['Oda A']).toBe(day(1, 10, 30)); // 10:30'da dolu olacak
      expect(byName['Oda B']).toBeNull(); // ileride engel yok
    });

    it('freeUntil kapatmayı da hesaba katar', async () => {
      await pool.query(`INSERT INTO room_closures (room_id, starts_at, ends_at) VALUES ($1, $2, $3)`, [roomB, day(1, 15), day(1, 16)]);
      await bookOk(ayse, roomB, day(1, 17), day(1, 18));
      const res = await ayse.get(`/api/availability?startsAt=${day(1, 9)}&durationMinutes=60`);
      const b = res.json().rooms.find((r: { name: string }) => r.name === 'Oda B');
      expect(b.freeUntil).toBe(day(1, 15));
    });

    it('geçersiz arama: geçmiş, kısa süre, ters aralık ve kurum azami süresi', async () => {
      const code = async (q: string) => (await ayse.get(`/api/availability${q}`)).json().error?.code;
      expect(await code(`?startsAt=${at(-60)}`)).toBe('START_IN_PAST');
      expect((await ayse.get('/api/availability?durationMinutes=2')).statusCode).toBe(400);
      expect(await code(`?startsAt=${day(1, 11)}&endsAt=${day(1, 10)}`)).toBe('INVALID_RANGE');
      await pool.query(`UPDATE organizations SET max_booking_minutes = 60`);
      expect(await code('?durationMinutes=90')).toBe('DURATION_EXCEEDED');
    });

    it('girişsiz 401; başka kurumun odaları görünmez', async () => {
      expect((await client(app).get('/api/availability')).statusCode).toBe(401);
      await createOtherOrg(pool);
      expect(await names(ayse)).not.toContain('Yabancı Oda');
    });
  });

  // -------------------------------------------------------------------------------------------------------------
  describe('işlem kaydı', () => {
    it('oluşturma, düzenleme, iptal ve erken bitirme kimin yaptığıyla kaydedilir; açıklama kayda girmez', async () => {
      const r = await bookOk(ayse, roomA, day(1, 10), day(1, 11), { title: 'Denetim', description: 'ÇOK-GİZLİ-NOT' });
      await ayse.patch(`/api/reservations/${r.id}`, { title: 'Denetim 2', description: 'BAŞKA-GİZLİ-NOT' });
      await admin.post(`/api/reservations/${r.id}/cancel`);
      const live = await insertRelative(pool, ownerOf('mehmet'), -30, 30);
      await mehmet.post(`/api/reservations/${live}/end`);

      const entries = (await admin.get('/api/audit?limit=100')).json().entries as Array<{ action: string; actor: { username: string }; details: any; entityId: string }>;
      const mine = entries.filter((e) => e.action.startsWith('reservation.'));
      expect(mine.map((e) => e.action).sort()).toEqual(['reservation.cancel', 'reservation.create', 'reservation.end', 'reservation.update']);
      expect(mine.find((e) => e.action === 'reservation.create')).toMatchObject({ actor: { username: 'ayse' }, details: { title: 'Denetim' } });
      const cancel = mine.find((e) => e.action === 'reservation.cancel')!;
      expect(cancel.actor.username).toBe('admin');
      expect(cancel.details.byAdmin).toBe(true);
      expect(mine.find((e) => e.action === 'reservation.update')!.details.before.title).toBe('Denetim');
      expect(JSON.stringify(entries)).not.toMatch(/GİZLİ-NOT/);
    });

    it('başarısız (çakışan) işlem kayıt bırakmaz', async () => {
      await bookOk(ayse, roomA, day(1, 10), day(1, 11));
      await book(mehmet, roomA, day(1, 10), day(1, 11)); // 409
      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'reservation.create'`);
      expect(rows[0].n).toBe(1);
    });
  });
});
