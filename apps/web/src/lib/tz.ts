/**
 * Kurumun saat dilimine göre tarih/saat işlemleri. Sunucu UTC anlarıyla çalışır; ekranda gösterilen
 * ve seçilen "duvar saati" her zaman kurumun saat dilimindedir (tarayıcının saat diliminden bağımsız).
 */
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

export function wallParts(date: Date, tz: string): Wall {
  const out: Record<string, number> = {};
  for (const p of parts(tz).formatToParts(date)) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return { y: out.year!, m: out.month!, d: out.day!, h: out.hour! % 24, mi: out.minute!, s: out.second! };
}

function offsetMs(t: number, tz: string): number {
  const w = wallParts(new Date(t), tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}

/** Kurum saat dilimindeki duvar saatini UTC anına çevirir (yaz/kış saati geçişlerine dayanıklı). */
export function wallToDate(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let t = guess - offsetMs(guess, tz);
  const again = guess - offsetMs(t, tz);
  if (again !== t) t = again;
  return new Date(t);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' (kurum saat diliminde) */
export function ymdOf(date: Date, tz: string): string {
  const w = wallParts(date, tz);
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`;
}
export function hmOf(date: Date, tz: string): string {
  const w = wallParts(date, tz);
  return `${pad(w.h)}:${pad(w.mi)}`;
}
export function parseYmd(ymd: string): { y: number; m: number; d: number } {
  const [y, m, d] = ymd.split('-').map(Number);
  return { y: y!, m: m!, d: d! };
}
export function addDays(ymd: string, n: number): string {
  const { y, m, d } = parseYmd(ymd);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
export function startOfDay(ymd: string, tz: string): Date {
  const { y, m, d } = parseYmd(ymd);
  return wallToDate(y, m, d, 0, 0, tz);
}
export function dateAt(ymd: string, hm: string, tz: string): Date {
  const { y, m, d } = parseYmd(ymd);
  const [h, mi] = hm.split(':').map(Number);
  return wallToDate(y, m, d, h ?? 0, mi ?? 0, tz);
}
/** 0 = Pazartesi … 6 = Pazar */
export function weekdayIndex(ymd: string): number {
  const { y, m, d } = parseYmd(ymd);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}
export function mondayOf(ymd: string): string {
  return addDays(ymd, -weekdayIndex(ymd));
}
export function floorToMinute(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000);
}

const utcFmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', ...opts });
const noon = (ymd: string) => {
  const { y, m, d } = parseYmd(ymd);
  return new Date(Date.UTC(y, m - 1, d, 12));
};
export const fmtDateLong = (ymd: string) => utcFmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(noon(ymd));
export const fmtDateShort = (ymd: string) => utcFmt({ day: 'numeric', month: 'short' }).format(noon(ymd));
export const fmtWeekday = (ymd: string) => utcFmt({ weekday: 'short' }).format(noon(ymd));
export const fmtDateFull = (ymd: string) => utcFmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(noon(ymd));

export function timeZoneList(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['Europe/Istanbul', 'UTC'];
  }
}
