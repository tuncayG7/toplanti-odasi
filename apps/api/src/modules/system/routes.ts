import type { FastifyPluginAsync } from 'fastify';
import type { Pool } from '../../db.js';

export interface SystemRoutesOptions {
  pool: Pool;
  version: string;
}

/** Sağlık kontrolü: uygulama ve veritabanı bağlantısı. */
export const systemRoutes: FastifyPluginAsync<SystemRoutesOptions> = async (app, { pool, version }) => {
  // logLevel 'warn': izleme/Docker yoklamaları her 30 sn'de günlüğü doldurmasın (hatalar yine yazılır).
  app.get('/health', { logLevel: 'warn' }, async (_req, reply) => {
    try {
      await pool.query('SELECT 1');
      return { status: 'ok', database: 'up', version, time: new Date().toISOString() };
    } catch {
      return reply
        .status(503)
        .send({ status: 'degraded', database: 'down', version, time: new Date().toISOString() });
    }
  });
};
