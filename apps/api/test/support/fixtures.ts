import type { Pool } from '../../src/db.js';

export async function resetDb(pool: Pool) {
  await pool.query(
    'TRUNCATE audit_log, panel_pairings, reservations, room_closures, rooms, buildings, users, organizations RESTART IDENTITY CASCADE',
  );
}

export interface Seed {
  orgId: string;
  userId: string;
  roomId: string;
  room2Id: string;
}

export async function seedBasics(pool: Pool): Promise<Seed> {
  const org = await pool.query<{ id: string }>(
    `INSERT INTO organizations (name) VALUES ('Test Kurumu') RETURNING id`,
  );
  const orgId = org.rows[0]!.id;
  const user = await pool.query<{ id: string }>(
    `INSERT INTO users (organization_id, username, full_name, password_hash)
     VALUES ($1, 'ayse', 'Ayşe Yılmaz', 'x') RETURNING id`,
    [orgId],
  );
  const building = await pool.query<{ id: string }>(
    `INSERT INTO buildings (organization_id, name) VALUES ($1, 'Merkez') RETURNING id`,
    [orgId],
  );
  const rooms = await pool.query<{ id: string }>(
    `INSERT INTO rooms (building_id, name, capacity) VALUES
       ($1, 'Oda A', 8), ($1, 'Oda B', 4) RETURNING id`,
    [building.rows[0]!.id],
  );
  return {
    orgId,
    userId: user.rows[0]!.id,
    roomId: rooms.rows[0]!.id,
    room2Id: rooms.rows[1]!.id,
  };
}

export function insertReservation(
  pool: Pool,
  s: { roomId: string; userId: string },
  start: string,
  end: string,
  status: 'active' | 'cancelled' = 'active',
) {
  return pool.query(
    `INSERT INTO reservations (room_id, created_by, title, starts_at, ends_at, status, cancelled_at)
     VALUES ($1, $2, 'Toplantı', $3, $4, $5, CASE WHEN $5 = 'cancelled' THEN now() END)`,
    [s.roomId, s.userId, start, end, status],
  );
}

/** Şimdiye göre dakika cinsinden göreli (dakikaya hizalı) rezervasyon ekler; durum geçişlerini denemek için. */
export async function insertRelative(
  pool: Pool,
  s: { roomId: string; userId: string },
  fromMin: number,
  toMin: number,
  opts: { status?: 'active' | 'cancelled'; title?: string } = {},
): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO reservations (room_id, created_by, title, starts_at, ends_at, status, cancelled_at)
     VALUES ($1, $2, $5,
             date_trunc('minute', now()) + make_interval(mins => $3::int),
             date_trunc('minute', now()) + make_interval(mins => $4::int),
             $6::text, CASE WHEN $6::text = 'cancelled' THEN now() END)
     RETURNING id`,
    [s.roomId, s.userId, fromMin, toMin, opts.title ?? 'Toplantı', opts.status ?? 'active'],
  );
  return rows[0]!.id;
}
