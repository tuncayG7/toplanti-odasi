import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';
import type { Config } from './config.js';
import type { Pool } from './db.js';
import { HttpError } from './errors.js';
import { auditRoutes } from './modules/audit/routes.js';
import { createGuards } from './modules/auth/guards.js';
import { LoginRateLimiter } from './modules/auth/rate-limit.js';
import { authRoutes } from './modules/auth/routes.js';
import { buildingsRoutes } from './modules/buildings/routes.js';
import type { ModuleDeps } from './modules/deps.js';
import { organizationRoutes } from './modules/organization/routes.js';
import { pairingRoutes } from './modules/panel/pairing.js';
import { panelRoutes } from './modules/panel/routes.js';
import { reservationsRoutes } from './modules/reservations/routes.js';
import { roomsRoutes } from './modules/rooms/routes.js';
import { toFastifyTrustProxy } from './trust-proxy.js';
import { systemRoutes } from './modules/system/routes.js';
import { usersRoutes } from './modules/users/routes.js';

export const APP_VERSION = '0.6.4';

export interface AppDeps {
  config: Config;
  pool: Pool;
  /** Testlerde özel sınırlayıcı vermek için. */
  limiter?: LoginRateLimiter;
  /** Kapı ekranı: geçersiz anahtar denemesi sınırlayıcısı (testlerde özel değer vermek için). */
  panelLimiter?: LoginRateLimiter;
  pairingLimiter?: LoginRateLimiter;
  /** Derlenmiş web arayüzünün (index.html + assets) bulunduğu klasör; verilirse API ile birlikte sunulur. */
  webDir?: string | undefined;
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp({ config, pool, limiter, panelLimiter, pairingLimiter, webDir }: AppDeps) {
  const app = Fastify({
    // Günlük: JSON satırları; zaman damgası okunur ISO biçiminde (varsayılan epoch milisaniyedir).
    logger:
      config.NODE_ENV === 'test'
        ? false
        : { level: config.LOG_LEVEL, timestamp: () => `,"time":"${new Date().toISOString()}"` },
    trustProxy: toFastifyTrustProxy(config.TRUST_PROXY),
    // API gövdeleri küçüktür; aşırı büyük isteklerin bellek/CPU tüketmesini baştan engelle.
    bodyLimit: 64 * 1024,
  });

  await app.register(cookie);
  app.decorateRequest('user', null);

  // Yalnızca application/json kabul edilir. Fastify varsayılan olarak text/plain'i de ayrıştırır; çapraz site
  // formları yalnızca "basit" içerik türleriyle (form, text/plain) preflight'sız istek gönderebildiğinden,
  // bunları baştan reddetmek (415) CSRF savunmasının gerçek bir parçasıdır.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    app.getDefaultJsonParser('error', 'error'),
  );

  // CSRF savunması (SameSite=Lax çerezine ek): tarayıcı Origin gönderiyorsa isteğin kendi adresimizden gelmesi gerekir.
  // JSON dışı içerik türleri 415 ile reddedilir (yukarıdaki içerik türü ayrıştırıcıları).
  app.addHook('onRequest', async (req, reply) => {
    if (!STATE_CHANGING.has(req.method)) return;
    const origin = req.headers.origin;
    if (!origin) return;
    let originHost: string | null = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (originHost !== req.host) {
      return reply
        .status(403)
        .send({ error: { code: 'CROSS_ORIGIN_BLOCKED', message: 'İstek geçerli bir kaynaktan gelmiyor.' } });
    }
  });

  // API yanıtları (kişisel veri içerebilir) ara belleklerde saklanmasın.
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Content-Type-Options', 'nosniff');
    }
    return payload;
  });

  // İç hata ayrıntıları istemciye sızdırılmaz.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.statusCode).send({
        error: {
          code: err.code,
          message: err.message,
          ...(err.details !== undefined ? { details: err.details } : {}),
        },
      });
    }
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) {
      req.log.error(err);
      return reply
        .status(500)
        .send({ error: { code: 'INTERNAL_ERROR', message: 'Beklenmeyen bir hata oluştu.' } });
    }
    const message =
      status === 415
        ? 'Desteklenmeyen içerik türü; istek JSON olmalıdır.'
        : status === 413
          ? 'İstek çok büyük.'
          : 'İstek geçersiz.';
    return reply.status(status).send({ error: { code: err.code ?? 'BAD_REQUEST', message } });
  });

  const notFoundJson = { error: { code: 'NOT_FOUND', message: 'Kaynak bulunamadı.' } };

  if (webDir) {
    // Arayüz: kendi kaynağından başka hiçbir şey yüklenmez (yazı tipleri dahil dosyalar paketin içindedir).
    const securityHeaders = {
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
        "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    } as const;
    await app.register(fastifyStatic, {
      root: webDir,
      wildcard: false,
      cacheControl: false, // Cache-Control aşağıdaki setHeaders ile belirlenir
      setHeaders: (reply, filePath) => {
        for (const [k, v] of Object.entries(securityHeaders)) reply.header(k, v);
        // Dosya adlarında içerik özeti olan /assets/* sonsuza kadar önbelleğe alınabilir; index.html alınamaz.
        reply.header(
          'Cache-Control',
          filePath.includes(`${'/'}assets${'/'}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
    // Tarayıcı yönlendirmesi (SPA): uzantısız GET istekleri index.html döner; /api ve dosya istekleri 404 kalır.
    app.setNotFoundHandler((req, reply) => {
      const path = req.url.split('?')[0] ?? '/';
      if (req.method === 'GET' && !path.startsWith('/api/') && !/\.[a-z0-9]+$/i.test(path)) {
        return reply.sendFile('index.html');
      }
      return reply.status(404).send(notFoundJson);
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.status(404).send(notFoundJson));
  }

  const deps: ModuleDeps = {
    pool,
    config,
    guards: createGuards(pool),
    limiter:
      limiter ??
      new LoginRateLimiter({ windowMs: 15 * 60_000, maxPerAccountIp: 5, maxPerAccount: 20, maxPerIp: 50 }),
  };

  await app.register(systemRoutes, { prefix: '/api', pool, version: APP_VERSION });
  await app.register(authRoutes, { prefix: '/api', ...deps });
  await app.register(usersRoutes, { prefix: '/api', ...deps });
  await app.register(organizationRoutes, { prefix: '/api', ...deps });
  await app.register(buildingsRoutes, { prefix: '/api', ...deps });
  await app.register(roomsRoutes, { prefix: '/api', ...deps });
  await app.register(reservationsRoutes, { prefix: '/api', ...deps });
  await app.register(panelRoutes, {
    prefix: '/api',
    ...deps,
    version: APP_VERSION,
    // Yalnızca geçersiz anahtarlar sayılır; aynı ağdaki (aynı IP) çok sayıda geçerli tablet engellenmez.
    panelLimiter:
      panelLimiter ?? new LoginRateLimiter({ windowMs: 15 * 60_000, maxPerAccountIp: 30, maxPerAccount: 1e9, maxPerIp: 30 }),
  });
  await app.register(pairingRoutes, {
    prefix: '/api',
    ...deps,
    // Her eşleştirme isteği açışı sayılır: aynı IP'den 10 dakikada en çok 60 (ofiste çok sayıda tablet aynı IP'den kurulabilir).
    pairingLimiter:
      pairingLimiter ?? new LoginRateLimiter({ windowMs: 10 * 60_000, maxPerAccountIp: 60, maxPerAccount: 1e9, maxPerIp: 60 }),
  });
  await app.register(auditRoutes, { prefix: '/api', ...deps });

  return app;
}
