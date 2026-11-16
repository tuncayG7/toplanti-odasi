import { writeAudit } from './audit.js';
import { withTransaction, type Pool } from './db.js';
import { passwordSchema, usernameSchema } from './modules/users/schemas.js';
import { createUser } from './modules/users/service.js';

const BOOTSTRAP_LOCK_ID = 7_351_002;

export interface BootstrapOptions {
  organizationName: string;
  adminUsername?: string | undefined;
  adminPassword?: string | undefined;
}

/**
 * İlk açılış: kurum kaydı yoksa oluşturur; hiç kullanıcı yoksa ve bilgiler verilmişse ilk yönetici hesabını açar.
 * Tekrar çalıştırmak güvenlidir (idempotent); mevcut veriye dokunmaz.
 */
export async function bootstrap(
  pool: Pool,
  opts: BootstrapOptions,
  log: (msg: string) => void = () => {},
): Promise<{ organizationId: string; adminCreated: boolean }> {
  return withTransaction(pool, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [BOOTSTRAP_LOCK_ID]);

    let orgId = (await tx.query<{ id: string }>('SELECT id FROM organizations ORDER BY created_at, id LIMIT 1')).rows[0]?.id;
    if (!orgId) {
      orgId = (
        await tx.query<{ id: string }>('INSERT INTO organizations (name) VALUES ($1) RETURNING id', [opts.organizationName])
      ).rows[0]!.id;
      log(`Kurum oluşturuldu: ${opts.organizationName}`);
    }

    const { rows } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM users WHERE organization_id = $1', [orgId]);
    if (rows[0]!.n > 0) return { organizationId: orgId, adminCreated: false };

    if (!opts.adminUsername || !opts.adminPassword) {
      log(
        'UYARI: Hiç kullanıcı yok ve BOOTSTRAP_ADMIN_USERNAME / BOOTSTRAP_ADMIN_PASSWORD tanımlı değil; giriş yapılabilecek hesap oluşturulamadı.',
      );
      return { organizationId: orgId, adminCreated: false };
    }

    const username = usernameSchema.safeParse(opts.adminUsername);
    const password = passwordSchema.safeParse(opts.adminPassword);
    if (!username.success || !password.success) {
      const why = [...(username.error?.issues ?? []), ...(password.error?.issues ?? [])].map((i) => i.message).join(' ');
      throw new Error(`İlk yönetici bilgileri geçersiz: ${why}`);
    }

    const admin = await createUser(tx, {
      organizationId: orgId,
      username: username.data,
      fullName: 'Sistem Yöneticisi',
      password: password.data,
      role: 'admin',
      mustChangePassword: false,
    });
    await writeAudit(tx, {
      organizationId: orgId,
      actorId: admin.id,
      action: 'bootstrap.admin_created',
      entityType: 'user',
      entityId: admin.id,
      details: { username: admin.username },
    });
    log(`İlk yönetici hesabı oluşturuldu: ${admin.username}`);
    return { organizationId: orgId, adminCreated: true };
  });
}
