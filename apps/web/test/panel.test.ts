import { describe, expect, it } from 'vitest';
import { isStale, minutesLeft, progress, remainingText, subline, whenLabel, type PanelState } from '../src/panel/describe';

const TZ = 'Europe/Istanbul';
const NOW = new Date('2026-11-10T11:00:00Z'); // İstanbul 14:00

const base = (over: Partial<PanelState>): PanelState => ({
  version: '1',
  now: NOW.toISOString(),
  organization: { name: 'K', timezone: TZ },
  room: { id: 'r', name: 'Oda', buildingName: 'B', floorLabel: null, capacity: 4, features: [] },
  status: 'free',
  closed: null,
  current: null,
  next: null,
  freeUntil: null,
  agenda: [],
  ...over,
});

describe('kapı ekranı metinleri', () => {
  it('whenLabel: bugün yalnızca saat, yarın "yarın", sonrası tarih', () => {
    expect(whenLabel('2026-11-10T12:30:00Z', TZ, NOW)).toBe('15:30');
    expect(whenLabel('2026-11-11T06:00:00Z', TZ, NOW)).toBe('yarın 09:00');
    expect(whenLabel('2026-11-13T06:00:00Z', TZ, NOW)).toBe('13 Kas 09:00');
  });
  it('whenLabel gece yarısı sınırında kurum saat dilimini kullanır', () => {
    // UTC'de hâlâ 10 Kasım, İstanbul'da 11 Kasım 00:30 → "yarın"
    expect(whenLabel('2026-11-10T21:30:00Z', TZ, NOW)).toBe('yarın 00:30');
  });
  it('minutesLeft yukarı yuvarlar, negatife düşmez', () => {
    expect(minutesLeft('2026-11-10T11:30:00Z', NOW)).toBe(30);
    expect(minutesLeft('2026-11-10T11:00:01Z', NOW)).toBe(1);
    expect(minutesLeft('2026-11-10T10:00:00Z', NOW)).toBe(0);
  });
  it('remainingText', () => {
    expect(remainingText(0)).toBe('Birazdan bitiyor');
    expect(remainingText(32)).toBe('32 dk kaldı');
    expect(remainingText(60)).toBe('1 sa kaldı');
    expect(remainingText(65)).toBe('1 sa 5 dk kaldı');
  });
  it('subline: boş / dolu / kapalı durumları', () => {
    expect(subline(base({ freeUntil: '2026-11-10T12:00:00Z' }), NOW)).toBe('Sonraki rezervasyon 15:00');
    expect(subline(base({}), NOW)).toBe('Yaklaşan rezervasyon yok');
    expect(subline(base({ status: 'busy', current: { startsAt: '2026-11-10T10:30:00Z', endsAt: '2026-11-10T11:30:00Z', title: null } }), NOW)).toBe('30 dk kaldı');
    expect(subline(base({ status: 'closed', closed: { reason: 'Bakım', until: '2026-11-10T15:00:00Z', inactive: false } }), NOW)).toBe('Bakım · Bitiş: 18:00');
    expect(subline(base({ status: 'closed', closed: { reason: null, until: null, inactive: false } }), NOW)).toBe('Kullanıma kapalı · Süresiz');
    expect(subline(base({ status: 'closed', closed: { reason: null, until: null, inactive: true } }), NOW)).toBe('Bu oda şu an kullanıma açık değil');
  });
  it('progress 0..1 aralığında kalır', () => {
    const item = { startsAt: '2026-11-10T10:00:00Z', endsAt: '2026-11-10T12:00:00Z', title: null };
    expect(progress(item, NOW)).toBe(0.5);
    expect(progress(item, new Date('2026-11-10T09:00:00Z'))).toBe(0);
    expect(progress(item, new Date('2026-11-10T13:00:00Z'))).toBe(1);
  });
  it('isStale: ilk başarılı yanıttan önce ve 45 saniyeden sonra bayat', () => {
    expect(isStale(null, 1000)).toBe(true);
    expect(isStale(1000, 1000 + 44_000)).toBe(false);
    expect(isStale(1000, 1000 + 46_000)).toBe(true);
  });
});
