import { isIP } from 'node:net';

/**
 * Fastify'ın `trustProxy` seçeneğine verilen güvenli biçimler.
 *  - false          : X-Forwarded-* başlıklarına güvenme (istemci IP'si = bağlantının adresi)
 *  - sayı N (≥1)    : bağlantıdan başlayarak SAĞDAN N sıçrama güvenilir; istemci = bunun bir ötesindeki adres.
 *                     (İstemcinin başlığa soldan eklediği sahte adresler işe yaramaz.)
 *  - adres listesi  : yalnızca bu IP/CIDR'lardan gelen bağlantıların başlığına güvenilir; istemci = listede olmayan ilk adres (sağdan).
 *                     Vekili atlayıp doğrudan bağlanan biri başlıkla IP taklit edemez.
 * Eski "her şeye güven" kipi (`true`) bilerek yoktur: soldaki sahte adresi istemci sayıp hız sınırlarını atlatmaya izin veriyordu.
 */
export type TrustProxySetting = false | number | string[];

const KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

function validEntry(entry: string): boolean {
  if (KEYWORDS.has(entry)) return true;
  const [addr, prefix, ...rest] = entry.split('/');
  if (rest.length > 0 || !addr) return false;
  const version = isIP(addr);
  if (version === 0) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (version === 4 ? 32 : 128);
}

/** TRUST_PROXY ortam değişkenini ayrıştırır; geçersizse açıklayıcı hata mesajı (string) döner. */
export function parseTrustProxy(raw: string): { ok: true; value: TrustProxySetting } | { ok: false; message: string } {
  const v = raw.trim();
  const lower = v.toLowerCase();
  if (lower === '' || lower === 'false' || lower === '0') return { ok: true, value: false };
  // Eski değerler: "true" ve "1" tek vekil (1 sıçrama) anlamına gelir.
  if (lower === 'true') return { ok: true, value: 1 };
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    if (n < 1 || n > 10) return { ok: false, message: 'sıçrama sayısı 1 ile 10 arasında olmalı' };
    return { ok: true, value: n };
  }
  const entries = v.split(',').map((e) => e.trim()).filter(Boolean);
  const bad = entries.find((e) => !validEntry(e));
  if (entries.length === 0 || bad) {
    return {
      ok: false,
      message: `geçersiz değer${bad ? ` "${bad}"` : ''}; false, vekil sayısı (ör. 1) ya da IP/CIDR listesi (ör. 172.16.0.0/12,127.0.0.1) olmalı`,
    };
  }
  return { ok: true, value: entries };
}

/** Başlangıç günlüğü için okunur özet. */
export function describeTrustProxy(s: TrustProxySetting): string {
  if (s === false) return 'kapalı (X-Forwarded-* başlıklarına güvenilmiyor)';
  if (typeof s === 'number') return `${s} sıçrama (sağdan)`;
  return `yalnızca şu vekillerden: ${s.join(', ')}`;
}

/** Fastify'ın tür sözleşmesinde sayı yoktur; "N sıçrama" açıkça işlev olarak verilir (hop 0 = bağlantının kendisi). */
export function toFastifyTrustProxy(s: TrustProxySetting): boolean | string[] | ((address: string, hop: number) => boolean) {
  if (typeof s === 'number') return (_address, hop) => hop < s;
  return s;
}
