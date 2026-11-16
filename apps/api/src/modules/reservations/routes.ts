import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../../errors.js';
import { idParams, optionalText, parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { ModuleDeps } from '../deps.js';
import { truncateToMinute, validateRange } from './rules.js';
import {
  cancelReservation,
  createReservation,
  endReservationNow,
  findAvailableRooms,
  getReservation,
  listReservations,
  updateReservation,
} from './service.js';

const isoDate = z.string().datetime({ offset: true });
const uuid = z.string().uuid();
const titleSchema = z.string().trim().min(1).max(200);
const attendeeSchema = z.number().int().min(1).max(10000);

const createBody = z.object({
  roomId: uuid,
  title: titleSchema,
  description: optionalText(2000),
  attendeeCount: attendeeSchema.nullable().optional(),
  isPrivate: z.boolean().optional(),
  startsAt: isoDate,
  endsAt: isoDate,
});

const patchBody = z.object({
  roomId: uuid.optional(),
  title: titleSchema.optional(),
  description: optionalText(2000),
  attendeeCount: attendeeSchema.nullable().optional(),
  isPrivate: z.boolean().optional(),
  startsAt: isoDate.optional(),
  endsAt: isoDate.optional(),
});

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const listQuery = z.object({
  roomId: uuid.optional(),
  buildingId: uuid.optional(),
  mine: bool.optional(),
  status: z.enum(['active', 'cancelled', 'all']).default('active'),
  from: isoDate.optional(),
  to: isoDate.optional(),
  when: z.enum(['upcoming', 'past']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

/** Takvim penceresi en fazla bu kadar geniş olabilir (haftalık/aylık görünümler için yeterli). */
const MAX_WINDOW_MS = 62 * 24 * 3600_000;

const availabilityQuery = z.object({
  startsAt: isoDate.optional(),
  endsAt: isoDate.optional(),
  durationMinutes: z.coerce.number().int().min(5).max(7 * 24 * 60).default(30),
  buildingId: uuid.optional(),
  minCapacity: z.coerce.number().int().min(1).max(10000).optional(),
  features: z.string().max(500).optional(), // virgülle ayrılmış
});

export const reservationsRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, guards }) => {
  app.post('/reservations', { preHandler: guards.auth }, async (req, reply) => {
    const b = parse(createBody, req.body);
    const reservation = await createReservation(pool, currentUser(req), {
      roomId: b.roomId,
      title: b.title,
      description: b.description,
      attendeeCount: b.attendeeCount,
      isPrivate: b.isPrivate,
      startsAt: new Date(b.startsAt),
      endsAt: new Date(b.endsAt),
    });
    return reply.status(201).send({ reservation });
  });

  app.get('/reservations', { preHandler: guards.auth }, async (req) => {
    const q = parse(listQuery, req.query);
    const hasRange = q.from !== undefined || q.to !== undefined;
    if (hasRange && (q.from === undefined || q.to === undefined)) {
      throw badRequest('RANGE_REQUIRED', '"from" ve "to" birlikte gönderilmelidir.');
    }
    if (hasRange === (q.when !== undefined)) {
      throw badRequest(
        'RANGE_REQUIRED',
        'Ya "from" + "to" aralığı ya da "when" (upcoming | past) gönderilmelidir; ikisi birlikte olamaz.',
      );
    }
    const from = q.from ? new Date(q.from) : undefined;
    const to = q.to ? new Date(q.to) : undefined;
    if (from && to) {
      if (to <= from) throw badRequest('INVALID_RANGE', '"to", "from" değerinden sonra olmalıdır.');
      if (to.getTime() - from.getTime() > MAX_WINDOW_MS) {
        throw badRequest('RANGE_TOO_LARGE', 'Sorgulanan tarih aralığı en fazla 62 gün olabilir.');
      }
    }
    const reservations = await listReservations(pool, currentUser(req), {
      roomId: q.roomId,
      buildingId: q.buildingId,
      mine: q.mine ?? false,
      status: q.status,
      from,
      to,
      when: q.when,
      limit: q.limit,
    });
    return { reservations };
  });

  app.get('/reservations/:id', { preHandler: guards.auth }, async (req) => {
    const { id } = parse(idParams, req.params);
    return { reservation: await getReservation(pool, currentUser(req), id) };
  });

  app.patch('/reservations/:id', { preHandler: guards.auth }, async (req) => {
    const { id } = parse(idParams, req.params);
    const b = parse(patchBody, req.body);
    const reservation = await updateReservation(pool, currentUser(req), id, {
      ...(b.roomId !== undefined ? { roomId: b.roomId } : {}),
      ...(b.title !== undefined ? { title: b.title } : {}),
      ...(b.description !== undefined ? { description: b.description } : {}),
      ...(b.attendeeCount !== undefined ? { attendeeCount: b.attendeeCount } : {}),
      ...(b.isPrivate !== undefined ? { isPrivate: b.isPrivate } : {}),
      ...(b.startsAt !== undefined ? { startsAt: new Date(b.startsAt) } : {}),
      ...(b.endsAt !== undefined ? { endsAt: new Date(b.endsAt) } : {}),
    });
    return { reservation };
  });

  app.post('/reservations/:id/cancel', { preHandler: guards.auth }, async (req) => {
    const { id } = parse(idParams, req.params);
    return { reservation: await cancelReservation(pool, currentUser(req), id) };
  });

  app.post('/reservations/:id/end', { preHandler: guards.auth }, async (req) => {
    const { id } = parse(idParams, req.params);
    return { reservation: await endReservationNow(pool, currentUser(req), id) };
  });

  /**
   * Müsait oda arama. Parametresiz çağrı "şu an 30 dakika için boş odalar" demektir.
   * Sonuçtaki freeUntil, odanın aranan aralıktan sonra bir sonraki dolu/kapalı olacağı andır (null = engel yok).
   */
  app.get('/availability', { preHandler: guards.auth }, async (req) => {
    const user = currentUser(req);
    const q = parse(availabilityQuery, req.query);
    const now = new Date();
    const start = truncateToMinute(q.startsAt ? new Date(q.startsAt) : now);
    const end = q.endsAt
      ? truncateToMinute(new Date(q.endsAt))
      : new Date(start.getTime() + q.durationMinutes * 60_000);

    const { rows } = await pool.query<{ max_booking_minutes: number | null }>(
      'SELECT max_booking_minutes FROM organizations WHERE id = $1',
      [user.organizationId],
    );
    validateRange(start, end, {
      now,
      maxBookingMinutes: rows[0]?.max_booking_minutes ?? null,
      checkStartNotPast: true,
    });

    const features = [
      ...new Set(
        (q.features ?? '')
          .split(',')
          .map((f) => f.trim())
          .filter(Boolean),
      ),
    ].slice(0, 10);

    const rooms = await findAvailableRooms(pool, user, {
      start,
      end,
      buildingId: q.buildingId,
      minCapacity: q.minCapacity,
      features,
    });
    return { startsAt: start, endsAt: end, rooms };
  });
};
