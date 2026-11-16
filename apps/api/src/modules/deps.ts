import type { Config } from '../config.js';
import type { Pool } from '../db.js';
import type { Guards } from './auth/guards.js';
import type { LoginRateLimiter } from './auth/rate-limit.js';

/** Modül rotalarına enjekte edilen ortak bağımlılıklar. */
export interface ModuleDeps {
  pool: Pool;
  config: Config;
  guards: Guards;
  limiter: LoginRateLimiter;
}
