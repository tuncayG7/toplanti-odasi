import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../audit.js';
import { PG, pgCode, withTransaction, type Queryable } from '../../db.js';
import { badRequest, conflict, notFound } from '../../errors.js';
import { buildSet } from '../../sql.js';
import { idParams, optionalText, parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { ModuleDeps } from '../deps.js';

interface RoomRow {
  id: string;
  building_id: string;
  building_name: string;
  name: string;
  floor_label: string | null;
  capacity: number;
  description: string | null;
  features: string[];
  is_active: boolean;
  panel_show_title: boolean | null;
  panel_enabled: boolean;
  panel_token_created_at: Date | null;
  created_at: Date;
}

const toDto = (r: RoomRow) => ({
  id: r.id,
  buildingId: r.building_id,
  buildingName: r.building_name,
  name: r.name,
  floorLabel: r.floor_label,
  capacity: r.capacity,
  description: r.description,
  features: r.features,
  isActive: r.is_active,
  panelShowTitle: r.panel_show_title,
  panelEnabled: r.panel_enabled,
  panelTokenCreatedAt: r.panel_token_created_at,
  createdAt: r.created_at,
});

const SELECT = `
  SELECT r.id, r.building_id, b.name AS building_name, r.name, r.floor_label, r.capacity, r.description,
         r.features, r.is_active, r.panel_show_title, (r.panel_token_hash IS NOT NULL) AS panel_enabled,
         r.panel_token_created_at, r.created_at
    FROM rooms r
    JOIN buildings b ON b.id = r.building_id`;

/** Normal kullanıcılar yalnızca aktif odaları görür; yönetici hepsini. */
async function fetchRoom(db: Queryable, orgId: string, id: string, includeInactive: boolean): Promise<RoomRow> {
  const { rows } = await db.query<RoomRow>(
    `${SELECT} WHERE r.id = $1 AND b.organization_id = $2 AND ($3::boolean OR r.is_active)`,
    [id, orgId, includeInactive],
  );
  if (!rows[0]) throw notFound('Oda bulunamadı.');
  return rows[0];
}

const features = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((list) => {
    const seen = new Set<string>();
    return list.filter((f) => {
      const k = f.toLocaleLowerCase('tr');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  });

const createBody = z.object({
  buildingId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  floorLabel: optionalText(50),
  capacity: z.number().int().min(1).max(10000),
  description: optionalText(500),
  features: features.default([]),
  isActive: z.boolean().default(true),
  panelShowTitle: z.boolean().nullable().optional(),
});

const patchBody = z.object({
  buildingId: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  floorLabel: optionalText(50),
  capacity: z.number().int().min(1).max(10000).optional(),
  description: optionalText(500),
  features: features.optional(),
  isActive: z.boolean().optional(),
  panelShowTitle: z.boolean().nullable().optional(),
});

const listQuery = z.object({
  buildingId: z.string().uuid().optional(),
  includeInactive: z.enum(['true', 'false']).optional(),
});

const isoDate = z.string().datetime({ offset: true });
const closureBody = z.object({
  startsAt: isoDate,
  endsAt: isoDate.nullable().optional(), // yok/null = süresiz
  reason: optionalText(200),
});
const closureListQuery = z.object({ includePast: z.enum(['true', 'false']).optional() });
const closureWindowQuery = z.object({ from: isoDate, to: isoDate, buildingId: z.string().uuid().optional() });
const MAX_CLOSURE_WINDOW_MS = 62 * 24 * 3600_000;
const closureParams = z.object({ id: z.string().uuid(), closureId: z.string().uuid() });

const nameTaken = () => conflict('ROOM_NAME_TAKEN', 'Bu binada aynı adla bir oda zaten var.');

interface ClosureRow {
  id: string;
  room_id: string;
  starts_at: Date;
  ends_at: Date | null;
  reason: string | null;
  created_at: Date;
}
const closureDto = (c: ClosureRow) => ({
  id: c.id,
  roomId: c.room_id,
  startsAt: c.starts_at,
  endsAt: c.ends_at,
  reason: c.reason,
  createdAt: c.created_at,
});

export const roomsRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, guards }) => {
  async function assertBuilding(db: Queryable, orgId: string, buildingId: string) {
    const { rows } = await db.query('SELECT 1 FROM buildings WHERE id = $1 AND organization_id = $2', [
      buildingId,
      orgId,
    ]);
    if (!rows[0]) throw notFound('Bina bulunamadı.');
  }

  app.get('/rooms', { preHandler: guards.auth }, async (req) => {
    const user = currentUser(req);
    const q = parse(listQuery, req.query);
    const includeInactive = user.role === 'admin' && q.includeInactive === 'true';
    const { rows } = await pool.query<RoomRow>(
      `${SELECT}
        WHERE b.organization_id = $1
          AND ($2::boolean OR r.is_active)
          AND ($3::uuid IS NULL OR r.building_id = $3)
        ORDER BY b.name COLLATE tr_sort, coalesce(r.floor_label, '') COLLATE tr_sort, r.name COLLATE tr_sort`,
      [user.organizationId, includeInactive, q.buildingId ?? null],
    );
    return { rooms: rows.map(toDto) };
  });

  app.get('/rooms/:id', { preHandler: guards.auth }, async (req) => {
    const user = currentUser(req);
    const { id } = parse(idParams, req.params);
    return { room: toDto(await fetchRoom(pool, user.organizationId, id, user.role === 'admin')) };
  });

  app.post('/rooms', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const b = parse(createBody, req.body);
    const room = await withTransaction(pool, async (tx) => {
      await assertBuilding(tx, actor.organizationId, b.buildingId);
      let id: string;
      try {
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO rooms (building_id, name, floor_label, capacity, description, features, is_active, panel_show_title)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            b.buildingId,
            b.name,
            b.floorLabel ?? null,
            b.capacity,
            b.description ?? null,
            b.features,
            b.isActive,
            b.panelShowTitle ?? null,
          ],
        );
        id = rows[0]!.id;
      } catch (err) {
        if (pgCode(err) === PG.UNIQUE_VIOLATION) throw nameTaken();
        throw err;
      }
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room.create',
        entityType: 'room',
        entityId: id,
        details: { name: b.name, buildingId: b.buildingId },
      });
      return fetchRoom(tx, actor.organizationId, id, true);
    });
    return reply.status(201).send({ room: toDto(room) });
  });

  app.patch('/rooms/:id', { preHandler: guards.admin }, async (req) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    const patch = parse(patchBody, req.body);
    const { sets, values } = buildSet(
      { ...patch },
      {
        buildingId: 'building_id',
        name: 'name',
        floorLabel: 'floor_label',
        capacity: 'capacity',
        description: 'description',
        features: 'features',
        isActive: 'is_active',
        panelShowTitle: 'panel_show_title',
      },
    );
    if (sets.length === 0) throw badRequest('EMPTY_UPDATE', 'Güncellenecek bir alan gönderilmedi.');

    const room = await withTransaction(pool, async (tx) => {
      await fetchRoom(tx, actor.organizationId, id, true); // yok/başka kurum → 404
      if (patch.buildingId) await assertBuilding(tx, actor.organizationId, patch.buildingId);
      try {
        await tx.query(`UPDATE rooms SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length + 1}`, [
          ...values,
          id,
        ]);
      } catch (err) {
        if (pgCode(err) === PG.UNIQUE_VIOLATION) throw nameTaken();
        throw err;
      }
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room.update',
        entityType: 'room',
        entityId: id,
        details: { changes: patch },
      });
      return fetchRoom(tx, actor.organizationId, id, true);
    });
    return { room: toDto(room) };
  });

  app.delete('/rooms/:id', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    await withTransaction(pool, async (tx) => {
      await fetchRoom(tx, actor.organizationId, id, true);
      try {
        await tx.query('DELETE FROM rooms WHERE id = $1', [id]);
      } catch (err) {
        if (pgCode(err) === PG.FOREIGN_KEY_VIOLATION) {
          throw conflict('ROOM_HAS_RESERVATIONS', 'Odanın rezervasyon kaydı var. Silmek yerine odayı pasif yapın.');
        }
        throw err;
      }
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room.delete',
        entityType: 'room',
        entityId: id,
      });
    });
    return reply.status(204).send();
  });

  // ---- Takvim için: aralıktaki tüm kapatmalar (tek istekle)
  app.get('/closures', { preHandler: guards.auth }, async (req) => {
    const user = currentUser(req);
    const q = parse(closureWindowQuery, req.query);
    const from = new Date(q.from);
    const to = new Date(q.to);
    if (to <= from) throw badRequest('INVALID_RANGE', '"to", "from" değerinden sonra olmalıdır.');
    if (to.getTime() - from.getTime() > MAX_CLOSURE_WINDOW_MS) {
      throw badRequest('RANGE_TOO_LARGE', 'Sorgulanan tarih aralığı en fazla 62 gün olabilir.');
    }
    const { rows } = await pool.query<ClosureRow>(
      `SELECT c.id, c.room_id, c.starts_at, c.ends_at, c.reason, c.created_at
         FROM room_closures c
         JOIN rooms r ON r.id = c.room_id
         JOIN buildings b ON b.id = r.building_id
        WHERE b.organization_id = $1
          AND ($2::boolean OR r.is_active)
          AND ($3::uuid IS NULL OR r.building_id = $3::uuid)
          AND tstzrange(c.starts_at, COALESCE(c.ends_at, 'infinity'::timestamptz), '[)')
              && tstzrange($4::timestamptz, $5::timestamptz, '[)')
        ORDER BY c.starts_at`,
      [user.organizationId, user.role === 'admin', q.buildingId ?? null, from, to],
    );
    return { closures: rows.map(closureDto) };
  });

  // ---- Oda kapatma (bakım vb.)
  app.get('/rooms/:id/closures', { preHandler: guards.auth }, async (req) => {
    const user = currentUser(req);
    const { id } = parse(idParams, req.params);
    const q = parse(closureListQuery, req.query);
    await fetchRoom(pool, user.organizationId, id, user.role === 'admin');
    const { rows } = await pool.query<ClosureRow>(
      `SELECT id, room_id, starts_at, ends_at, reason, created_at
         FROM room_closures
        WHERE room_id = $1 AND ($2::boolean OR ends_at IS NULL OR ends_at > now())
        ORDER BY starts_at`,
      [id, q.includePast === 'true'],
    );
    return { closures: rows.map(closureDto) };
  });

  app.post('/rooms/:id/closures', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    const body = parse(closureBody, req.body);
    const startsAt = new Date(body.startsAt);
    const endsAt = body.endsAt ? new Date(body.endsAt) : null;
    if (endsAt && endsAt <= startsAt) {
      throw badRequest('INVALID_RANGE', 'Bitiş zamanı başlangıçtan sonra olmalıdır.');
    }

    const closure = await withTransaction(pool, async (tx) => {
      await fetchRoom(tx, actor.organizationId, id, true);
      // Oda satırı kilitlenir: rezervasyon oluşturma da aynı satırı (paylaşımlı) kilitleyerek yarışı önler.
      await tx.query('SELECT id FROM rooms WHERE id = $1 FOR UPDATE', [id]);

      const clash = await tx.query<{ id: string; title: string; starts_at: Date; ends_at: Date }>(
        `SELECT id, title, starts_at, ends_at FROM reservations
          WHERE room_id = $1 AND status = 'active'
            AND tstzrange(starts_at, ends_at, '[)') && tstzrange($2::timestamptz, COALESCE($3::timestamptz, 'infinity'::timestamptz), '[)')
          ORDER BY starts_at`,
        [id, startsAt, endsAt],
      );
      if (clash.rows.length > 0) {
        throw conflict(
          'ROOM_HAS_RESERVATIONS',
          `Bu aralıkta ${clash.rows.length} aktif rezervasyon var. Önce bu rezervasyonları iptal edin (devam eden varsa "erken bitir" ile sonlandırın).`,
          clash.rows.map((r) => ({ id: r.id, title: r.title, startsAt: r.starts_at, endsAt: r.ends_at })),
        );
      }

      const { rows } = await tx.query<ClosureRow>(
        `INSERT INTO room_closures (room_id, starts_at, ends_at, reason, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, room_id, starts_at, ends_at, reason, created_at`,
        [id, startsAt, endsAt, body.reason ?? null, actor.id],
      );
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room_closure.create',
        entityType: 'room',
        entityId: id,
        details: { closureId: rows[0]!.id, startsAt: body.startsAt, endsAt: body.endsAt ?? null },
      });
      return rows[0]!;
    });
    return reply.status(201).send({ closure: closureDto(closure) });
  });

  app.delete('/rooms/:id/closures/:closureId', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const { id, closureId } = parse(closureParams, req.params);
    await withTransaction(pool, async (tx) => {
      await fetchRoom(tx, actor.organizationId, id, true);
      const { rowCount } = await tx.query('DELETE FROM room_closures WHERE id = $1 AND room_id = $2', [closureId, id]);
      if (!rowCount) throw notFound('Kapatma kaydı bulunamadı.');
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room_closure.delete',
        entityType: 'room',
        entityId: id,
        details: { closureId },
      });
    });
    return reply.status(204).send();
  });
};
