import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../audit.js';
import { PG, pgCode, withTransaction, type Queryable } from '../../db.js';
import { badRequest, conflict, notFound } from '../../errors.js';
import { buildSet } from '../../sql.js';
import { idParams, optionalText, parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { ModuleDeps } from '../deps.js';

interface BuildingRow {
  id: string;
  name: string;
  description: string | null;
  room_count: number;
  created_at: Date;
}

const toDto = (r: BuildingRow) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  roomCount: r.room_count,
  createdAt: r.created_at,
});

const SELECT = `
  SELECT b.id, b.name, b.description, b.created_at,
         count(r.id) FILTER (WHERE r.is_active)::int AS room_count
    FROM buildings b
    LEFT JOIN rooms r ON r.building_id = b.id`;

async function fetchBuilding(db: Queryable, orgId: string, id: string): Promise<BuildingRow> {
  const { rows } = await db.query<BuildingRow>(`${SELECT} WHERE b.id = $1 AND b.organization_id = $2 GROUP BY b.id`, [
    id,
    orgId,
  ]);
  if (!rows[0]) throw notFound('Bina bulunamadı.');
  return rows[0];
}

const createBody = z.object({
  name: z.string().trim().min(1).max(100),
  description: optionalText(500),
});
const patchBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: optionalText(500),
});

const nameTaken = () => conflict('BUILDING_NAME_TAKEN', 'Bu adla bir bina zaten var.');

export const buildingsRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, guards }) => {
  app.get('/buildings', { preHandler: guards.auth }, async (req) => {
    const { rows } = await pool.query<BuildingRow>(
      `${SELECT} WHERE b.organization_id = $1 GROUP BY b.id ORDER BY b.name COLLATE tr_sort`,
      [currentUser(req).organizationId],
    );
    return { buildings: rows.map(toDto) };
  });

  app.get('/buildings/:id', { preHandler: guards.auth }, async (req) => {
    const { id } = parse(idParams, req.params);
    return { building: toDto(await fetchBuilding(pool, currentUser(req).organizationId, id)) };
  });

  app.post('/buildings', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const body = parse(createBody, req.body);
    const building = await withTransaction(pool, async (tx) => {
      let newId: string;
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO buildings (organization_id, name, description) VALUES ($1, $2, $3) RETURNING id`,
          [actor.organizationId, body.name, body.description ?? null],
        );
        newId = rows[0]!.id;
      } catch (err) {
        if (pgCode(err) === PG.UNIQUE_VIOLATION) throw nameTaken();
        throw err;
      }
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'building.create',
        entityType: 'building',
        entityId: newId,
        details: { name: body.name },
      });
      return fetchBuilding(tx, actor.organizationId, newId);
    });
    return reply.status(201).send({ building: toDto(building) });
  });

  app.patch('/buildings/:id', { preHandler: guards.admin }, async (req) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    const patch = parse(patchBody, req.body);
    const { sets, values } = buildSet({ ...patch }, { name: 'name', description: 'description' });
    if (sets.length === 0) throw badRequest('EMPTY_UPDATE', 'Güncellenecek bir alan gönderilmedi.');

    const building = await withTransaction(pool, async (tx) => {
      try {
        const { rowCount } = await tx.query(
          `UPDATE buildings SET ${sets.join(', ')}, updated_at = now()
            WHERE id = $${values.length + 1} AND organization_id = $${values.length + 2}`,
          [...values, id, actor.organizationId],
        );
        if (!rowCount) throw notFound('Bina bulunamadı.');
      } catch (err) {
        if (pgCode(err) === PG.UNIQUE_VIOLATION) throw nameTaken();
        throw err;
      }
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'building.update',
        entityType: 'building',
        entityId: id,
        details: { changes: patch },
      });
      return fetchBuilding(tx, actor.organizationId, id);
    });
    return { building: toDto(building) };
  });

  app.delete('/buildings/:id', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    await withTransaction(pool, async (tx) => {
      try {
        const { rowCount } = await tx.query('DELETE FROM buildings WHERE id = $1 AND organization_id = $2', [
          id,
          actor.organizationId,
        ]);
        if (!rowCount) throw notFound('Bina bulunamadı.');
      } catch (err) {
        if (pgCode(err) === PG.FOREIGN_KEY_VIOLATION) {
          throw conflict('BUILDING_HAS_ROOMS', 'Binada odalar var. Önce odaları taşıyın veya silin.');
        }
        throw err;
      }
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'building.delete',
        entityType: 'building',
        entityId: id,
      });
    });
    return reply.status(204).send();
  });
};
