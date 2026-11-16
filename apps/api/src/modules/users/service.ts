import { writeAudit } from '../../audit.js';
import { PG, pgCode, withTransaction, type Pool, type Queryable } from '../../db.js';
import { badRequest, conflict, notFound } from '../../errors.js';
import { buildSet } from '../../sql.js';
import { hashPassword } from '../auth/password.js';
import { deleteUserSessions, type AuthUser } from '../auth/sessions.js';

interface UserRow {
  id: string;
  username: string;
  full_name: string;
  role: 'admin' | 'user';
  is_active: boolean;
  must_change_password: boolean;
  created_at: Date;
  upcoming_reservations: number;
}

// upcoming_reservations: bitmemiş aktif rezervasyonlar (devam eden + gelecek). Pasifleştirme uyarısı için.
const COLS = `id, username, full_name, role, is_active, must_change_password, created_at,
  (SELECT count(*)::int FROM reservations r
    WHERE r.created_by = users.id AND r.status = 'active' AND r.ends_at > now()) AS upcoming_reservations`;

export interface UserDto {
  id: string;
  username: string;
  fullName: string;
  role: 'admin' | 'user';
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: Date;
  upcomingReservations: number;
}

export const toUserDto = (r: UserRow): UserDto => ({
  id: r.id,
  username: r.username,
  fullName: r.full_name,
  role: r.role,
  isActive: r.is_active,
  mustChangePassword: r.must_change_password,
  createdAt: r.created_at,
  upcomingReservations: r.upcoming_reservations,
});

export interface CreateUserInput {
  organizationId: string;
  username: string;
  fullName: string;
  password: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
}

export async function createUser(db: Queryable, input: CreateUserInput): Promise<UserDto> {
  const hash = await hashPassword(input.password);
  try {
    const { rows } = await db.query<UserRow>(
      `INSERT INTO users (organization_id, username, full_name, password_hash, role, must_change_password)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLS}`,
      [input.organizationId, input.username, input.fullName, hash, input.role, input.mustChangePassword],
    );
    return toUserDto(rows[0]!);
  } catch (err) {
    if (pgCode(err) === PG.UNIQUE_VIOLATION) throw conflict('USERNAME_TAKEN', 'Bu kullanıcı adı zaten kullanılıyor.');
    throw err;
  }
}

export async function listUsers(db: Queryable, organizationId: string): Promise<UserDto[]> {
  const { rows } = await db.query<UserRow>(
    `SELECT ${COLS} FROM users WHERE organization_id = $1 ORDER BY full_name COLLATE tr_sort, username COLLATE tr_sort`,
    [organizationId],
  );
  return rows.map(toUserDto);
}

export async function getUser(db: Queryable, organizationId: string, id: string): Promise<UserDto> {
  const { rows } = await db.query<UserRow>(`SELECT ${COLS} FROM users WHERE id = $1 AND organization_id = $2`, [
    id,
    organizationId,
  ]);
  if (!rows[0]) throw notFound('Kullanıcı bulunamadı.');
  return toUserDto(rows[0]);
}

export interface UserPatch {
  username?: string;
  fullName?: string;
  role?: 'admin' | 'user';
  isActive?: boolean;
  /** Yalnızca isActive=false ile anlamlıdır: kullanıcının gelecek rezervasyonlarını iptal eder, devam edeni bitirir. */
  cancelFutureReservations?: boolean;
}

export interface UpdateUserResult {
  user: UserDto;
  released: { cancelled: number; ended: number };
}

/**
 * Kullanıcıyı günceller. Sistemde her zaman en az bir etkin yönetici kalır ve yönetici kendi hesabını
 * pasifleştirip yetkisini düşüremez. Eş zamanlı isteklerde kilitlenmeyi (deadlock) önlemek için yönetici
 * satırları her zaman aynı sırayla (id) kilitlenir.
 */
export async function updateUser(pool: Pool, actor: AuthUser, id: string, patch: UserPatch): Promise<UpdateUserResult> {
  const { sets, values } = buildSet(
    { ...patch },
    { username: 'username', fullName: 'full_name', role: 'role', isActive: 'is_active' },
  );
  if (sets.length === 0) throw badRequest('EMPTY_UPDATE', 'Güncellenecek bir alan gönderilmedi.');

  return withTransaction(pool, async (tx) => {
    const org = actor.organizationId;
    await tx.query(`SELECT id FROM users WHERE organization_id = $1 AND role = 'admin' ORDER BY id FOR UPDATE`, [org]);
    const cur = (
      await tx.query<UserRow>(`SELECT ${COLS} FROM users WHERE id = $1 AND organization_id = $2 FOR UPDATE`, [id, org])
    ).rows[0];
    if (!cur) throw notFound('Kullanıcı bulunamadı.');

    const losesAdmin =
      cur.role === 'admin' && cur.is_active && ((patch.role !== undefined && patch.role !== 'admin') || patch.isActive === false);
    if (losesAdmin) {
      if (cur.id === actor.id) {
        throw conflict('SELF_LOCKOUT', 'Kendi hesabınızı pasifleştiremez veya yönetici yetkinizi kaldıramazsınız.');
      }
      const { rows } = await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM users WHERE organization_id = $1 AND role = 'admin' AND is_active AND id <> $2`,
        [org, cur.id],
      );
      if (rows[0]!.n === 0) throw conflict('LAST_ADMIN', 'Sistemde en az bir etkin yönetici kalmalıdır.');
    }

    try {
      await tx.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length + 1}`, [
        ...values,
        id,
      ]);
    } catch (err) {
      if (pgCode(err) === PG.UNIQUE_VIOLATION) throw conflict('USERNAME_TAKEN', 'Bu kullanıcı adı zaten kullanılıyor.');
      throw err;
    }

    const released = { cancelled: 0, ended: 0 };
    if (patch.isActive === false) {
      await deleteUserSessions(tx, id);
      if (patch.cancelFutureReservations) {
        // Başlamamış rezervasyonlar iptal edilir; devam edenler bu dakikada bitirilir (oda hemen boşalır).
        released.cancelled =
          (
            await tx.query(
              `UPDATE reservations SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, updated_at = now()
                WHERE created_by = $1 AND status = 'active' AND starts_at > now()`,
              [id, actor.id],
            )
          ).rowCount ?? 0;
        released.ended =
          (
            await tx.query(
              `UPDATE reservations
                  SET ends_at = GREATEST(date_trunc('minute', now()), starts_at + interval '1 minute'), updated_at = now()
                WHERE created_by = $1 AND status = 'active' AND starts_at <= now() AND ends_at > now()`,
              [id],
            )
          ).rowCount ?? 0;
      }
    }

    await writeAudit(tx, {
      organizationId: org,
      actorId: actor.id,
      action: 'user.update',
      entityType: 'user',
      entityId: id,
      details: { changes: patch, ...(patch.cancelFutureReservations ? { released } : {}) },
    });
    const fresh = (await tx.query<UserRow>(`SELECT ${COLS} FROM users WHERE id = $1`, [id])).rows[0]!;
    return { user: toUserDto(fresh), released };
  });
}

/** Yönetici tarafından parola sıfırlama: kullanıcı bir sonraki girişte parolasını değiştirmek zorundadır. */
export async function resetUserPassword(pool: Pool, actor: AuthUser, id: string, password: string): Promise<void> {
  const hash = await hashPassword(password);
  await withTransaction(pool, async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE users SET password_hash = $1, must_change_password = true, updated_at = now()
        WHERE id = $2 AND organization_id = $3`,
      [hash, id, actor.organizationId],
    );
    if (!rowCount) throw notFound('Kullanıcı bulunamadı.');
    await deleteUserSessions(tx, id);
    await writeAudit(tx, {
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'user.password_reset',
      entityType: 'user',
      entityId: id,
    });
  });
}
