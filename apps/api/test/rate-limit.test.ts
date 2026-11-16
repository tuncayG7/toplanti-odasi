import { describe, expect, it } from 'vitest';
import { LoginRateLimiter } from '../src/modules/auth/rate-limit.js';

function make(over: Partial<ConstructorParameters<typeof LoginRateLimiter>[0]> = {}) {
  let t = 1_000_000;
  const limiter = new LoginRateLimiter({
    windowMs: 60_000,
    maxPerAccountIp: 3,
    maxPerAccount: 6,
    maxPerIp: 10,
    now: () => t,
    ...over,
  });
  return { limiter, advance: (ms: number) => (t += ms) };
}

describe('giriş hız sınırlayıcı', () => {
  it('sınıra kadar izin verir, sonra engeller ve bekleme süresi bildirir', () => {
    const { limiter } = make();
    for (let i = 0; i < 3; i++) {
      expect(limiter.check('1.1.1.1', 'ayse').allowed).toBe(true);
      limiter.recordFailure('1.1.1.1', 'ayse');
    }
    const r = limiter.check('1.1.1.1', 'ayse');
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.retryAfterSec).toBeGreaterThan(0);
  });

  it('pencere dolunca yeniden izin verir', () => {
    const { limiter, advance } = make();
    for (let i = 0; i < 3; i++) limiter.recordFailure('1.1.1.1', 'ayse');
    expect(limiter.check('1.1.1.1', 'ayse').allowed).toBe(false);
    advance(60_001);
    expect(limiter.check('1.1.1.1', 'ayse').allowed).toBe(true);
  });

  it('kullanıcı adı büyük/küçük harf farkını yok sayar', () => {
    const { limiter } = make();
    limiter.recordFailure('1.1.1.1', 'Ayse');
    limiter.recordFailure('1.1.1.1', 'AYSE');
    limiter.recordFailure('1.1.1.1', ' ayse ');
    expect(limiter.check('1.1.1.1', 'ayse').allowed).toBe(false);
  });

  it('aynı IP\'den başka hesap etkilenmez', () => {
    const { limiter } = make();
    for (let i = 0; i < 3; i++) limiter.recordFailure('1.1.1.1', 'ayse');
    expect(limiter.check('1.1.1.1', 'ali').allowed).toBe(true);
  });

  it('IP taklit edilse bile aynı hesaba yönelik toplam deneme sınırlanır', () => {
    const { limiter } = make();
    for (let i = 0; i < 6; i++) limiter.recordFailure(`10.0.0.${i}`, 'admin'); // her seferinde farklı IP
    expect(limiter.check('10.0.0.99', 'admin').allowed).toBe(false);
  });

  it('tek IP\'den farklı hesaplara toplu deneme sınırlanır', () => {
    const { limiter } = make();
    for (let i = 0; i < 10; i++) limiter.recordFailure('9.9.9.9', `kullanici${i}`);
    expect(limiter.check('9.9.9.9', 'yeni-biri').allowed).toBe(false);
  });

  it('başarılı giriş o hesabın sayaçlarını sıfırlar', () => {
    const { limiter } = make();
    limiter.recordFailure('1.1.1.1', 'ayse');
    limiter.recordFailure('1.1.1.1', 'ayse');
    limiter.recordSuccess('1.1.1.1', 'ayse');
    limiter.recordFailure('1.1.1.1', 'ayse');
    limiter.recordFailure('1.1.1.1', 'ayse');
    expect(limiter.check('1.1.1.1', 'ayse').allowed).toBe(true);
  });
});
