import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../audit.js';
import { withTransaction } from '../../db.js';
import { idParams, parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import { generateTemporaryPassword } from '../auth/password.js';
import type { ModuleDeps } from '../deps.js';
import { fullNameSchema, passwordSchema, roleSchema, usernameSchema } from './schemas.js';
import { createUser, getUser, listUsers, resetUserPassword, updateUser } from './service.js';

const createBody = z.object({
  username: usernameSchema,
  fullName: fullNameSchema,
  role: roleSchema.default('user'),
  // Gönderilmezse geçici parola üretilir ve yanıtta bir kez gösterilir.
  password: passwordSchema.optional(),
  mustChangePassword: z.boolean().default(true),
});

const updateBody = z.object({
  username: usernameSchema.optional(),
  fullName: fullNameSchema.optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
  cancelFutureReservations: z.boolean().optional(),
});

const resetBody = z.object({ password: passwordSchema.optional() });

/** Kullanıcı yönetimi: yalnızca yönetici. */
export const usersRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, guards }) => {
  app.get('/users', { preHandler: guards.admin }, async (req) => {
    return { users: await listUsers(pool, currentUser(req).organizationId) };
  });

  app.get('/users/:id', { preHandler: guards.admin }, async (req) => {
    const { id } = parse(idParams, req.params);
    return { user: await getUser(pool, currentUser(req).organizationId, id) };
  });

  app.post('/users', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const body = parse(createBody, req.body);
    const generated = body.password === undefined;
    const password = body.password ?? generateTemporaryPassword();

    const user = await withTransaction(pool, async (tx) => {
      const created = await createUser(tx, {
        organizationId: actor.organizationId,
        username: body.username,
        fullName: body.fullName,
        password,
        role: body.role,
        mustChangePassword: body.mustChangePassword,
      });
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'user.create',
        entityType: 'user',
        entityId: created.id,
        details: { username: created.username, role: created.role },
      });
      return created;
    });
    return reply.status(201).send({ user, ...(generated ? { temporaryPassword: password } : {}) });
  });

  app.patch('/users/:id', { preHandler: guards.admin }, async (req) => {
    const { id } = parse(idParams, req.params);
    const patch = parse(updateBody, req.body);
    return await updateUser(pool, currentUser(req), id, patch);
  });

  app.post('/users/:id/reset-password', { preHandler: guards.admin }, async (req) => {
    const { id } = parse(idParams, req.params);
    const body = parse(resetBody, req.body);
    const password = body.password ?? generateTemporaryPassword();
    await resetUserPassword(pool, currentUser(req), id, password);
    return body.password === undefined ? { temporaryPassword: password } : {};
  });
};
