import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { writeAudit } from '../../audit.js';
import { withTransaction } from '../../db.js';
import { HttpError, notFound } from '../../errors.js';
import { idParams, parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { LoginRateLimiter } from '../auth/rate-limit.js';
import { hashToken } from '../auth/sessions.js';
import type { ModuleDeps } from '../deps.js';
import { LAST_SEEN_WRITE_INTERVAL_SECONDS } from './pairing.js';

export interface PanelOptions extends ModuleDeps {
  version: string;
  /** Geçersiz anahtar denemelerini sınırlar (yalnızca başarısızlıklar sayılır). */
  panelLimiter: LoginRateLimiter;
}

type Status = 'free' | 'busy' | 'closed';

interface RoomRow {
  id: string;
  name: string;
  floor_label: string | null;
  capacity: number;
  features: string[];
  is_active: boolean;
  panel_show_title: boolean | null;
  building_name: string;
  org_name: string;
  timezone: string;
  org_panel_show_titles: boolean;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,100})$/;

export const panelRoutes: FastifyPluginAsync<PanelOptions> = async (app, { pool, guards, version, panelLimiter }) => {
  // ---- Yönetici: anahtar üret / yenile / iptal et ------------------------------------------------------
  app.post('/rooms/:id/panel-token', { preHandler: guards.admin }, async (req) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    const token = randomBytes(32).toString('base64url');
    return withTransaction(pool, async (tx) => {
      const { rows } = await tx.query<{ had: boolean }>(
        `SELECT (r.panel_token_hash IS NOT NULL) AS had
           FROM rooms r JOIN buildings b ON b.id = r.building_id
          WHERE r.id = $1 AND b.organization_id = $2 FOR UPDATE OF r`,
        [id, actor.organizationId],
      );
      if (!rows[0]) throw notFound('Oda bulunamadı.');
      const created = (
        await tx.query<{ at: Date }>(
          `UPDATE rooms SET panel_token_hash = $2, panel_token_created_at = now(), updated_at = now()
            WHERE id = $1 RETURNING panel_token_created_at AS at`,
          [id, hashToken(token)],
        )
      ).rows[0]!;
      // Anahtarın kendisi ve özeti kayda yazılmaz.
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: rows[0].had ? 'room.panel_token_rotate' : 'room.panel_token_create',
        entityType: 'room',
        entityId: id,
      });
      return { token, createdAt: created.at };
    });
  });

  app.delete('/rooms/:id/panel-token', { preHandler: guards.admin }, async (req, reply) => {
    const actor = currentUser(req);
    const { id } = parse(idParams, req.params);
    await withTransaction(pool, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE rooms r SET panel_token_hash = NULL, panel_token_created_at = NULL, updated_at = now()
           FROM buildings b
          WHERE r.id = $1 AND b.id = r.building_id AND b.organization_id = $2`,
        [id, actor.organizationId],
      );
      if (!rowCount) throw notFound('Oda bulunamadı.');
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room.panel_token_revoke',
        entityType: 'room',
        entityId: id,
      });
    });
    return reply.status(204).send();
  });

  // ---- Kapı ekranı: kimliksiz, yalnızca odaya özel anahtarla ---------------------------------------------
  app.get('/panel/state', async (req) => {
    const m = BEARER.exec(req.headers.authorization ?? '');
    if (!m) {
      throw new HttpError(401, 'PANEL_TOKEN_REQUIRED', 'Bu ekran henüz eşleştirilmemiş.');
    }
    const gate = panelLimiter.check(req.ip, 'panel');
    if (!gate.allowed) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Çok fazla geçersiz deneme.');

    const room = (
      await pool.query<RoomRow>(
        `SELECT r.id, r.name, r.floor_label, r.capacity, r.features, r.is_active, r.panel_show_title,
                b.name AS building_name, o.name AS org_name, o.timezone, o.panel_show_titles AS org_panel_show_titles
           FROM rooms r
           JOIN buildings b ON b.id = r.building_id
           JOIN organizations o ON o.id = b.organization_id
          WHERE r.panel_token_hash = $1`,
        [hashToken(m[1]!)],
      )
    ).rows[0];
    if (!room) {
      panelLimiter.recordFailure(req.ip, 'panel');
      throw new HttpError(401, 'PANEL_TOKEN_INVALID', 'Bu ekranın bağlantısı geçersiz ya da iptal edilmiş.');
    }

    // Çevrimdışı takibi: geçerli her yoklamada "son görülme" (en çok 30 sn'de bir yazılır; IP değişirse hemen).
    await pool.query(
      `UPDATE rooms SET panel_last_seen_at = now(), panel_last_seen_ip = $2
        WHERE id = $1 AND (panel_last_seen_at IS NULL
                           OR panel_last_seen_at < now() - make_interval(secs => $3)
                           OR panel_last_seen_ip IS DISTINCT FROM $2)`,
      [room.id, req.ip, LAST_SEEN_WRITE_INTERVAL_SECONDS],
    );

    // Başlık kuralı: oda ayarı, yoksa kurum ayarı. "Gizli" toplantının başlığı hiçbir zaman gönderilmez.
    // Sahip adı ve açıklama panele HİÇ gönderilmez.
    const showTitles = room.panel_show_title ?? room.org_panel_show_titles;

    const now = (await pool.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now;
    const closure = (
      await pool.query<{ starts_at: Date; ends_at: Date | null; reason: string | null }>(
        `SELECT starts_at, ends_at, reason FROM room_closures
          WHERE room_id = $1 AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
          ORDER BY starts_at LIMIT 1`,
        [room.id],
      )
    ).rows[0];
    const agendaRows = (
      await pool.query<{ starts_at: Date; ends_at: Date; title: string; is_private: boolean; state: 'ongoing' | 'upcoming' }>(
        `SELECT starts_at, ends_at, title, is_private,
                CASE WHEN starts_at <= now() THEN 'ongoing' ELSE 'upcoming' END AS state
           FROM reservations
          WHERE room_id = $1 AND status = 'active' AND ends_at > now() AND starts_at < now() + interval '24 hours'
          ORDER BY starts_at LIMIT 8`,
        [room.id],
      )
    ).rows;
    const nextBlock = (
      await pool.query<{ t: Date | null }>(
        `SELECT LEAST(
                  (SELECT min(starts_at) FROM reservations WHERE room_id = $1 AND status = 'active' AND starts_at > now()),
                  (SELECT min(starts_at) FROM room_closures WHERE room_id = $1 AND starts_at > now())
                ) AS t`,
        [room.id],
      )
    ).rows[0]!.t;

    const toItem = (r: (typeof agendaRows)[number]) => ({
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      title: showTitles && !r.is_private ? r.title : null,
      state: r.state,
    });
    const agenda = agendaRows.map(toItem);
    const current = agenda.find((a) => a.state === 'ongoing') ?? null;
    const next = agenda.find((a) => a.state === 'upcoming') ?? null;

    let status: Status = current ? 'busy' : 'free';
    let closed: { reason: string | null; until: Date | null; inactive: boolean } | null = null;
    if (!room.is_active) {
      status = 'closed';
      closed = { reason: null, until: null, inactive: true };
    } else if (closure) {
      status = 'closed';
      closed = { reason: closure.reason, until: closure.ends_at, inactive: false };
    }

    return {
      version,
      now,
      organization: { name: room.org_name, timezone: room.timezone },
      room: { id: room.id, name: room.name, buildingName: room.building_name, floorLabel: room.floor_label, capacity: room.capacity, features: room.features },
      status,
      closed,
      current: current ? { startsAt: current.startsAt, endsAt: current.endsAt, title: current.title } : null,
      next: next ? { startsAt: next.startsAt, endsAt: next.endsAt, title: next.title } : null,
      freeUntil: status === 'free' ? nextBlock : null,
      agenda,
    };
  });
};
