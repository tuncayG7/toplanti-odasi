interface Bucket {
  count: number;
  resetAt: number;
}

export interface LimiterOptions {
  windowMs: number;
  /** Aynı IP + aynı kullanıcı adı */
  maxPerAccountIp: number;
  /** Aynı kullanıcı adı, IP'den bağımsız (başlıklar taklit edilse de kaba kuvveti sınırlar) */
  maxPerAccount: number;
  /** Aynı IP, tüm kullanıcı adları */
  maxPerIp: number;
  now?: () => number;
}

export type LimitResult = { allowed: true } | { allowed: false; retryAfterSec: number };

/** Bellek içi, sabit pencereli başarısız giriş sınırlayıcısı (tek süreçli kurulum için yeterlidir). */
export class LoginRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly o: LimiterOptions) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private live(key: string): Bucket | undefined {
    const b = this.buckets.get(key);
    if (b && b.resetAt <= this.now()) {
      this.buckets.delete(key);
      return undefined;
    }
    return b;
  }

  private keys(ip: string, username: string): Array<{ key: string; max: number }> {
    const u = username.trim().toLowerCase();
    return [
      { key: `ip:${ip}`, max: this.o.maxPerIp },
      { key: `acct:${u}`, max: this.o.maxPerAccount },
      { key: `ipacct:${ip}:${u}`, max: this.o.maxPerAccountIp },
    ];
  }

  check(ip: string, username: string): LimitResult {
    let retryMs = 0;
    for (const { key, max } of this.keys(ip, username)) {
      const b = this.live(key);
      if (b && b.count >= max) retryMs = Math.max(retryMs, b.resetAt - this.now());
    }
    return retryMs > 0 ? { allowed: false, retryAfterSec: Math.ceil(retryMs / 1000) } : { allowed: true };
  }

  recordFailure(ip: string, username: string): void {
    for (const { key } of this.keys(ip, username)) {
      const b = this.live(key) ?? { count: 0, resetAt: this.now() + this.o.windowMs };
      b.count += 1;
      this.buckets.set(key, b);
    }
    if (this.buckets.size > 10_000) this.sweep();
  }

  recordSuccess(ip: string, username: string): void {
    const u = username.trim().toLowerCase();
    this.buckets.delete(`ipacct:${ip}:${u}`);
    this.buckets.delete(`acct:${u}`);
  }

  private sweep(): void {
    const now = this.now();
    for (const [k, b] of this.buckets) if (b.resetAt <= now) this.buckets.delete(k);
  }
}
