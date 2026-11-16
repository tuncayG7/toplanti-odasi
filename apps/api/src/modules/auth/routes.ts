import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../audit.js';
import { withTransaction } from '../../db.js';
import { HttpError, badRequest } from '../../errors.js';
import { parse } from '../../validation.js';
import type { ModuleDeps } from '../deps.js';
import { passwordSchema } from '../users/schemas.js';
import { SESSION_COOKIE, currentUser } from './guards.js';
import { dummyVerify, hashPassword, verifyPassword } from './password.js';
import { createSession, deleteSessionByToken, deleteUserSessions, type AuthUser } from './sessions.js';

const loginBody = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});

const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordSchema,
});

const publicUser = (u: AuthUser) => ({
  id: u.id,
  username: u.username,
  fullName: u.fullName,
  role: u.role,
  mustChangePassword: u.mustChangePassword,
});

export const authRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, config, guards, limiter }) => {
  const cookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.COOKIE_SECURE,
  };

  app.post('/auth/login', async (req, reply) => {
    const { username, password } = parse(loginBody, req.body);
    const ip = req.ip;

    const gate = limiter.check(ip, username);
    if (!gate.allowed) {
      reply.header('Retry-After', String(gate.retryAfterSec));
      throw new HttpError(
        429,
        'TOO_MANY_ATTEMPTS',
        `Çok fazla başarısız deneme. Yaklaşık ${Math.ceil(gate.retryAfterSec / 60)} dakika sonra tekrar deneyin.`,
      );
    }

    // Tek kurumlu kurulum: giriş, en eski (varsayılan) kuruma ait kullanıcılar arasında aranır.
    const { rows } = await pool.query<{
      id: string;
      organization_id: string;
      username: string;
      full_name: string;
      role: 'admin' | 'user';
      must_change_password: boolean;
      password_hash: string;
      is_active: boolean;
    }>(
      `SELECT id, organization_id, username, full_name, role, must_change_password, password_hash, is_active
         FROM users
        WHERE organization_id = (SELECT id FROM organizations ORDER BY created_at, id LIMIT 1)
          AND lower(username) = lower($1)`,
      [username],
    );
    const row = rows[0];

    let passwordOk = false;
    if (row) passwordOk = await verifyPassword(password, row.password_hash);
    else await dummyVerify(password); // süre eşitleme

    if (!row || !passwordOk || !row.is_active) {
      limiter.recordFailure(ip, username);
      // Kullanıcı yoksa da deneme, varsayılan kurumun kaydında görünsün (kaba kuvvet denemelerini fark etmek için).
      const auditOrgId =
        row?.organization_id ??
        (await pool.query<{ id: string }>('SELECT id FROM organizations ORDER BY created_at, id LIMIT 1')).rows[0]?.id ??
        null;
      await writeAudit(pool, {
        organizationId: auditOrgId,
        actorId: null,
        action: 'auth.login_failed',
        entityType: 'user',
        entityId: row?.id ?? null,
        details: { username: username.slice(0, 100), ip, reason: row && passwordOk ? 'inactive' : 'invalid' },
      });
      // Kullanıcı yokluğu, yanlış parola ve pasif hesap aynı mesajı verir.
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Kullanıcı adı veya parola hatalı.');
    }

    limiter.recordSuccess(ip, username);
    const session = await createSession(pool, row.id, config.SESSION_TTL_HOURS);
    await writeAudit(pool, {
      organizationId: row.organization_id,
      actorId: row.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: row.id,
      details: { ip },
    });

    reply.setCookie(SESSION_COOKIE, session.token, { ...cookieOptions, expires: session.expiresAt });
    return {
      user: {
        id: row.id,
        username: row.username,
        fullName: row.full_name,
        role: row.role,
        mustChangePassword: row.must_change_password,
      },
    };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSessionByToken(pool, token);
    reply.clearCookie(SESSION_COOKIE, cookieOptions);
    return reply.status(204).send();
  });

  app.get('/auth/me', { preHandler: guards.auth }, async (req) => ({ user: publicUser(currentUser(req)) }));

  app.post('/auth/change-password', { preHandler: guards.auth }, async (req, reply) => {
    const user = currentUser(req);
    const body = parse(changePasswordBody, req.body);

    const { rows } = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
      user.id,
    ]);
    if (!rows[0] || !(await verifyPassword(body.currentPassword, rows[0].password_hash))) {
      throw badRequest('INVALID_CURRENT_PASSWORD', 'Mevcut parola hatalı.');
    }
    if (body.currentPassword === body.newPassword) {
      throw badRequest('PASSWORD_UNCHANGED', 'Yeni parola mevcut parolayla aynı olamaz.');
    }

    const hash = await hashPassword(body.newPassword);
    await withTransaction(pool, async (tx) => {
      await tx.query('UPDATE users SET password_hash = $1, must_change_password = false, updated_at = now() WHERE id = $2', [
        hash,
        user.id,
      ]);
      // Diğer tüm oturumlar kapanır; bu oturum açık kalır.
      await deleteUserSessions(tx, user.id, user.sessionId);
      await writeAudit(tx, {
        organizationId: user.organizationId,
        actorId: user.id,
        action: 'user.password_change',
        entityType: 'user',
        entityId: user.id,
      });
    });
    return reply.status(204).send();
  });
};

