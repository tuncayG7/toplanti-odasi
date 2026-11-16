import { randomBytes, randomInt } from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../audit.js';
import { PG, pgCode, withTransaction } from '../../db.js';
import { HttpError, notFound } from '../../errors.js';
import { parse } from '../../validation.js';
import { currentUser } from '../auth/guards.js';
import type { LoginRateLimiter } from '../auth/rate-limit.js';
import { hashToken } from '../auth/sessions.js';
import type { ModuleDeps } from '../deps.js';

/**
 * Kapı ekranı eşleştirme kodu (Chromecast / akıllı TV mantığı).
 *
 *  1. Tablet `/panel` açar → kimliksiz `POST /panel/pairings` → kısa kod + 256 bit anahtar alır
 *     (veritabanında yalnızca anahtarın SHA-256 özeti tutulur; anahtar yalnızca bu yanıtta tablete verilir).
 *  2. Tablet kodu ekranda gösterir ve `GET /panel/pairing` ile (kendi anahtarıyla) durumu yoklar.
 *  3. Yönetici kodu bir odaya bağlar (`POST /panel/pairings/claim`): anahtarın özeti odanın panel_token_hash alanına kopyalanır.
 *     Anahtar ikinci kez dolaşmaz; tablet zaten onu bilir, bundan sonra `/panel/state` normal çalışır.
 */

/** Okunması kolay alfabe: 0/O, 1/I/L karışmasın. 31 karakter. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
export const PAIRING_TTL_SECONDS = 10 * 60;
/** Aynı anda bekleyebilecek en çok eşleştirme isteği (kimliksiz uçta tablo şişirmeye karşı). */
export const MAX_PENDING_PAIRINGS = 1000;
/** Bir ekran bu süre yanıt vermezse çevrimdışı sayılır (tablet 15 sn'de bir yoklar: 6 kaçırılmış yoklama). */
export const OFFLINE_AFTER_SECONDS = 90;
/** Son görülme güncellemesi bu sıklıktan fazla yazılmaz (40 tablet ≈ saniyede 1-2 yazma). */
const LAST_SEEN_WRITE_INTERVAL_SECONDS = 30;

export interface PairingOptions extends ModuleDeps {
  /** Eşleştirme isteği açma sıklığını IP başına sınırlar (her oluşturma sayılır). */
  pairingLimiter: LoginRateLimiter;
}

export function generateCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}
/** Yönetici "K7M-2Q9", "k7m 2q9" ya da "K7M2Q9" yazabilir. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
export function formatCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

const BEARER = /^Bearer ([A-Za-z0-9_-]{20,100})$/;
const claimBody = z.object({ code: z.string().min(1).max(20), roomId: z.uuid() });
const lookupQuery = z.object({ code: z.string().min(1).max(20) });

const INVALID_CODE = () =>
  new HttpError(404, 'PAIRING_CODE_INVALID', 'Kod geçersiz ya da süresi dolmuş. Tabletin ekranındaki güncel kodu yazın.');

export type ScreenStatus = 'online' | 'offline' | 'never' | 'none';

export const pairingRoutes: FastifyPluginAsync<PairingOptions> = async (app, { pool, guards, pairingLimiter }) => {
  // ---- Tablet: eşleştirme isteği aç (kimliksiz) -------------------------------------------------------
  app.post('/panel/pairings', async (req) => {
    const gate = pairingLimiter.check(req.ip, 'pairing');
    if (!gate.allowed) throw new HttpError(429, 'TOO_MANY_ATTEMPTS', 'Çok fazla eşleştirme isteği. Biraz sonra tekrar deneyin.');
    pairingLimiter.recordFailure(req.ip, 'pairing'); // her oluşturma sayılır (başarısızlık değil, sıklık sınırı)

    // Temizlik: süresi çoktan dolmuş istekler ve eski eşleşmiş kayıtlar.
    await pool.query(
      `DELETE FROM panel_pairings
        WHERE (claimed_at IS NULL AND expires_at < now() - interval '1 hour')
           OR (claimed_at IS NOT NULL AND claimed_at < now() - interval '1 day')`,
    );
    const pending = (
      await pool.query<{ n: string }>(`SELECT count(*) AS n FROM panel_pairings WHERE claimed_at IS NULL AND expires_at > now()`)
    ).rows[0]!.n;
    if (Number(pending) >= MAX_PENDING_PAIRINGS) {
      throw new HttpError(503, 'PAIRING_BUSY', 'Şu anda çok fazla bekleyen eşleştirme isteği var. Biraz sonra tekrar deneyin.');
    }

    const token = randomBytes(32).toString('base64url');
    const userAgent = (req.headers['user-agent'] ?? '').slice(0, 200) || null;
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = generateCode();
      try {
        const row = (
          await pool.query<{ expires_at: Date }>(
            `INSERT INTO panel_pairings (code, token_hash, created_ip, user_agent, expires_at)
             VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
             RETURNING expires_at`,
            [code, hashToken(token), req.ip, userAgent, PAIRING_TTL_SECONDS],
          )
        ).rows[0]!;
        return { code: formatCode(code), token, expiresAt: row.expires_at, expiresInSeconds: PAIRING_TTL_SECONDS };
      } catch (e) {
        if (pgCode(e) === PG.UNIQUE_VIOLATION) continue; // kod çakıştı: yenisini dene
        throw e;
      }
    }
    throw new HttpError(503, 'PAIRING_BUSY', 'Kod üretilemedi. Biraz sonra tekrar deneyin.');
  });

  // ---- Tablet: durumu yokla (kendi anahtarıyla) --------------------------------------------------------
  // Bilinmeyen anahtar hız sınırına SAYILMAZ: aynı ağdaki çok sayıda tablet birbirini kilitlemesin
  // (anahtar 256 bit rastgeledir, tahmin edilemez); bunun yerine "expired" döner ve tablet yeni istek açar.
  app.get('/panel/pairing', async (req) => {
    const m = BEARER.exec(req.headers.authorization ?? '');
    if (!m) throw new HttpError(401, 'PANEL_TOKEN_REQUIRED', 'Eşleştirme anahtarı gerekli.');
    const row = (
      await pool.query<{
        code: string;
        expires_at: Date;
        claimed_at: Date | null;
        room_name: string | null;
        building_name: string | null;
        expired: boolean;
        now: Date;
      }>(
        `SELECT p.code, p.expires_at, p.claimed_at, r.name AS room_name, b.name AS building_name,
                (p.expires_at <= now()) AS expired, now() AS now
           FROM panel_pairings p
           LEFT JOIN rooms r ON r.id = p.room_id
           LEFT JOIN buildings b ON b.id = r.building_id
          WHERE p.token_hash = $1`,
        [hashToken(m[1]!)],
      )
    ).rows[0];
    if (!row) return { status: 'expired' as const };
    if (row.claimed_at) {
      return { status: 'paired' as const, room: row.room_name ? { name: row.room_name, buildingName: row.building_name } : null };
    }
    if (row.expired) return { status: 'expired' as const };
    return { status: 'pending' as const, code: formatCode(row.code), expiresAt: row.expires_at, now: row.now };
  });

  // ---- Yönetici: kodu sorgula (ekran bilgisini göster) -------------------------------------------------
  app.get('/panel/pairings/lookup', { preHandler: guards.admin }, async (req) => {
    const { code } = parse(lookupQuery, req.query);
    const row = (
      await pool.query<{ code: string; created_ip: string | null; user_agent: string | null; created_at: Date; expires_at: Date }>(
        `SELECT code, created_ip, user_agent, created_at, expires_at
           FROM panel_pairings WHERE code = $1 AND claimed_at IS NULL AND expires_at > now()`,
        [normalizeCode(code)],
      )
    ).rows[0];
    if (!row) throw INVALID_CODE();
    return {
      pairing: { code: formatCode(row.code), ip: row.created_ip, userAgent: row.user_agent, createdAt: row.created_at, expiresAt: row.expires_at },
    };
  });

  // ---- Yönetici: kodu bir odaya bağla -------------------------------------------------------------------
  app.post('/panel/pairings/claim', { preHandler: guards.admin }, async (req) => {
    const actor = currentUser(req);
    const body = parse(claimBody, req.body);
    return withTransaction(pool, async (tx) => {
      const p = (
        await tx.query<{ id: string; token_hash: string; created_ip: string | null }>(
          `SELECT id, token_hash, created_ip FROM panel_pairings
            WHERE code = $1 AND claimed_at IS NULL AND expires_at > now() FOR UPDATE`,
          [normalizeCode(body.code)],
        )
      ).rows[0];
      if (!p) throw INVALID_CODE();

      const room = (
        await tx.query<{ id: string; name: string; building_name: string; had: boolean }>(
          `SELECT r.id, r.name, b.name AS building_name, (r.panel_token_hash IS NOT NULL) AS had
             FROM rooms r JOIN buildings b ON b.id = r.building_id
            WHERE r.id = $1 AND b.organization_id = $2 FOR UPDATE OF r`,
          [body.roomId, actor.organizationId],
        )
      ).rows[0];
      if (!room) throw notFound('Oda bulunamadı.');

      // Odanın önceki ekranı (varsa) anahtar değiştiği için anında geçersiz olur: bir odada tek aktif ekran.
      await tx.query(
        `UPDATE rooms SET panel_token_hash = $2, panel_token_created_at = now(),
                          panel_last_seen_at = NULL, panel_last_seen_ip = NULL, updated_at = now()
          WHERE id = $1`,
        [room.id, p.token_hash],
      );
      // İkinci savunma katmanı (kilide ek): satır bu arada başkasınca bağlandıysa hiçbir şey değişmez (işlem geri alınır).
      const claimed = await tx.query(
        `UPDATE panel_pairings SET room_id = $2, claimed_at = now(), claimed_by = $3 WHERE id = $1 AND claimed_at IS NULL`,
        [p.id, room.id, actor.id],
      );
      if (claimed.rowCount !== 1) throw INVALID_CODE();

      // Anahtarın kendisi ve özeti kayda yazılmaz.
      await writeAudit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.id,
        action: 'room.panel_pair',
        entityType: 'room',
        entityId: room.id,
        details: { name: room.name, replacedExisting: room.had, deviceIp: p.created_ip },
      });
      return { room: { id: room.id, name: room.name, buildingName: room.building_name }, replacedExisting: room.had };
    });
  });

  // ---- Yönetici: kapı ekranları listesi (çevrimdışı takibi) ---------------------------------------------
  app.get('/panel/screens', { preHandler: guards.admin }, async (req) => {
    const actor = currentUser(req);
    const { rows } = await pool.query<{
      id: string;
      name: string;
      is_active: boolean;
      floor_label: string | null;
      building_id: string;
      building_name: string;
      configured: boolean;
      token_created_at: Date | null;
      last_seen_at: Date | null;
      last_seen_ip: string | null;
      age_seconds: string | null;
      now: Date;
    }>(
      `SELECT r.id, r.name, r.is_active, r.floor_label, b.id AS building_id, b.name AS building_name,
              (r.panel_token_hash IS NOT NULL) AS configured, r.panel_token_created_at AS token_created_at,
              r.panel_last_seen_at AS last_seen_at, r.panel_last_seen_ip AS last_seen_ip,
              extract(epoch FROM now() - r.panel_last_seen_at) AS age_seconds, now() AS now
         FROM rooms r JOIN buildings b ON b.id = r.building_id
        WHERE b.organization_id = $1
        ORDER BY b.name COLLATE tr_sort, coalesce(r.floor_label, '') COLLATE tr_sort, r.name COLLATE tr_sort`,
      [actor.organizationId],
    );
    const statusOf = (r: (typeof rows)[number]): ScreenStatus => {
      if (!r.configured) return 'none';
      if (r.last_seen_at === null || r.age_seconds === null) return 'never';
      return Number(r.age_seconds) <= OFFLINE_AFTER_SECONDS ? 'online' : 'offline';
    };
    const summary: Record<ScreenStatus, number> = { online: 0, offline: 0, never: 0, none: 0 };
    const screens = rows.map((r) => {
      const status = statusOf(r);
      summary[status] += 1;
      return {
        roomId: r.id,
        roomName: r.name,
        floorLabel: r.floor_label,
        buildingId: r.building_id,
        buildingName: r.building_name,
        isActive: r.is_active,
        status,
        pairedAt: r.token_created_at,
        lastSeenAt: r.last_seen_at,
        lastSeenSecondsAgo: r.age_seconds === null ? null : Math.round(Number(r.age_seconds)),
        lastSeenIp: r.last_seen_ip,
      };
    });
    // Sorun olanlar üstte: çevrimdışı, hiç bağlanmamış, çevrimiçi, ekranı olmayan. (Aynı grupta bina/kat/oda sırası korunur.)
    const rank: Record<ScreenStatus, number> = { offline: 0, never: 1, online: 2, none: 3 };
    screens.sort((a, b) => rank[a.status] - rank[b.status]);
    return { now: rows[0]?.now ?? new Date(), offlineAfterSeconds: OFFLINE_AFTER_SECONDS, summary, screens };
  });
};

export { LAST_SEEN_WRITE_INTERVAL_SECONDS };
