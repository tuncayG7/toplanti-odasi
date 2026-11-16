import { z } from 'zod';
import { parseTrustProxy } from './trust-proxy.js';

const booleanFromString = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL zorunludur'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MIGRATE_ON_START: booleanFromString.default(true),
  // Ters vekil (nginx/Caddy) arkasındaysanız: vekil sayısı (ör. 1) ya da vekillerin IP/CIDR listesi. false = güvenme.
  // "true" tek vekil (1) sayılır. Ayrıntı: src/trust-proxy.ts ve docs/KURULUM.md §4.
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((raw, ctx) => {
      const r = parseTrustProxy(raw);
      if (!r.ok) {
        ctx.addIssue({ code: 'custom', message: r.message });
        return z.NEVER;
      }
      return r.value;
    }),
  // HTTPS üzerinden sunuyorsanız true yapın (oturum çerezi yalnızca HTTPS'te gönderilir).
  COOKIE_SECURE: booleanFromString.default(false),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(24 * 90).default(168),
  ORGANIZATION_NAME: z.string().trim().min(1).default('Kurumum'),
  // Yalnızca hiç kullanıcı yokken ilk yönetici hesabını oluşturmak için kullanılır.
  BOOTSTRAP_ADMIN_USERNAME: z.string().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.map(String).join('.') || '(genel)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Geçersiz yapılandırma:\n${details}`);
  }
  return parsed.data;
}
