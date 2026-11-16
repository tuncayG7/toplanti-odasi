// Saf (React'siz) saat ayrıştırma; birim testleri için ayrı modül.
/**
 * "9", "930", "9:30", "09.30" gibi girişleri 24 saatlik "SS:DD" biçimine çevirir; geçersizse null.
 */
export function parseTime(input: string): string | null {
  const t = input.trim().replace(/[.\s]/g, ':');
  let h: number;
  let m: number;
  let x: RegExpMatchArray | null;
  if ((x = t.match(/^(\d{1,2}):(\d{2})$/))) {
    h = Number(x[1]);
    m = Number(x[2]);
  } else if ((x = t.match(/^(\d{1,2})$/))) {
    h = Number(x[1]);
    m = 0;
  } else if ((x = t.match(/^(\d{3,4})$/))) {
    const s = x[1]!;
    h = Number(s.slice(0, s.length - 2));
    m = Number(s.slice(-2));
  } else return null;
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

