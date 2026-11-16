import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../audit.js';
import { withTransaction } from '../../db.js';
import { badRequest, notFound } from '../../errors.js';
import { buildSet } from '../../sql.js';
import { parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { ModuleDeps } from '../deps.js';

interface OrgRow {
  id: string;
  name: string;
  timezone: string;
  max_booking_minutes: number | null;
  panel_show_titles: boolean;
  show_titles_to_all: boolean;
  show_owners_to_all: boolean;
}

const toDto = (r: OrgRow) => ({
  id: r.id,
  name: r.name,
  timezone: r.timezone,
  maxBookingMinutes: r.max_booking_minutes,
  panelShowTitles: r.panel_show_titles,
  showTitlesToEveryone: r.show_titles_to_all,
  showOwnersToEveryone: r.show_owners_to_all,
});

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const patchBody = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  timezone: z
    .string()
    .trim()
    .refine(isValidTimeZone, 'Geçerli bir IANA saat dilimi olmalı (ör. Europe/Istanbul).')
    .optional(),
  // null = sınırsız
  maxBookingMinutes: z.number().int().min(1).max(60 * 24 * 7).nullable().optional(),
  panelShowTitles: z.boolean().optional(),
  // Gizlilik: false ise başkalarının rezervasyonlarında başlık / sahip adı yalnızca sahibine ve yöneticiye görünür.
  showTitlesToEveryone: z.boolean().optional(),
  showOwnersToEveryone: z.boolean().optional(),
});

export const organizationRoutes: FastifyPluginAsync<ModuleDeps> = async (app, { pool, guards }) => {
  const COLS = 'id, name, timezone, max_booking_minutes, panel_show_titles, show_titles_to_all, show_owners_to_all';

  app.get('/organization', { preHandler: guards.auth }, async (req) => {
    const { rows } = await pool.query<OrgRow>(`SELECT ${COLS} FROM organizations WHERE id = $1`, [
      currentUser(req).organizationId,
    ]);
    if (!rows[0]) throw notFound('Kurum bulunamadı.');
    return { organization: toDto(rows[0]) };
  });

  app.patch('/organization', { preHandler: guards.admin }, async (req) => {
    const actor = currentUser(req);
    const patch = parse(patchBody, req.body);
    const { sets, values } = buildSet(
      { ...patch },
      {
        name: 'name',
        timezone: 'timezone',
        maxBookingMinutes: 'max_booking_minutes',
        panelShowTitles: 'panel_show_titles',
        showTitlesToEveryone: 'show_titles_to_all',
        showOwnersToEveryone: 'show_owners_to_all',
      },
    );
    if (sets.length === 0) throw badRequest('EMPTY_UPDATE', 'Güncellenecek bir alan gönderilmedi.');

    return withTransaction(pool, async (tx) => {
      const { rows } = await tx.query<OrgRow>(
        `UPDATE organizations SET ${sets.join(', ')}, updated_at = now() WHERE id = $${values.length + 1} RETURNING ${COLS}`,
        [...values, actor.organizationId],
      );
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'organization.update',
        entityType: 'organization',
        entityId: actor.organizationId,
        details: { changes: patch },
      });
      return { organization: toDto(rows[0]!) };
    });
  });
};
