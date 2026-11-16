import type { FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { Pool } from '../../db.js';
import { forbidden, unauthorized } from '../../errors.js';
import { findSessionUser, type AuthUser } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export const SESSION_COOKIE = 'sid';

// Parolasını değiştirmesi gereken kullanıcı yalnızca bu yollara erişebilir.
const ALLOWED_WHILE_PASSWORD_CHANGE_REQUIRED = new Set([
  '/api/auth/me',
  '/api/auth/logout',
  '/api/auth/change-password',
]);

/** Yetki kontrolü her API isteğinde backend'de yapılır; arayüz kontrolü güvence sayılmaz. */
export function createGuards(pool: Pool) {
  const requireAuth: preHandlerAsyncHookHandler = async (req) => {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) throw unauthorized();
    const user = await findSessionUser(pool, token);
    if (!user) throw unauthorized('Oturumunuz sona erdi. Lütfen tekrar giriş yapın.');
    if (user.mustChangePassword && !ALLOWED_WHILE_PASSWORD_CHANGE_REQUIRED.has(req.routeOptions.url ?? '')) {
      throw forbidden('PASSWORD_CHANGE_REQUIRED', 'Devam etmeden önce parolanızı değiştirmelisiniz.');
    }
    req.user = user;
  };

  const requireAdmin: preHandlerAsyncHookHandler = async (req) => {
    if (req.user?.role !== 'admin') throw forbidden();
  };

  return { auth: [requireAuth], admin: [requireAuth, requireAdmin] };
}

export type Guards = ReturnType<typeof createGuards>;

export function currentUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
