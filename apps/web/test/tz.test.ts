import { describe, expect, it } from 'vitest';
import { addDays, dateAt, floorToMinute, fmtDateLong, hmOf, mondayOf, startOfDay, timeZoneList, wallParts, wallToDate, weekdayIndex, ymdOf } from '../src/lib/tz';

const IST = 'Europe/Istanbul';
const BER = 'Europe/Berlin';

describe('wallToDate: kurum saat diliminden UTC anına', () => {
  it('İstanbul (UTC+3, yaz/kış saati yok)', () => {
    expect(wallToDate(2026, 11, 10, 9, 30, IST).toISOString()).toBe('2026-11-10T06:30:00.000Z');
    expect(wallToDate(2026, 7, 1, 0, 0, IST).toISOString()).toBe('2026-06-30T21:00:00.000Z');
  });

  it('Berlin yaz saati: UTC+1 ve UTC+2 doğru ayrışır', () => {
    expect(wallToDate(2026, 1, 15, 12, 0, BER).toISOString()).toBe('2026-01-15T11:00:00.000Z'); // kış
    expect(wallToDate(2026, 7, 15, 12, 0, BER).toISOString()).toBe('2026-07-15T10:00:00.000Z'); // yaz
  });

  it('Berlin geçiş günleri: ileri alma (29 Mart) ve geri alma (25 Ekim) çevresi', () => {
    expect(wallToDate(2026, 3, 29, 1, 30, BER).toISOString()).toBe('2026-03-29T00:30:00.000Z'); // CET
    expect(wallToDate(2026, 3, 29, 3, 30, BER).toISOString()).toBe('2026-03-29T01:30:00.000Z'); // CEST
    expect(wallToDate(2026, 10, 25, 12, 0, BER).toISOString()).toBe('2026-10-25T11:00:00.000Z'); // CET
    expect(wallToDate(2026, 10, 24, 12, 0, BER).toISOString()).toBe('2026-10-24T10:00:00.000Z'); // CEST
  });

  it('var olmayan saat (ileri alma boşluğu) geçerli bir ana çözülür, NaN üretmez', () => {
    const d = wallToDate(2026, 3, 29, 2, 30, BER);
    expect(Number.isNaN(d.getTime())).toBe(false);
    expect(Math.abs(d.getTime() - Date.parse('2026-03-29T01:00:00Z'))).toBeLessThanOrEqual(3600_000);
  });

  it('gidiş-dönüş: wallParts → wallToDate aynı anı verir (yıl boyunca, Berlin ve İstanbul)', () => {
    for (const tz of [BER, IST]) {
      for (let day = 0; day < 366; day += 3) {
        for (const hour of [0, 6, 12, 18]) {
          const t = new Date(Date.UTC(2026, 0, 1 + day, hour, 15));
          const w = wallParts(t, tz);
          // Geri alma saatinin tekrar eden saatini (belirsiz) atla.
          const back = wallToDate(w.y, w.m, w.d, w.h, w.mi, tz);
          const w2 = wallParts(back, tz);
          expect([w2.y, w2.m, w2.d, w2.h, w2.mi], `${tz} ${t.toISOString()}`).toEqual([w.y, w.m, w.d, w.h, w.mi]);
        }
      }
    }
  });
});

describe('gün ve tarih yardımcıları', () => {
  it('ymdOf / hmOf kurum saat dilimine göre (gece yarısı sınırı)', () => {
    const t = new Date('2026-11-09T21:30:00Z'); // İstanbul'da 10 Kasım 00:30
    expect(ymdOf(t, IST)).toBe('2026-11-10');
    expect(hmOf(t, IST)).toBe('00:30');
    expect(ymdOf(t, 'UTC')).toBe('2026-11-09');
  });

  it('startOfDay / dateAt', () => {
    expect(startOfDay('2026-11-10', IST).toISOString()).toBe('2026-11-09T21:00:00.000Z');
    expect(dateAt('2026-11-10', '14:45', IST).toISOString()).toBe('2026-11-10T11:45:00.000Z');
  });

  it('addDays: ay, yıl ve artık yıl geçişleri; negatif gün', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29'); // artık yıl
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-11-10', 62)).toBe('2027-01-11');
  });

  it('weekdayIndex (Pazartesi=0) ve mondayOf', () => {
    expect(weekdayIndex('2026-11-09')).toBe(0); // Pazartesi
    expect(weekdayIndex('2026-11-10')).toBe(1);
    expect(weekdayIndex('2026-11-15')).toBe(6); // Pazar
    expect(mondayOf('2026-11-10')).toBe('2026-11-09');
    expect(mondayOf('2026-11-15')).toBe('2026-11-09');
    expect(mondayOf('2026-11-09')).toBe('2026-11-09');
    expect(mondayOf('2027-01-01')).toBe('2026-12-28'); // yıl sınırı
  });

  it('floorToMinute saniyeyi atar', () => {
    expect(floorToMinute(new Date('2026-11-10T10:07:59.999Z')).toISOString()).toBe('2026-11-10T10:07:00.000Z');
  });

  it('Türkçe tarih biçimi', () => {
    expect(fmtDateLong('2026-11-10')).toMatch(/Salı/);
    expect(fmtDateLong('2026-11-10')).toMatch(/10 Kasım/);
  });

  it('saat dilimi listesi İstanbul içerir', () => {
    expect(timeZoneList()).toContain('Europe/Istanbul');
  });
});
