import { describe, expect, it } from 'vitest';
import {
  generateTemporaryPassword,
  hashPassword,
  setScryptCostForTesting,
  verifyPassword,
} from '../src/modules/auth/password.js';

describe('parola özeti', () => {
  it('doğru parolayı doğrular, yanlışı reddeder', async () => {
    const hash = await hashPassword('Gizli-Parola-1');
    expect(await verifyPassword('Gizli-Parola-1', hash)).toBe(true);
    expect(await verifyPassword('gizli-parola-1', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('düz metin saklamaz ve her seferinde farklı tuz kullanır', async () => {
    const a = await hashPassword('aynı-parola');
    const b = await hashPassword('aynı-parola');
    expect(a).not.toContain('aynı-parola');
    expect(a).not.toBe(b);
    expect(a.startsWith('scrypt$')).toBe(true);
  });

  it('özet parametreleri içinde taşır: maliyet değişse de eski özet doğrulanır', async () => {
    const old = await hashPassword('parola-123');
    setScryptCostForTesting({ N: 2 ** 11, r: 8, p: 1 });
    try {
      expect(await verifyPassword('parola-123', old)).toBe(true);
      const fresh = await hashPassword('parola-123');
      expect(fresh.split('$')[1]).toBe(String(2 ** 11));
    } finally {
      setScryptCostForTesting({ N: 2 ** 10, r: 8, p: 1 });
    }
  });

  it('üretim varsayılan maliyetiyle (N=2^15, r=8, p=3) çalışır', async () => {
    setScryptCostForTesting({ N: 2 ** 15, r: 8, p: 3 });
    try {
      const hash = await hashPassword('uretim-parolasi');
      expect(hash.startsWith('scrypt$32768$8$3$')).toBe(true);
      expect(await verifyPassword('uretim-parolasi', hash)).toBe(true);
    } finally {
      setScryptCostForTesting({ N: 2 ** 10, r: 8, p: 1 });
    }
  });

  it('bozuk veya kötü niyetli özetleri reddeder (hata fırlatmadan)', async () => {
    expect(await verifyPassword('x', 'düz-metin')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$abc$8$1$AAAA$AAAA')).toBe(false);
    expect(await verifyPassword('x', 'scrypt$3$8$1$AAAA$AAAA')).toBe(false); // N 2'nin kuvveti değil
    expect(await verifyPassword('x', 'scrypt$1073741824$8$1$AAAA$AAAA')).toBe(false); // aşırı büyük N
    expect(await verifyPassword('x', 'md5$1$2$3$4$5')).toBe(false);
  });

  it('geçici parola istenen uzunlukta ve karışabilecek karakter içermez', () => {
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword();
      expect(p).toHaveLength(12);
      expect(p).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
    }
    expect(generateTemporaryPassword()).not.toBe(generateTemporaryPassword());
  });
});
