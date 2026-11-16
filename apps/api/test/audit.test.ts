import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { writeAudit } from '../src/audit.js';
import { ADMIN_PASSWORD, USER_PASSWORD, client, createOtherOrg, createWorld, login, makeApp, makePool, type World } from './support/app.js';

describe('işlem kaydı (audit)', () => {
  const pool: pg.Pool = makePool();
  let app: FastifyInstance;
  let w: World;
  let admin: ReturnType<typeof client>;

  beforeAll(async () => {
    app = await makeApp(pool);
  });
  beforeEach(async () => {
    w = await createWorld(pool);
    admin = client(app, await login(app, 'admin', ADMIN_PASSWORD));
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const entries = async (q = '') => (await admin.get(`/api/audit${q}`)).json();

  it('yalnızca yönetici okuyabilir', async () => {
    const user = client(app, await login(app, 'ayse', USER_PASSWORD));
    expect((await user.get('/api/audit')).statusCode).toBe(403);
    expect((await client(app).get('/api/audit')).statusCode).toBe(401);
  });

  it('yönetim işlemleri kimin yaptığıyla kaydedilir', async () => {
    const b = await admin.post('/api/buildings', { name: 'Merkez' });
    const room = await admin.post('/api/rooms', { buildingId: b.json().building.id, name: 'Oda 1', capacity: 4 });
    await admin.post('/api/users', { username: 'yeni', fullName: 'Yeni Kişi', password: 'YeniKisi-123' });
    await admin.patch('/api/organization', { name: 'Yeni Ad' });
    await admin.del(`/api/rooms/${room.json().room.id}`);

    const { entries: list } = await entries();
    const actions = list.map((e: { action: string }) => e.action);
    for (const a of ['building.create', 'room.create', 'user.create', 'organization.update', 'room.delete', 'auth.login']) {
      expect(actions).toContain(a);
    }
    const created = list.find((e: { action: string }) => e.action === 'building.create');
    expect(created.actor).toMatchObject({ username: 'admin' });
    expect(created.details).toMatchObject({ name: 'Merkez' });
    // En yeni kayıt başta.
    expect(list[0].action).toBe('room.delete');
  });

  it('parolalar ve parola özetleri kayda asla girmez', async () => {
    await admin.post('/api/users', { username: 'yeni', fullName: 'Yeni Kişi', password: 'GizliParola-999' });
    const u = (await admin.get('/api/users')).json().users.find((x: { username: string }) => x.username === 'yeni');
    await admin.post(`/api/users/${u.id}/reset-password`, { password: 'BaskaGizli-888' });
    await client(app, await login(app, 'ayse', USER_PASSWORD)).post('/api/auth/change-password', {
      currentPassword: USER_PASSWORD,
      newPassword: 'DegisenParola-777',
    });
    const { rows } = await pool.query(`SELECT details::text AS d FROM audit_log`);
    const blob = rows.map((r) => r.d).join('\n');
    expect(blob).not.toMatch(/GizliParola|BaskaGizli|DegisenParola|UserPass|scrypt/);
    const actions = (await entries()).entries.map((e: { action: string }) => e.action);
    expect(actions).toContain('user.password_reset');
    expect(actions).toContain('user.password_change');
  });

  it('başarısız girişler kaydedilir (kullanıcı adı ve IP ile; parola olmadan)', async () => {
    await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ayse', password: 'yanlis-parola' } });
    await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'hayalet', password: 'yanlis-parola' } });
    const failed = (await entries()).entries.filter((e: { action: string }) => e.action === 'auth.login_failed');
    expect(failed).toHaveLength(2);
    expect(failed.map((f: { details: { username: string } }) => f.details.username).sort()).toEqual(['ayse', 'hayalet']);
    expect(JSON.stringify(failed)).not.toContain('yanlis-parola');
  });

  it('bir işlem başarısız olup geri alınırsa kaydı da kalmaz (aynı transaction)', async () => {
    const b = await admin.post('/api/buildings', { name: 'Merkez' });
    expect(b.statusCode).toBe(201);
    const dup = await admin.post('/api/buildings', { name: 'merkez' });
    expect(dup.statusCode).toBe(409);
    const creates = (await entries()).entries.filter((e: { action: string }) => e.action === 'building.create');
    expect(creates).toHaveLength(1);
  });

  it('sayfalama: limit ve nextBefore ile tüm kayıtlar tekrarsız gezilir', async () => {
    for (let i = 0; i < 5; i++) await admin.post('/api/buildings', { name: `Bina ${i}` });
    const seen: string[] = [];
    let before: string | null = null;
    for (let guard = 0; guard < 20; guard++) {
      const page: { entries: Array<{ id: string }>; nextBefore: string | null } = await entries(
        `?limit=2${before ? `&before=${before}` : ''}`,
      );
      seen.push(...page.entries.map((e) => e.id));
      if (!page.nextBefore) break;
      before = page.nextBefore;
    }
    const total = (await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE organization_id = $1`, [w.orgId])).rows[0].n;
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    expect((await admin.get('/api/audit?limit=0')).statusCode).toBe(400);
    expect((await admin.get('/api/audit?limit=999')).statusCode).toBe(400);
  });

  it('başka kurumun kayıtları görünmez', async () => {
    const other = await createOtherOrg(pool);
    await writeAudit(pool, {
      organizationId: other.orgId,
      actorId: other.userId,
      action: 'secret.action',
      entityType: 'x',
    });
    expect(JSON.stringify(await entries())).not.toContain('secret.action');
  });
});
