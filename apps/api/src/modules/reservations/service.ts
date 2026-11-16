import type { PoolClient } from 'pg';
import { writeAudit } from '../../audit.js';
import { PG, pgCode, withTransaction, type Pool, type Queryable } from '../../db.js';
import { badRequest, conflict, forbidden, notFound } from '../../errors.js';
import { buildSet } from '../../sql.js';
import type { AuthUser } from '../auth/sessions.js';
import { truncateToMinute, validateRange } from './rules.js';

export type ReservationState = 'upcoming' | 'ongoing' | 'ended' | 'cancelled';

interface Row {
  id: string;
  room_id: string;
  room_name: string;
  building_id: string;
  building_name: string;
  title: string | null;
  title_hidden: boolean;
  description: string | null;
  attendee_count: number | null;
  starts_at: Date;
  ends_at: Date;
  status: 'active' | 'cancelled';
  is_mine: boolean;
  is_private: boolean;
  owner_id: string | null;
  owner_name: string | null;
  owner_hidden: boolean;
  state: ReservationState;
  created_at: Date;
  updated_at: Date;
}

/**
 * Gizlilik kuralı (SQL'de uygulanır; gizli veri uygulama belleğine hiç gelmez):
 *  - Sahibi ve yönetici her şeyi görür.
 *  - Diğerleri için başlık, kurum ayarı "herkese açık" ve rezervasyon "gizli" değilse görünür; sahip adı için de aynı.
 *  - Açıklama yalnızca sahibine ve yöneticiye görünür.
 * Parametreler: $1 kurum, $2 isteği yapan kullanıcı, $3 yönetici mi.
 */
const MANAGER = `($3::boolean OR res.created_by = $2::uuid)`;
const TITLE_VISIBLE = `(${MANAGER} OR (o.show_titles_to_all AND NOT res.is_private))`;
const OWNER_VISIBLE = `(${MANAGER} OR (o.show_owners_to_all AND NOT res.is_private))`;

const SELECT = `
  SELECT res.id, res.room_id, ro.name AS room_name, ro.building_id, b.name AS building_name,
         CASE WHEN ${TITLE_VISIBLE} THEN res.title END AS title,
         NOT ${TITLE_VISIBLE} AS title_hidden,
         CASE WHEN ${MANAGER} THEN res.description END AS description,
         res.attendee_count, res.starts_at, res.ends_at, res.status,
         (res.created_by = $2::uuid) AS is_mine, res.is_private,
         CASE WHEN ${OWNER_VISIBLE} THEN res.created_by END AS owner_id,
         CASE WHEN ${OWNER_VISIBLE} THEN u.full_name END AS owner_name,
         NOT ${OWNER_VISIBLE} AS owner_hidden,
         CASE WHEN res.status = 'cancelled' THEN 'cancelled'
              WHEN res.ends_at <= now() THEN 'ended'
              WHEN res.starts_at <= now() THEN 'ongoing'
              ELSE 'upcoming' END AS state,
         res.created_at, res.updated_at
    FROM reservations res
    JOIN rooms ro ON ro.id = res.room_id
    JOIN buildings b ON b.id = ro.building_id
    JOIN organizations o ON o.id = b.organization_id
    JOIN users u ON u.id = res.created_by
   WHERE b.organization_id = $1::uuid`;

const baseParams = (actor: AuthUser) => [actor.organizationId, actor.id, actor.role === 'admin'];

export function toDto(r: Row, actor: AuthUser) {
  const canManage = r.is_mine || actor.role === 'admin';
  return {
    id: r.id,
    roomId: r.room_id,
    roomName: r.room_name,
    buildingId: r.building_id,
    buildingName: r.building_name,
    title: r.title,
    titleHidden: r.title_hidden,
    description: r.description,
    attendeeCount: r.attendee_count,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    status: r.status,
    state: r.state,
    owner: r.owner_hidden ? null : { id: r.owner_id, fullName: r.owner_name },
    ownerHidden: r.owner_hidden,
    isMine: r.is_mine,
    // Gizli işareti yalnızca sahibine ve yöneticiye gösterilir.
    isPrivate: canManage ? r.is_private : false,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    permissions: {
      canEdit: canManage && (r.state === 'upcoming' || r.state === 'ongoing'),
      canCancel: canManage && r.state === 'upcoming',
      canEnd: canManage && r.state === 'ongoing',
    },
  };
}
export type ReservationDto = ReturnType<typeof toDto>;

/** Başkasının iptal edilmiş rezervasyonu yönetici dışındakilere görünmez. */
async function fetchRow(db: Queryable, actor: AuthUser, id: string): Promise<Row> {
  const { rows } = await db.query<Row>(
    `${SELECT} AND res.id = $4::uuid AND (res.status = 'active' OR $3::boolean OR res.created_by = $2::uuid)`,
    [...baseParams(actor), id],
  );
  if (!rows[0]) throw notFound('Rezervasyon bulunamadı.');
  return rows[0];
}

export async function getReservation(db: Queryable, actor: AuthUser, id: string): Promise<ReservationDto> {
  return toDto(await fetchRow(db, actor, id), actor);
}

// ---------------------------------------------------------------------------------------------------------------
// Ortak yardımcılar
// ---------------------------------------------------------------------------------------------------------------

async function dbNow(tx: Queryable): Promise<Date> {
  return (await tx.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
}

interface RoomInfo {
  id: string;
  name: string;
  capacity: number;
  is_active: boolean;
}

/**
 * Odayı PAYLAŞIMLI kilitler. Oda kapatma (FOR UPDATE) ve oda güncelleme bu kilitle sıraya girer; böylece
 * "rezervasyon ile kapatma aynı anda" yarışı oluşmaz. Birden çok rezervasyon aynı anda paylaşımlı kilit alabilir;
 * asıl çakışma koruması veritabanındaki EXCLUDE kısıtıdır.
 */
async function lockRoomShared(tx: Queryable, orgId: string, roomId: string): Promise<RoomInfo> {
  const { rows } = await tx.query<RoomInfo>(
    `SELECT r.id, r.name, r.capacity, r.is_active
       FROM rooms r JOIN buildings b ON b.id = r.building_id
      WHERE r.id = $1 AND b.organization_id = $2
        FOR SHARE OF r`,
    [roomId, orgId],
  );
  if (!rows[0]) throw notFound('Oda bulunamadı.');
  return rows[0];
}

async function orgMaxMinutes(tx: Queryable, orgId: string): Promise<number | null> {
  const { rows } = await tx.query<{ max_booking_minutes: number | null }>(
    'SELECT max_booking_minutes FROM organizations WHERE id = $1',
    [orgId],
  );
  return rows[0]?.max_booking_minutes ?? null;
}

async function assertNoClosure(tx: Queryable, roomId: string, start: Date, end: Date): Promise<void> {
  const { rows } = await tx.query<{ id: string; starts_at: Date; ends_at: Date | null; reason: string | null }>(
    `SELECT id, starts_at, ends_at, reason FROM room_closures
      WHERE room_id = $1
        AND tstzrange(starts_at, COALESCE(ends_at, 'infinity'::timestamptz), '[)')
            && tstzrange($2::timestamptz, $3::timestamptz, '[)')
      ORDER BY starts_at LIMIT 5`,
    [roomId, start, end],
  );
  if (rows.length > 0) {
    throw conflict(
      'ROOM_CLOSED',
      'Oda bu saat aralığında kullanıma kapalı.',
      rows.map((c) => ({ id: c.id, startsAt: c.starts_at, endsAt: c.ends_at, reason: c.reason })),
    );
  }
}

function assertCapacity(attendeeCount: number | null | undefined, room: RoomInfo): void {
  if (attendeeCount != null && attendeeCount > room.capacity) {
    throw badRequest(
      'ATTENDEES_EXCEED_CAPACITY',
      `Katılımcı sayısı (${attendeeCount}) oda kapasitesini (${room.capacity}) aşıyor.`,
    );
  }
}

interface Placement {
  roomId: string;
  start: Date;
  end: Date;
  /** Düzenlemede kayıt kendisiyle çakışmış sayılmaz. */
  excludeId?: string;
}

/**
 * Yazma sorgusunu SAVEPOINT içinde çalıştırır. Veritabanı çakışma kısıtı (23P01) ihlal edilirse
 * çakışan rezervasyonları bulup anlaşılır bir 409 hatasına çevirir.
 */
async function guardedWrite<R extends object>(
  tx: PoolClient,
  actor: AuthUser,
  place: Placement,
  sql: string,
  params: unknown[],
): Promise<R[]> {
  await tx.query('SAVEPOINT overlap_guard');
  try {
    const res = await tx.query<R>(sql, params);
    await tx.query('RELEASE SAVEPOINT overlap_guard');
    return res.rows;
  } catch (err) {
    if (pgCode(err) !== PG.EXCLUSION_VIOLATION) throw err;
    await tx.query('ROLLBACK TO SAVEPOINT overlap_guard');
    // Çakışan kayıtların başlık/sahibi de aynı gizlilik kuralına tabidir; kimlik yerine "kendi kaydı mı" bilgisi verilir.
    const { rows } = await tx.query<{
      id: string;
      starts_at: Date;
      ends_at: Date;
      is_own: boolean;
      title: string | null;
      owner_name: string | null;
    }>(
      `SELECT res.id, res.starts_at, res.ends_at, (res.created_by = $5::uuid) AS is_own,
              CASE WHEN ${TITLE_VISIBLE.replaceAll('$2', '$5').replaceAll('$3', '$6')} THEN res.title END AS title,
              CASE WHEN ${OWNER_VISIBLE.replaceAll('$2', '$5').replaceAll('$3', '$6')} THEN u.full_name END AS owner_name
         FROM reservations res
         JOIN users u ON u.id = res.created_by
         JOIN rooms ro ON ro.id = res.room_id
         JOIN buildings b ON b.id = ro.building_id
         JOIN organizations o ON o.id = b.organization_id
        WHERE res.room_id = $1 AND res.status = 'active'
          AND ($4::uuid IS NULL OR res.id <> $4::uuid)
          AND tstzrange(res.starts_at, res.ends_at, '[)') && tstzrange($2::timestamptz, $3::timestamptz, '[)')
        ORDER BY res.starts_at LIMIT 5`,
      [place.roomId, place.start, place.end, place.excludeId ?? null, actor.id, actor.role === 'admin'],
    );
    throw conflict(
      'ROOM_UNAVAILABLE',
      'Oda bu saat aralığında dolu.',
      rows.map((r) => ({
        id: r.id,
        startsAt: r.starts_at,
        endsAt: r.ends_at,
        isOwn: r.is_own,
        title: r.title,
        ownerName: r.owner_name,
      })),
    );
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Oluşturma
// ---------------------------------------------------------------------------------------------------------------

export interface CreateInput {
  roomId: string;
  title: string;
  description?: string | null | undefined;
  attendeeCount?: number | null | undefined;
  isPrivate?: boolean | undefined;
  startsAt: Date;
  endsAt: Date;
}

export async function createReservation(pool: Pool, actor: AuthUser, input: CreateInput): Promise<ReservationDto> {
  const start = truncateToMinute(input.startsAt);
  const end = truncateToMinute(input.endsAt);

  return withTransaction(pool, async (tx) => {
    const now = await dbNow(tx);
    const room = await lockRoomShared(tx, actor.organizationId, input.roomId);
    validateRange(start, end, {
      now,
      maxBookingMinutes: await orgMaxMinutes(tx, actor.organizationId),
      checkStartNotPast: true,
    });
    if (!room.is_active) throw conflict('ROOM_INACTIVE', 'Bu oda şu an kullanıma açık değil (pasif).');
    assertCapacity(input.attendeeCount, room);
    await assertNoClosure(tx, room.id, start, end);

    const rows = await guardedWrite<{ id: string }>(
      tx,
      actor,
      { roomId: room.id, start, end },
      `INSERT INTO reservations (room_id, created_by, title, description, attendee_count, starts_at, ends_at, is_private)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [room.id, actor.id, input.title, input.description ?? null, input.attendeeCount ?? null, start, end, input.isPrivate ?? false],
    );
    const id = rows[0]!.id;

    await writeAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'reservation.create',
      entityType: 'reservation',
      entityId: id,
      details: { roomId: room.id, title: input.title, startsAt: start, endsAt: end },
    });
    return toDto(await fetchRow(tx, actor, id), actor);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Düzenleme
// ---------------------------------------------------------------------------------------------------------------

export interface UpdateInput {
  roomId?: string;
  title?: string;
  description?: string | null;
  attendeeCount?: number | null;
  isPrivate?: boolean;
  startsAt?: Date;
  endsAt?: Date;
}

interface CurrentRow {
  id: string;
  room_id: string;
  created_by: string;
  title: string;
  attendee_count: number | null;
  starts_at: Date;
  ends_at: Date;
  status: 'active' | 'cancelled';
}

/** Kaydı kilitleyerek okur ve yetkiyi doğrular (sahibi veya yönetici). */
async function loadForChange(tx: Queryable, actor: AuthUser, id: string): Promise<CurrentRow> {
  const { rows } = await tx.query<CurrentRow>(
    `SELECT res.id, res.room_id, res.created_by, res.title, res.attendee_count, res.starts_at, res.ends_at, res.status
       FROM reservations res
       JOIN rooms ro ON ro.id = res.room_id
       JOIN buildings b ON b.id = ro.building_id
      WHERE res.id = $1 AND b.organization_id = $2
        FOR UPDATE OF res`,
    [id, actor.organizationId],
  );
  const cur = rows[0];
  if (!cur) throw notFound('Rezervasyon bulunamadı.');
  if (cur.created_by !== actor.id && actor.role !== 'admin') {
    throw forbidden('NOT_OWNER', 'Bu rezervasyonu yalnızca sahibi veya yönetici değiştirebilir.');
  }
  if (cur.status === 'cancelled') throw conflict('RESERVATION_CANCELLED', 'Bu rezervasyon iptal edilmiş.');
  return cur;
}

function omitDescription(u: UpdateInput): Omit<UpdateInput, 'description'> {
  const { description: _description, ...rest } = u;
  return rest;
}

export async function updateReservation(
  pool: Pool,
  actor: AuthUser,
  id: string,
  patch: UpdateInput,
): Promise<ReservationDto> {
  const normalized: UpdateInput = {
    ...patch,
    ...(patch.startsAt ? { startsAt: truncateToMinute(patch.startsAt) } : {}),
    ...(patch.endsAt ? { endsAt: truncateToMinute(patch.endsAt) } : {}),
  };
  const { sets, values } = buildSet(
    { ...normalized },
    {
      roomId: 'room_id',
      title: 'title',
      description: 'description',
      attendeeCount: 'attendee_count',
      isPrivate: 'is_private',
      startsAt: 'starts_at',
      endsAt: 'ends_at',
    },
  );
  if (sets.length === 0) throw badRequest('EMPTY_UPDATE', 'Güncellenecek bir alan gönderilmedi.');

  return withTransaction(pool, async (tx) => {
    const now = await dbNow(tx);
    const cur = await loadForChange(tx, actor, id);
    if (cur.ends_at.getTime() <= now.getTime()) {
      throw conflict('RESERVATION_ENDED', 'Bitmiş bir rezervasyon değiştirilemez.');
    }
    const started = cur.starts_at.getTime() <= now.getTime();

    const startChanged = normalized.startsAt !== undefined && +normalized.startsAt !== +cur.starts_at;
    const endChanged = normalized.endsAt !== undefined && +normalized.endsAt !== +cur.ends_at;
    const roomChanged = normalized.roomId !== undefined && normalized.roomId !== cur.room_id;
    if (started && (startChanged || roomChanged)) {
      throw conflict(
        'RESERVATION_STARTED',
        'Başlamış toplantının başlangıç saati veya odası değiştirilemez; bitiş saatini, başlığı veya açıklamayı değiştirebilirsiniz.',
      );
    }

    const newStart = normalized.startsAt ?? cur.starts_at;
    const newEnd = normalized.endsAt ?? cur.ends_at;
    const newRoomId = normalized.roomId ?? cur.room_id;
    const placementChanged = startChanged || endChanged || roomChanged;
    const effectiveAttendees = normalized.attendeeCount !== undefined ? normalized.attendeeCount : cur.attendee_count;

    if (placementChanged || normalized.attendeeCount !== undefined) {
      const room = await lockRoomShared(tx, actor.organizationId, newRoomId);
      if (placementChanged) {
        validateRange(newStart, newEnd, {
          now,
          maxBookingMinutes: await orgMaxMinutes(tx, actor.organizationId),
          checkStartNotPast: startChanged,
          requireEndAfterNow: endChanged,
        });
        if (!room.is_active) throw conflict('ROOM_INACTIVE', 'Bu oda şu an kullanıma açık değil (pasif).');
        await assertNoClosure(tx, room.id, newStart, newEnd);
      }
      assertCapacity(effectiveAttendees, room);
    }

    await guardedWrite(
      tx,
      actor,
      { roomId: newRoomId, start: newStart, end: newEnd, excludeId: id },
      `UPDATE reservations SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length + 1}`,
      [...values, id],
    );

    await writeAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'reservation.update',
      entityType: 'reservation',
      entityId: id,
      details: {
        // Açıklama metni kayda yazılmaz (gizlilik, kayıt şişmesi); yalnızca değiştiği belirtilir.
        changes: { ...omitDescription(normalized), ...(normalized.description !== undefined ? { descriptionChanged: true } : {}) },
        before: { roomId: cur.room_id, startsAt: cur.starts_at, endsAt: cur.ends_at, title: cur.title },
        byAdmin: cur.created_by !== actor.id,
      },
    });
    return toDto(await fetchRow(tx, actor, id), actor);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// İptal ve erken bitirme
// ---------------------------------------------------------------------------------------------------------------

/** Henüz başlamamış rezervasyonu iptal eder (kayıt silinmez, durum "cancelled" olur). */
export async function cancelReservation(pool: Pool, actor: AuthUser, id: string): Promise<ReservationDto> {
  return withTransaction(pool, async (tx) => {
    const now = await dbNow(tx);
    const cur = await loadForChange(tx, actor, id);
    if (cur.ends_at.getTime() <= now.getTime()) {
      throw conflict('RESERVATION_ENDED', 'Bitmiş bir rezervasyon iptal edilemez.');
    }
    if (cur.starts_at.getTime() <= now.getTime()) {
      throw conflict('RESERVATION_STARTED', 'Başlamış toplantı iptal edilemez; "erken bitir" işlemini kullanın.');
    }
    await tx.query(
      `UPDATE reservations SET status = 'cancelled', cancelled_at = $2, cancelled_by = $3, updated_at = now() WHERE id = $1`,
      [id, now, actor.id],
    );
    await writeAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'reservation.cancel',
      entityType: 'reservation',
      entityId: id,
      details: {
        roomId: cur.room_id,
        title: cur.title,
        startsAt: cur.starts_at,
        endsAt: cur.ends_at,
        byAdmin: cur.created_by !== actor.id,
      },
    });
    return toDto(await fetchRow(tx, actor, id), actor);
  });
}

/** Devam eden toplantıyı şimdi bitirir; oda hemen boşalır, kullanım geçmişi doğru kalır. */
export async function endReservationNow(pool: Pool, actor: AuthUser, id: string): Promise<ReservationDto> {
  return withTransaction(pool, async (tx) => {
    const now = await dbNow(tx);
    const cur = await loadForChange(tx, actor, id);
    if (cur.ends_at.getTime() <= now.getTime()) {
      throw conflict('RESERVATION_ENDED', 'Bu rezervasyon zaten bitmiş.');
    }
    if (cur.starts_at.getTime() > now.getTime()) {
      throw conflict('RESERVATION_NOT_STARTED', 'Henüz başlamamış rezervasyon bitirilemez; iptal edin.');
    }
    // Bitiş dakikaya yuvarlanır (aşağı): rezervasyonlar dakika duyarlığında olduğundan, oda bırakıldığı dakikadan
    // itibaren hemen yeniden alınabilir. Toplantı bu dakika içinde başladıysa en az 1 dakika sürmüş sayılır.
    const endedAt = new Date(Math.max(truncateToMinute(now).getTime(), cur.starts_at.getTime() + 60_000));
    await tx.query(`UPDATE reservations SET ends_at = $2, updated_at = now() WHERE id = $1`, [id, endedAt]);
    await writeAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'reservation.end',
      entityType: 'reservation',
      entityId: id,
      details: { roomId: cur.room_id, title: cur.title, previousEndsAt: cur.ends_at, endedAt, byAdmin: cur.created_by !== actor.id },
    });
    return toDto(await fetchRow(tx, actor, id), actor);
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Listeleme
// ---------------------------------------------------------------------------------------------------------------

export interface ListFilter {
  roomId?: string | undefined;
  buildingId?: string | undefined;
  mine: boolean;
  status: 'active' | 'cancelled' | 'all';
  /** Aralık: from < bitiş ve başlangıç < to olan rezervasyonlar */
  from?: Date | undefined;
  to?: Date | undefined;
  when?: 'upcoming' | 'past' | undefined;
  limit: number;
}

export async function listReservations(db: Queryable, actor: AuthUser, f: ListFilter): Promise<ReservationDto[]> {
  const params: unknown[] = baseParams(actor);
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const where: string[] = [];

  if (f.roomId) where.push(`res.room_id = ${add(f.roomId)}::uuid`);
  if (f.buildingId) where.push(`ro.building_id = ${add(f.buildingId)}::uuid`);
  if (f.mine) where.push(`res.created_by = $2::uuid`);
  if (f.status === 'active') where.push(`res.status = 'active'`);
  else if (f.status === 'cancelled') where.push(`res.status = 'cancelled' AND ($3::boolean OR res.created_by = $2::uuid)`);
  else where.push(`(res.status = 'active' OR $3::boolean OR res.created_by = $2::uuid)`);
  if (f.from) where.push(`res.ends_at > ${add(f.from)}::timestamptz`);
  if (f.to) where.push(`res.starts_at < ${add(f.to)}::timestamptz`);
  if (f.when === 'upcoming') where.push('res.ends_at > now()');
  if (f.when === 'past') where.push('res.ends_at <= now()');

  const direction = f.when === 'past' ? 'DESC' : 'ASC';
  const sql = `${SELECT}${where.map((w) => ` AND ${w}`).join('')}
    ORDER BY res.starts_at ${direction}, res.ends_at ${direction}, res.id LIMIT ${add(f.limit)}`;
  const { rows } = await db.query<Row>(sql, params);
  return rows.map((r) => toDto(r, actor));
}

// ---------------------------------------------------------------------------------------------------------------
// Müsaitlik arama
// ---------------------------------------------------------------------------------------------------------------

export interface AvailabilityFilter {
  start: Date;
  end: Date;
  buildingId?: string | undefined;
  minCapacity?: number | undefined;
  features: string[];
}

export async function findAvailableRooms(db: Queryable, actor: AuthUser, f: AvailabilityFilter) {
  const { rows } = await db.query<{
    id: string;
    building_id: string;
    building_name: string;
    name: string;
    floor_label: string | null;
    capacity: number;
    description: string | null;
    features: string[];
    free_until: Date | null;
  }>(
    `SELECT r.id, r.building_id, b.name AS building_name, r.name, r.floor_label, r.capacity, r.description, r.features,
            -- Aranan aralıktan sonra odanın bir sonraki dolu/kapalı olacağı an (yoksa null = ileride engel yok)
            LEAST(
              (SELECT min(x.starts_at) FROM reservations x
                WHERE x.room_id = r.id AND x.status = 'active' AND x.starts_at >= $5::timestamptz),
              (SELECT min(c.starts_at) FROM room_closures c
                WHERE c.room_id = r.id AND (c.ends_at IS NULL OR c.ends_at > $5::timestamptz)
                  AND c.starts_at >= $5::timestamptz)
            ) AS free_until
       FROM rooms r
       JOIN buildings b ON b.id = r.building_id
      WHERE b.organization_id = $1
        AND r.is_active
        AND ($2::uuid IS NULL OR r.building_id = $2::uuid)
        AND ($3::int IS NULL OR r.capacity >= $3::int)
        AND NOT EXISTS (
              SELECT 1 FROM unnest($6::text[]) AS need
               WHERE NOT EXISTS (SELECT 1 FROM unnest(r.features) AS have WHERE have = need COLLATE tr_ci))
        AND NOT EXISTS (
              SELECT 1 FROM reservations x
               WHERE x.room_id = r.id AND x.status = 'active'
                 AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange($4::timestamptz, $5::timestamptz, '[)'))
        AND NOT EXISTS (
              SELECT 1 FROM room_closures c
               WHERE c.room_id = r.id
                 AND tstzrange(c.starts_at, COALESCE(c.ends_at, 'infinity'::timestamptz), '[)')
                     && tstzrange($4::timestamptz, $5::timestamptz, '[)'))
      ORDER BY b.name COLLATE tr_sort, coalesce(r.floor_label, '') COLLATE tr_sort, r.name COLLATE tr_sort`,
    [actor.organizationId, f.buildingId ?? null, f.minCapacity ?? null, f.start, f.end, f.features],
  );
  return rows.map((r) => ({
    id: r.id,
    buildingId: r.building_id,
    buildingName: r.building_name,
    name: r.name,
    floorLabel: r.floor_label,
    capacity: r.capacity,
    description: r.description,
    features: r.features,
    freeUntil: r.free_until,
  }));
}
