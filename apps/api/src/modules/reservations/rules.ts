import { badRequest } from '../../errors.js';

/** Teknik üst sınır: tek rezervasyon en fazla 7 gün. Kurum ayarı bundan daha sıkı olabilir. */
export const MAX_DURATION_MINUTES = 7 * 24 * 60;
/** Yıl yazım hatalarına karşı: en fazla ~2 yıl ilerisine rezervasyon. */
export const MAX_ADVANCE_MS = 2 * 365 * 24 * 3600_000;

/** Saniye ve milisaniyeyi atar; rezervasyonlar dakika duyarlığında tutulur. */
export function truncateToMinute(d: Date): Date {
  return new Date(Math.floor(d.getTime() / 60_000) * 60_000);
}

export interface RangeRules {
  now: Date;
  /** Kurum ayarı; null = ek sınır yok (7 günlük teknik sınır yine geçerlidir). */
  maxBookingMinutes: number | null;
  /** Yeni/değişen başlangıç geçmişte olmasın. */
  checkStartNotPast: boolean;
  /** Değişen bitiş geçmişte olmasın (devam eden toplantıyı kısaltırken "erken bitir" kullanılmalı). */
  requireEndAfterNow?: boolean;
}

export function validateRange(start: Date, end: Date, r: RangeRules): void {
  if (!(end.getTime() > start.getTime())) {
    throw badRequest('INVALID_RANGE', 'Bitiş zamanı başlangıçtan sonra olmalıdır.');
  }
  // Geçmişe rezervasyon yapılamaz. Rezervasyonlar dakika duyarlığında olduğundan, içinde bulunulan dakika
  // "geçmiş" sayılmaz (10:07:23'te 10:07 seçilebilir, 10:06 seçilemez).
  if (r.checkStartNotPast && start.getTime() < truncateToMinute(r.now).getTime()) {
    throw badRequest('START_IN_PAST', 'Geçmiş bir zamana rezervasyon yapılamaz.');
  }
  if (r.requireEndAfterNow && end.getTime() <= r.now.getTime()) {
    throw badRequest(
      'END_IN_PAST',
      'Bitiş zamanı geçmişte olamaz. Devam eden toplantıyı hemen bitirmek için "erken bitir" işlemini kullanın.',
    );
  }
  if (start.getTime() > r.now.getTime() + MAX_ADVANCE_MS) {
    throw badRequest('TOO_FAR_AHEAD', 'Rezervasyon en fazla 2 yıl sonrasına yapılabilir.');
  }
  const minutes = (end.getTime() - start.getTime()) / 60_000;
  if (minutes > MAX_DURATION_MINUTES) {
    throw badRequest('DURATION_EXCEEDED', 'Bir rezervasyon en fazla 7 gün sürebilir.');
  }
  if (r.maxBookingMinutes !== null && minutes > r.maxBookingMinutes) {
    throw badRequest(
      'DURATION_EXCEEDED',
      `Bir rezervasyon en fazla ${r.maxBookingMinutes} dakika (${formatMinutes(r.maxBookingMinutes)}) olabilir.`,
    );
  }
}

export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} dk`;
  return m === 0 ? `${h} saat` : `${h} saat ${m} dk`;
}
