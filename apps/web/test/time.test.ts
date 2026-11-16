import { describe, expect, it } from 'vitest';
import { formatDuration } from '../src/lib/format';
import { parseTime } from '../src/lib/time';

describe('parseTime (24 saatlik saat girişi)', () => {
  it.each([
    ['9', '09:00'],
    ['09', '09:00'],
    ['13', '13:00'],
    ['930', '09:30'],
    ['0930', '09:30'],
    ['1330', '13:30'],
    ['9:30', '09:30'],
    ['09:30', '09:30'],
    ['09.30', '09:30'],
    ['9.05', '09:05'],
    [' 14:45 ', '14:45'],
    ['0', '00:00'],
    ['23:59', '23:59'],
    ['00:00', '00:00'],
  ])('%s → %s', (input, out) => expect(parseTime(input)).toBe(out));

  it.each(['', ' ', '24', '24:00', '9:60', '12:5', '1:2:3', 'abc', '12:3x', '99', '2460', '-1', '9:30 PM'])('geçersiz: %j', (input) => {
    expect(parseTime(input)).toBeNull();
  });
});

describe('formatDuration', () => {
  it('dakika / saat biçimleri', () => {
    expect(formatDuration(45)).toBe('45 dk');
    expect(formatDuration(60)).toBe('1 sa');
    expect(formatDuration(90)).toBe('1 sa 30 dk');
    expect(formatDuration(120)).toBe('2 sa');
  });
});
