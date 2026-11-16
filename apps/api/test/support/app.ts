import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { loadConfig } from '../../src/config.js';
import { LoginRateLimiter } from '../../src/modules/auth/rate-limit.js';
import { createUser } from '../../src/modules/users/service.js';
import { buildApp } from '../../src/server.js';
import { TEST_DATABASE_URL } from './env.js';
import { resetDb } from './fixtures.js';

export const ADMIN_PASSWORD = 'AdminPass123';
export const USER_PASSWORD = 'UserPass123';

export function makePool() {
  return new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 20 });
}

/** Testlerde varsayılan olarak hız sınırı devreye girmesin diye çok yüksek limitli sınırlayıcı. */
export const relaxedLimiter = () =>
  new LoginRateLimiter({ windowMs: 60_000, maxPerAccountIp: 10_000, maxPerAccount: 10_000, maxPerIp: 10_000 });

export function makeApp(
  pool: pg.Pool,
  limiter: LoginRateLimiter = relaxedLimiter(),
  panelLimiter?: LoginRateLimiter,
  pairingLimiter?: LoginRateLimiter,
) {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL });
  return buildApp({ config, pool, limiter, ...(panelLimiter ? { panelLimiter } : {}), ...(pairingLimiter ? { pairingLimiter } : {}) });
}

export interface World {
  orgId: string;
  adminId: string;
  userId: string;
}

/** Temiz veritabanı + bir kurum, bir yönetici (admin) ve bir normal kullanıcı (ayse). */
export async function createWorld(pool: pg.Pool): Promise<World> {
  await resetDb(pool);
  const org = await pool.query<{ id: string }>(`INSERT INTO organizations (name) VALUES ('Test Kurumu') RETURNING id`);
  const orgId = org.rows[0]!.id;
  const admin = await createUser(pool, {
    organizationId: orgId,
    username: 'admin',
    fullName: 'Yönetici',
    password: ADMIN_PASSWORD,
    role: 'admin',
    mustChangePassword: false,
  });
  const user = await createUser(pool, {
    organizationId: orgId,
    username: 'ayse',
    fullName: 'Ayşe Yılmaz',
    password: USER_PASSWORD,
    role: 'user',
    mustChangePassword: false,
  });
  return { orgId, adminId: admin.id, userId: user.id };
}

/** İkinci bir kurum ve içinde yönetici; kurumlar arası yalıtımı denemek için. */
export async function createOtherOrg(pool: pg.Pool) {
  const org = await pool.query<{ id: string }>(`INSERT INTO organizations (name) VALUES ('Başka Kurum') RETURNING id`);
  const orgId = org.rows[0]!.id;
  const user = await createUser(pool, {
    organizationId: orgId,
    username: 'baska',
    fullName: 'Başka Kullanıcı',
    password: 'OtherPass123',
    role: 'admin',
    mustChangePassword: false,
  });
  const building = await pool.query<{ id: string }>(
    `INSERT INTO buildings (organization_id, name) VALUES ($1, 'Yabancı Bina') RETURNING id`,
    [orgId],
  );
  const room = await pool.query<{ id: string }>(
    `INSERT INTO rooms (building_id, name, capacity) VALUES ($1, 'Yabancı Oda', 5) RETURNING id`,
    [building.rows[0]!.id],
  );
  return { orgId, userId: user.id, buildingId: building.rows[0]!.id, roomId: room.rows[0]!.id };
}

export async function login(app: FastifyInstance, username: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  if (res.statusCode !== 200) throw new Error(`Giriş başarısız (${res.statusCode}): ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === 'sid');
  if (!cookie) throw new Error('Oturum çerezi dönmedi');
  return cookie.value;
}

export function client(app: FastifyInstance, sid?: string) {
  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, ...(payload ? { payload } : {}), ...(sid ? { cookies: { sid } } : {}) });
  return {
    get: (url: string) => call('GET', url),
    post: (url: string, payload?: object) => call('POST', url, payload),
    patch: (url: string, payload?: object) => call('PATCH', url, payload),
    del: (url: string) => call('DELETE', url),
  };
}
