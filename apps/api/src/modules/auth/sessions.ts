import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../../db.js';

export interface AuthUser {
  id: string;
  organizationId: string;
  username: string;
  fullName: string;
  role: 'admin' | 'user';
  mustChangePassword: boolean;
  sessionId: string;
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(
  db: Queryable,
  userId: string,
  ttlHours: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const { rows } = await db.query<{ expires_at: Date }>(
    `INSERT INTO sessions (id, user_id, expires_at)
     VALUES ($1, $2, now() + make_interval(hours => $3::int))
     RETURNING expires_at`,
    [hashToken(token), userId, ttlHours],
  );
  // Süresi dolmuş oturumları fırsat buldukça temizle.
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  return { token, expiresAt: rows[0]!.expires_at };
}

export async function findSessionUser(db: Queryable, token: string): Promise<AuthUser | null> {
  const { rows } = await db.query<{
    id: string;
    organization_id: string;
    username: string;
    full_name: string;
    role: 'admin' | 'user';
    must_change_password: boolean;
    session_id: string;
  }>(
    `SELECT u.id, u.organization_id, u.username, u.full_name, u.role, u.must_change_password, s.id AS session_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.expires_at > now() AND u.is_active`,
    [hashToken(token)],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    organizationId: r.organization_id,
    username: r.username,
    fullName: r.full_name,
    role: r.role,
    mustChangePassword: r.must_change_password,
    sessionId: r.session_id,
  };
}

export async function deleteSessionByToken(db: Queryable, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE id = $1', [hashToken(token)]);
}

/** Kullanıcının tüm oturumlarını kapatır; isteğe bağlı olarak birini korur. */
export async function deleteUserSessions(db: Queryable, userId: string, exceptSessionId?: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR id <> $2)', [
    userId,
    exceptSessionId ?? null,
  ]);
}
