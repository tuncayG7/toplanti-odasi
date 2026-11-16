import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createUser } from '../src/modules/users/service.js';
import { ADMIN_PASSWORD, USER_PASSWORD, client, createWorld, login, makeApp, makePool, type World } from './support/app.js';

const MIN = 60_000;
const day = (n: number, h = 10, m = 0) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n, h, m)).toISOString();
};

describe('gizlilik: başlık ve sahip adı', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let admin: ReturnType<typeof client>;
  let ayse: ReturnType<typeof client>; // rezervasyon sahibi
  let mehmet: ReturnType<typeof client>; // başka kullanıcı
  let roomId: string;
  let resId: string;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
    await createUser(pool, {
      organizationId: w.orgId,
      username: 'mehmet',
      fullName: 'Mehmet Demir',
      password: 'Mehmet-Parola-1',
      role: 'user',
      mustChangePassword: false,
    });
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
    ayse = client(app, await login(app, 'ayse', USER_PASSWORD));
    mehmet = client(app, await login(app, 'mehmet', 'Mehmet-Parola-1'));
    const b = (
      await pool.query<{ id: string }>(`INSERT INTO buildings (organization_id, name) VALUES ($1, 'Merkez') RETURNING id`, [w.orgId])
    ).rows[0]!.id;
    roomId = (
      await pool.query<{ id: string }>(`INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Oda A', 8) RETURNING id`, [b])
    ).rows[0]!.id;
    const res = await ayse.post('/api/reservations', {
      roomId,
      title: 'Maaş görüşmesi',
      description: 'Gizli açıklama',
      startsAt: day(1, 10),
      endsAt: day(1, 11),
    });
    expect(res.statusCode, res.body).toBe(201);
    resId = res.json().reservation.id;
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const setOrg = (body: object) => admin.patch('/api/organization', body);
  const viewAs = async (c: ReturnType<typeof client>) => (await c.get(`/api/reservations/${resId}`)).json().reservation;
  const listAs = async (c: ReturnType<typeof client>) =>
    (await c.get(`/api/reservations?from=${day(1, 0)}&to=${day(2, 0)}`)).json().reservations[0];

  it('varsayılan: başlık ve sahip adı herkese görünür', async () => {
    const r = await viewAs(mehmet);
    expect(r).toMatchObject({ title: 'Maaş görüşmesi', titleHidden: false, ownerHidden: false });
    expect(r.owner).toMatchObject({ fullName: 'Ayşe Yılmaz' });
  });

  describe('kurum ayarları', () => {
    it('ayarlar yalnızca yöneticiyle değişir; herkes okuyabilir', async () => {
      expect((await mehmet.patch('/api/organization', { showTitlesToEveryone: false })).statusCode).toBe(403);
      const res = await setOrg({ showTitlesToEveryone: false, showOwnersToEveryone: false });
      expect(res.json().organization).toMatchObject({ showTitlesToEveryone: false, showOwnersToEveryone: false });
      const read = (await mehmet.get('/api/organization')).json().organization;
      expect(read).toMatchObject({ showTitlesToEveryone: false, showOwnersToEveryone: false });
    });

    it('başlık gizliyken: başkası başlığı görmez, sahip adını görür; sahibi ve yönetici her şeyi görür', async () => {
      await setOrg({ showTitlesToEveryone: false });
      for (const get of [viewAs, listAs]) {
        const other = await get(mehmet);
        expect(other).toMatchObject({ title: null, titleHidden: true, ownerHidden: false });
        expect(other.owner.fullName).toBe('Ayşe Yılmaz');
        expect(await get(ayse)).toMatchObject({ title: 'Maaş görüşmesi', titleHidden: false });
        expect(await get(admin)).toMatchObject({ title: 'Maaş görüşmesi', titleHidden: false });
      }
    });

    it('sahip adı gizliyken: başkası sahibi görmez (ad ve kimlik yok), başlığı görür', async () => {
      await setOrg({ showOwnersToEveryone: false });
      const res = await mehmet.get(`/api/reservations/${resId}`);
      const other = res.json().reservation;
      expect(other).toMatchObject({ title: 'Maaş görüşmesi', owner: null, ownerHidden: true });
      expect(res.body).not.toContain('Ayşe');
      expect(res.body).not.toContain(w.userId);
      expect((await viewAs(ayse)).owner.fullName).toBe('Ayşe Yılmaz');
      expect((await viewAs(admin)).owner.fullName).toBe('Ayşe Yılmaz');
    });

    it('ikisi de gizliyken başkası yalnızca saat aralığını görür; izinler yine kapalıdır', async () => {
      await setOrg({ showTitlesToEveryone: false, showOwnersToEveryone: false });
      const res = await mehmet.get(`/api/reservations?from=${day(1, 0)}&to=${day(2, 0)}`);
      expect(res.body).not.toMatch(/Maaş|Ayşe|Gizli açıklama/);
      expect(res.json().reservations[0]).toMatchObject({
        title: null,
        owner: null,
        description: null,
        startsAt: day(1, 10),
        endsAt: day(1, 11),
        state: 'upcoming',
        permissions: { canEdit: false, canCancel: false, canEnd: false },
      });
    });

    it('ayar geri açılınca görünürlük hemen geri gelir', async () => {
      await setOrg({ showTitlesToEveryone: false });
      expect((await viewAs(mehmet)).title).toBeNull();
      await setOrg({ showTitlesToEveryone: true });
      expect((await viewAs(mehmet)).title).toBe('Maaş görüşmesi');
    });
  });

  describe('gizli toplantı işareti', () => {
    beforeEach(async () => {
      await ayse.patch(`/api/reservations/${resId}`, { isPrivate: true });
    });

    it('kurum ayarı "herkese açık" olsa bile başlık ve sahip başkasından gizlenir', async () => {
      const res = await mehmet.get(`/api/reservations/${resId}`);
      expect(res.json().reservation).toMatchObject({ title: null, titleHidden: true, owner: null, ownerHidden: true });
      expect(res.body).not.toMatch(/Maaş|Ayşe/);
    });

    it('sahibi ve yönetici görmeye devam eder; işareti kaldırınca açılır', async () => {
      expect(await viewAs(ayse)).toMatchObject({ title: 'Maaş görüşmesi', isPrivate: true });
      expect(await viewAs(admin)).toMatchObject({ title: 'Maaş görüşmesi', isPrivate: true });
      await ayse.patch(`/api/reservations/${resId}`, { isPrivate: false });
      expect((await viewAs(mehmet)).title).toBe('Maaş görüşmesi');
    });

    it('gizli toplantı yine de odayı bloklar: çakışma yanıtında başlık/sahip yok, "kendi kaydı" bilgisi doğru', async () => {
      const clash = await mehmet.post('/api/reservations', { roomId, title: 'Çakışan', startsAt: day(1, 10, 30), endsAt: day(1, 11, 30) });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().error.code).toBe('ROOM_UNAVAILABLE');
      expect(clash.json().error.details).toEqual([
        { id: resId, startsAt: day(1, 10), endsAt: day(1, 11), isOwn: false, title: null, ownerName: null },
      ]);
      expect(clash.body).not.toMatch(/Maaş|Ayşe/);

      const own = await ayse.post('/api/reservations', { roomId, title: 'Aynı', startsAt: day(1, 10), endsAt: day(1, 11) });
      expect(own.json().error.details[0]).toMatchObject({ isOwn: true, title: 'Maaş görüşmesi', ownerName: 'Ayşe Yılmaz' });
      const adm = await admin.post('/api/reservations', { roomId, title: 'Yönetici', startsAt: day(1, 10), endsAt: day(1, 11) });
      expect(adm.json().error.details[0]).toMatchObject({ isOwn: false, title: 'Maaş görüşmesi', ownerName: 'Ayşe Yılmaz' });
    });

    it('kurum ayarlarına göre çakışma ayrıntısı da maskelenir (başlık açık, sahip kapalı)', async () => {
      await ayse.patch(`/api/reservations/${resId}`, { isPrivate: false });
      await setOrg({ showOwnersToEveryone: false });
      const clash = await mehmet.post('/api/reservations', { roomId, title: 'Çakışan', startsAt: day(1, 10), endsAt: day(1, 11) });
      expect(clash.json().error.details[0]).toMatchObject({ title: 'Maaş görüşmesi', ownerName: null, isOwn: false });
    });

    it('gizli toplantı müsait oda aramasında odayı yine dolu gösterir', async () => {
      const res = await mehmet.get(`/api/availability?startsAt=${day(1, 10)}&endsAt=${day(1, 11)}`);
      expect(res.json().rooms.map((r: { name: string }) => r.name)).not.toContain('Oda A');
    });

    it('işlem kaydı yalnızca yöneticiye açıktır ve açıklama metni içermez', async () => {
      expect((await mehmet.get('/api/audit')).statusCode).toBe(403);
      const entries = (await admin.get('/api/audit?limit=100')).json().entries;
      expect(JSON.stringify(entries)).not.toContain('Gizli açıklama');
    });
  });

  it('iptal edilen gizli kayıt başkasına hiç görünmez', async () => {
    await ayse.patch(`/api/reservations/${resId}`, { isPrivate: true });
    await ayse.post(`/api/reservations/${resId}/cancel`);
    expect((await mehmet.get(`/api/reservations/${resId}`)).statusCode).toBe(404);
    const list = await mehmet.get(`/api/reservations?from=${day(1, 0)}&to=${day(2, 0)}&status=all`);
    expect(list.json().reservations).toEqual([]);
  });

  it('süre sınırı vb. kurum ayarı değişikliği gizlilik ayarlarını sıfırlamaz', async () => {
    await setOrg({ showTitlesToEveryone: false });
    await setOrg({ maxBookingMinutes: 120 });
    expect((await mehmet.get('/api/organization')).json().organization.showTitlesToEveryone).toBe(false);
    expect(MIN).toBeGreaterThan(0);
  });
});
