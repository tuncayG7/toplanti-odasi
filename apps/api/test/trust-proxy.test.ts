import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { LoginRateLimiter } from '../src/modules/auth/rate-limit.js';
import { buildApp } from '../src/server.js';
import { parseTrustProxy } from '../src/trust-proxy.js';
import { createWorld, makePool } from './support/app.js';
import { TEST_DATABASE_URL } from './support/env.js';

describe('TRUST_PROXY ayrıştırma', () => {
  const val = (raw: string) => {
    const r = parseTrustProxy(raw);
    if (!r.ok) throw new Error(r.message);
    return r.value;
  };
  it('kapalı değerler', () => {
    for (const raw of ['false', 'FALSE', '0', '', '  ']) expect(val(raw)).toBe(false);
  });
  it('eski "true" ve "1" artık TEK vekil (1 sıçrama) demektir; "her şeye güven" yoktur', () => {
    expect(val('true')).toBe(1);
    expect(val('TRUE')).toBe(1);
    expect(val('1')).toBe(1);
  });
  it('sıçrama sayısı', () => {
    expect(val('2')).toBe(2);
    expect(parseTrustProxy('11').ok).toBe(false);
  });
  it('IP/CIDR listesi ve anahtar sözcükler', () => {
    expect(val('127.0.0.1')).toEqual(['127.0.0.1']);
    expect(val('172.16.0.0/12, 10.0.0.0/8')).toEqual(['172.16.0.0/12', '10.0.0.0/8']);
    expect(val('::1,fc00::/7')).toEqual(['::1', 'fc00::/7']);
    expect(val('loopback,uniquelocal')).toEqual(['loopback', 'uniquelocal']);
  });
  it('geçersiz değerleri açıklayıcı mesajla reddeder', () => {
    for (const raw of ['evet', '10.0.0.0/33', '1.2.3.4/x', '300.1.1.1', '1.2.3.4/8/9', 'ab,cd', ',', '-1']) {
      const r = parseTrustProxy(raw);
      expect(r.ok, raw).toBe(false);
    }
    expect(() => loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'x', TRUST_PROXY: 'bozuk' })).toThrow(/TRUST_PROXY/);
  });
  it('yapılandırmada varsayılan false', () => {
    expect(loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'x' }).TRUST_PROXY).toBe(false);
  });
});

/**
 * Uçtan uca: istemci IP'sini taklit ederek giriş hız sınırını atlatmak mümkün mü?
 * Aynı hesaba 3 yanlış deneme sonrası 4. istek 429 olmalı; saldırgan her denemede başlığa farklı sahte IP koyar.
 */
describe('TRUST_PROXY: sahte X-Forwarded-For ile hız sınırı atlatılamaz', () => {
  const pool: pg.Pool = makePool();
  const apps: FastifyInstance[] = [];
  afterAll(async () => {
    for (const a of apps) await a.close();
    await pool.end();
  });
  beforeEach(async () => {
    await createWorld(pool);
  });

  async function appWith(trustProxy: string) {
    const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL, TRUST_PROXY: trustProxy });
    const limiter = new LoginRateLimiter({ windowMs: 60_000, maxPerAccountIp: 3, maxPerAccount: 10_000, maxPerIp: 10_000 });
    const app = await buildApp({ config, pool, limiter });
    apps.push(app);
    return app;
  }

  /** `from` = TCP bağlantısının uzak adresi; `xff` = her denemede üretilen başlık. 4 yanlış denemenin durum kodlarını döner. */
  async function attack(app: FastifyInstance, from: string, xff: (i: number) => string | undefined) {
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      const headers: Record<string, string> = {};
      const h = xff(i);
      if (h) headers['x-forwarded-for'] = h;
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: from,
        headers,
        payload: { username: 'ayse', password: 'yanlis-parola' },
      });
      codes.push(res.statusCode);
    }
    return codes;
  }

  const LIMITED = [401, 401, 401, 429];

  it('1 sıçrama: vekil EKLEME yapsa bile (başa sahte IP) sınır işler', async () => {
    const app = await appWith('1');
    // nginx $proxy_add_x_forwarded_for davranışı: "<istemcinin yazdığı>, <gerçek istemci>"
    expect(await attack(app, '10.0.0.5', (i) => `6.6.6.${i}, 203.0.113.9`)).toEqual(LIMITED);
  });

  it('"true" (eski değer) artık 1 sıçramadır: aynı saldırı yine sınırlanır', async () => {
    const app = await appWith('true');
    expect(await attack(app, '10.0.0.5', (i) => `6.6.6.${i}, 203.0.113.9`)).toEqual(LIMITED);
  });

  it('1 sıçrama: vekil EZME yapıyorsa da sınır işler', async () => {
    const app = await appWith('1');
    expect(await attack(app, '10.0.0.5', () => '203.0.113.9')).toEqual(LIMITED);
  });

  it('1 sıçrama: farklı gerçek istemciler birbirini kilitlemez (IP gerçekten ayrışıyor)', async () => {
    const app = await appWith('1');
    expect(await attack(app, '10.0.0.5', () => '203.0.113.9')).toEqual(LIMITED);
    expect(await attack(app, '10.0.0.5', () => '203.0.113.77')).toEqual(LIMITED); // başka IP: kendi sayacı sıfırdan başlar
  });

  it('adres listesi: vekilden gelen bağlantıda sınır işler', async () => {
    const app = await appWith('10.0.0.0/8');
    expect(await attack(app, '10.0.0.5', (i) => `6.6.6.${i}, 203.0.113.9`)).toEqual(LIMITED);
  });

  it('adres listesi: vekili ATLAYIP doğrudan bağlanan istemci başlıkla IP taklit edemez', async () => {
    const app = await appWith('10.0.0.0/8');
    // 198.51.100.1 listede yok → başlığa güvenilmez → her seferinde sahte IP yazmak işe yaramaz
    expect(await attack(app, '198.51.100.1', (i) => `6.6.6.${i}`)).toEqual(LIMITED);
  });

  it('kapalı: başlık tamamen yok sayılır', async () => {
    const app = await appWith('false');
    expect(await attack(app, '198.51.100.1', (i) => `6.6.6.${i}`)).toEqual(LIMITED);
  });

  it('BİLİNEN SINIR: sıçrama sayısı kipi doğrudan bağlanan istemciye karşı koruma sağlamaz (bu yüzden uygulama portu ağa kapatılır ya da liste kipi kullanılır)', async () => {
    const app = await appWith('1');
    // Doğrudan bağlanan istemci, kendi bağlantısını "vekil" yerine koydurur ve soldaki tek girdiyi gerçek istemci saydırır.
    const codes = await attack(app, '198.51.100.1', (i) => `6.6.6.${i}`);
    expect(codes).toEqual([401, 401, 401, 401]);
  });
});
