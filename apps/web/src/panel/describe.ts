import { addDays, fmtDateShort, hmOf, ymdOf } from '../lib/tz';

export type PanelStatus = 'free' | 'busy' | 'closed';
export interface PanelItem {
  startsAt: string;
  endsAt: string;
  title: string | null;
  state?: 'ongoing' | 'upcoming';
}
export interface PanelState {
  version: string;
  now: string;
  organization: { name: string; timezone: string };
  room: { id: string; name: string; buildingName: string; floorLabel: string | null; capacity: number; features: string[] };
  status: PanelStatus;
  closed: { reason: string | null; until: string | null; inactive: boolean } | null;
  current: PanelItem | null;
  next: PanelItem | null;
  freeUntil: string | null;
  agenda: PanelItem[];
}

export const STATUS_WORD: Record<PanelStatus, string> = { free: 'Boş', busy: 'Dolu', closed: 'Kapalı' };

/** "14:30", "yarın 09:00" ya da "12 Kas 09:00": Türkçe ekler sayıya bağlı olduğundan ek kullanılmaz. */
export function whenLabel(iso: string, tz: string, now: Date): string {
  const d = new Date(iso);
  const day = ymdOf(d, tz);
  const today = ymdOf(now, tz);
  const prefix = day === today ? '' : day === addDays(today, 1) ? 'yarın ' : `${fmtDateShort(day)} `;
  return `${prefix}${hmOf(d, tz)}`;
}

export function minutesLeft(endsAtIso: string, now: Date): number {
  return Math.max(0, Math.ceil((new Date(endsAtIso).getTime() - now.getTime()) / 60_000));
}

export function remainingText(mins: number): string {
  if (mins < 1) return 'Birazdan bitiyor';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h === 0 ? `${m} dk kaldı` : m === 0 ? `${h} sa kaldı` : `${h} sa ${m} dk kaldı`;
}

/** Ana durum kelimesinin altındaki açıklama satırı. */
export function subline(s: PanelState, now: Date): string {
  const tz = s.organization.timezone;
  if (s.status === 'closed') {
    if (s.closed?.inactive) return 'Bu oda şu an kullanıma açık değil';
    const until = s.closed?.until ? `Bitiş: ${whenLabel(s.closed.until, tz, now)}` : 'Süresiz';
    return s.closed?.reason ? `${s.closed.reason} · ${until}` : `Kullanıma kapalı · ${until}`;
  }
  if (s.status === 'busy') {
    return s.current ? remainingText(minutesLeft(s.current.endsAt, now)) : '';
  }
  return s.freeUntil ? `Sonraki rezervasyon ${whenLabel(s.freeUntil, tz, now)}` : 'Yaklaşan rezervasyon yok';
}

/** 0..1: devam eden toplantının ne kadarı geçti. */
export function progress(item: PanelItem, now: Date): number {
  const a = new Date(item.startsAt).getTime();
  const b = new Date(item.endsAt).getTime();
  return b <= a ? 1 : Math.min(1, Math.max(0, (now.getTime() - a) / (b - a)));
}

export const STALE_AFTER_MS = 45_000;
export function isStale(lastOkMs: number | null, nowMs: number): boolean {
  return lastOkMs === null || nowMs - lastOkMs > STALE_AFTER_MS;
}
