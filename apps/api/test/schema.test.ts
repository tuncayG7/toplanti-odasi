import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL } from './support/env.js';
import { insertReservation, resetDb, seedBasics, type Seed } from './support/fixtures.js';

const EXCLUSION_VIOLATION = '23P01';
const CHECK_VIOLATION = '23514';

describe('rezervasyon veritabanı kısıtları', () => {
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 20 });
  let s: Seed;

  beforeEach(async () => {
    await resetDb(pool);
    s = await seedBasics(pool);
  });
  afterAll(() => pool.end());

  it('aynı odada çakışan aktif rezervasyonu reddeder', async () => {
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
    await expect(
      insertReservation(pool, s, '2030-01-10T10:30:00Z', '2030-01-10T11:30:00Z'),
    ).rejects.toMatchObject({ code: EXCLUSION_VIOLATION });
  });

  it('başka bir aralığı tamamen kapsayan rezervasyonu da reddeder', async () => {
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
    await expect(
      insertReservation(pool, s, '2030-01-10T09:00:00Z', '2030-01-10T12:00:00Z'),
    ).rejects.toMatchObject({ code: EXCLUSION_VIOLATION });
  });

  it('bitişik aralıklara izin verir (10:00 biter, 10:00 başlar)', async () => {
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
    await insertReservation(pool, s, '2030-01-10T11:00:00Z', '2030-01-10T12:00:00Z');
    await insertReservation(pool, s, '2030-01-10T09:00:00Z', '2030-01-10T10:00:00Z');
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM reservations');
    expect(rows[0].n).toBe(3);
  });

  it('farklı odalarda aynı saate izin verir', async () => {
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
    await insertReservation(
      pool,
      { ...s, roomId: s.room2Id },
      '2030-01-10T10:00:00Z',
      '2030-01-10T11:00:00Z',
    );
  });

  it('iptal edilmiş rezervasyon çakışma hesabına katılmaz', async () => {
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z', 'cancelled');
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
  });

  it('rezervasyon iptal edilince aynı saat yeniden alınabilir', async () => {
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
    await pool.query(`UPDATE reservations SET status = 'cancelled', cancelled_at = now()`);
    await insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T11:00:00Z');
  });

  it('bitiş başlangıçtan önce veya eşit olamaz', async () => {
    await expect(
      insertReservation(pool, s, '2030-01-10T11:00:00Z', '2030-01-10T10:00:00Z'),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(
      insertReservation(pool, s, '2030-01-10T10:00:00Z', '2030-01-10T10:00:00Z'),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
  });

  it('10 eş zamanlı aynı istekten yalnızca biri başarılı olur', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        insertReservation(pool, s, '2030-02-01T14:00:00Z', '2030-02-01T15:00:00Z'),
      ),
    );
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(9);
    expect(failed.every((f) => f.reason.code === EXCLUSION_VIOLATION)).toBe(true);
  });

  it('eş zamanlı, kısmen çakışan 10 istekten yalnızca biri başarılı olur', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        insertReservation(
          pool,
          s,
          new Date(Date.UTC(2030, 2, 1, 10, i * 5)).toISOString(), // 5 dk kaydırmalı
          new Date(Date.UTC(2030, 2, 1, 11, i * 5)).toISOString(), // hepsi 1 saatlik
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('kullanıcı adı büyük/küçük harf duyarsız tekil olmalıdır', async () => {
    await expect(
      pool.query(
        `INSERT INTO users (organization_id, username, full_name, password_hash)
         VALUES ($1, 'AYSE', 'Başka Ayşe', 'x')`,
        [s.orgId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('geçersiz rol ve boş başlık reddedilir', async () => {
    await expect(
      pool.query(
        `INSERT INTO users (organization_id, username, full_name, password_hash, role)
         VALUES ($1, 'x', 'X', 'x', 'superuser')`,
        [s.orgId],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(
      pool.query(
        `INSERT INTO reservations (room_id, created_by, title, starts_at, ends_at)
         VALUES ($1, $2, '   ', '2030-01-01T10:00Z', '2030-01-01T11:00Z')`,
        [s.roomId, s.userId],
      ),
    ).rejects.toMatchObject({ code: CHECK_VIOLATION });
  });
});
