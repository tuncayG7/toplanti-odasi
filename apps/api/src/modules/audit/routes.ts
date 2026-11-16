import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { ModuleDeps } from '../deps.js';

const query = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().min(1).optional(),
});

export const auditRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, guards }) => {
  app.get('/audit', { preHandler: guards.admin }, async (req) => {
    const q = parse(query, req.query);
    const { rows } = await pool.query<{
      id: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      details: Record<string, unknown>;
      created_at: Date;
      actor_id: string | null;
      actor_name: string | null;
      actor_username: string | null;
    }>(
      `SELECT a.id::text, a.action, a.entity_type, a.entity_id, a.details, a.created_at,
              a.actor_id, u.full_name AS actor_name, u.username AS actor_username
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.actor_id
        WHERE a.organization_id = $1 AND ($2::bigint IS NULL OR a.id < $2)
        ORDER BY a.id DESC
        LIMIT $3`,
      [currentUser(req).organizationId, q.before ?? null, q.limit],
    );
    return {
      entries: rows.map((r) => ({
        id: r.id,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        details: r.details,
        createdAt: r.created_at,
        actor: r.actor_id ? { id: r.actor_id, fullName: r.actor_name, username: r.actor_username } : null,
      })),
      // Sonraki sayfa için: bu değeri `before` olarak gönderin.
      nextBefore: rows.length === q.limit ? rows[rows.length - 1]!.id : null,
    };
  });
};
