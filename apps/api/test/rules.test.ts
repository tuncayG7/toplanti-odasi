import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import {
  MAX_ADVANCE_MS,
  formatMinutes,
  truncateToMinute,
  validateRange,
} from '../src/modules/reservations/rules.js';

const NOW = new Date('2030-06-15T10:00:00.000Z');
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
const base = { now: NOW, maxBookingMinutes: null, checkStartNotPast: true };

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof HttpError) return e.code;
    throw e;
  }
  return undefined;
}

describe('rezervasyon süre/zaman kuralları', () => {
  it('geçerli aralığı kabul eder', () => {
    expect(codeOf(() => validateRange(at(10), at(70), base))).toBeUndefined();
  });

  it('bitiş başlangıca eşit veya önceyse INVALID_RANGE', () => {
    expect(codeOf(() => validateRange(at(10), at(10), base))).toBe('INVALID_RANGE');
    expect(codeOf(() => validateRange(at(20), at(10), base))).toBe('INVALID_RANGE');
  });

  it('geçmişe rezervasyon yapılamaz: içinde bulunulan dakika serbest, bir önceki dakika START_IN_PAST', () => {
    // NOW tam dakika başı: 10:00:00.000
    expect(codeOf(() => validateRange(NOW, at(30), base))).toBeUndefined();
    expect(codeOf(() => validateRange(at(-1), at(30), base))).toBe('START_IN_PAST');
    expect(codeOf(() => validateRange(new Date(NOW.getTime() - 1), at(30), base))).toBe('START_IN_PAST');
  });

  it('saniyeli "şimdi": 10:00:45 iken 10:00 başlangıcı kabul edilir (dakikaya yuvarlanmış), 09:59 reddedilir', () => {
    const r = { ...base, now: new Date('2030-06-15T10:00:45.000Z') };
    expect(codeOf(() => validateRange(new Date('2030-06-15T10:00:00.000Z'), at(30), r))).toBeUndefined();
    expect(codeOf(() => validateRange(new Date('2030-06-15T09:59:00.000Z'), at(30), r))).toBe('START_IN_PAST');
  });

  it('checkStartNotPast kapalıysa (başlamış toplantının bitişini değiştirme) geçmiş başlangıca izin verir', () => {
    expect(codeOf(() => validateRange(at(-60), at(30), { ...base, checkStartNotPast: false }))).toBeUndefined();
  });

  it('requireEndAfterNow: bitiş şimdi veya öncesiyse END_IN_PAST', () => {
    const r = { ...base, checkStartNotPast: false, requireEndAfterNow: true };
    expect(codeOf(() => validateRange(at(-60), at(0), r))).toBe('END_IN_PAST');
    expect(codeOf(() => validateRange(at(-60), at(-1), r))).toBe('END_IN_PAST');
    expect(codeOf(() => validateRange(at(-60), at(1), r))).toBeUndefined();
  });

  it('2 yıldan uzak başlangıç TOO_FAR_AHEAD', () => {
    const ok = new Date(NOW.getTime() + MAX_ADVANCE_MS);
    expect(codeOf(() => validateRange(ok, new Date(ok.getTime() + 3600_000), base))).toBeUndefined();
    const far = new Date(NOW.getTime() + MAX_ADVANCE_MS + 1);
    expect(codeOf(() => validateRange(far, new Date(far.getTime() + 3600_000), base))).toBe('TOO_FAR_AHEAD');
  });

  it('kurum süre sınırı: sınıra eşit kabul, aşan DURATION_EXCEEDED (mesajda sınır yazar)', () => {
    const r = { ...base, maxBookingMinutes: 120 };
    expect(codeOf(() => validateRange(at(0), at(120), r))).toBeUndefined();
    expect(codeOf(() => validateRange(at(0), at(121), r))).toBe('DURATION_EXCEEDED');
    expect(() => validateRange(at(0), at(121), r)).toThrow(/120 dakika \(2 saat\)/);
  });

  it('kurum sınırı yokken bile 7 günü aşan süre reddedilir; tam 7 gün kabul edilir', () => {
    expect(codeOf(() => validateRange(at(0), at(7 * 24 * 60), base))).toBeUndefined();
    expect(codeOf(() => validateRange(at(0), at(7 * 24 * 60 + 1), base))).toBe('DURATION_EXCEEDED');
  });

  it('dakikaya yuvarlama saniye ve milisaniyeyi atar', () => {
    expect(truncateToMinute(new Date('2030-01-01T10:07:59.999Z')).toISOString()).toBe('2030-01-01T10:07:00.000Z');
    expect(truncateToMinute(new Date('2030-01-01T10:07:00.000Z')).toISOString()).toBe('2030-01-01T10:07:00.000Z');
  });

  it('süre biçimlendirme', () => {
    expect(formatMinutes(45)).toBe('45 dk');
    expect(formatMinutes(120)).toBe('2 saat');
    expect(formatMinutes(90)).toBe('1 saat 30 dk');
  });
});
