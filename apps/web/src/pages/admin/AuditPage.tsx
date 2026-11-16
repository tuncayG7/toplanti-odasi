import { useEffect, useState } from 'react';
import { api, toApiError, type AuditEntry } from '../../lib/api';
import { ACTION_LABEL, CHANGE_LABEL } from '../../lib/format';
import { fmtDateShort, hmOf, ymdOf } from '../../lib/tz';
import { useAuth } from '../../state/Auth';
import { Alert, Badge, Button, Empty, Spinner } from '../../ui/controls';

function summary(e: AuditEntry): string {
  const d = e.details as Record<string, unknown>;
  const str = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
  if (e.action === 'auth.login_failed') return `${str('username') ?? '?'}${str('ip') ? ` · ${str('ip')}` : ''}`;
  if (e.action === 'auth.login') return str('ip') ?? '';
  const released = d.released as { cancelled?: number; ended?: number } | undefined;
  const parts = [str('title') ?? str('name') ?? str('username')];
  if (released && (released.cancelled || released.ended)) parts.push(`${released.cancelled ?? 0} iptal, ${released.ended ?? 0} bitirildi`);
  const changes = d.changes as Record<string, unknown> | undefined;
  if (changes && typeof changes === 'object') {
    const keys = [...new Set(Object.keys(changes).filter((k) => k !== 'cancelFutureReservations').map((k) => CHANGE_LABEL[k] ?? k))];
    if (keys.length) parts.push(`değişen: ${keys.join(', ')}`);
  }
  if (d.byAdmin === true) parts.push('yönetici işlemi');
  return parts.filter(Boolean).join(' · ');
}

export function AuditPage() {
  const { tz } = useAuth();
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (before?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.audit(50, before);
      setItems((l) => (before ? [...l, ...res.entries] : res.entries));
      setNext(res.nextBefore);
    } catch (e) {
      setError(toApiError(e).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      {error && <Alert>{error}</Alert>}
      <div className="panel table-wrap">
        {loading && items.length === 0 ? (
          <Spinner />
        ) : items.length === 0 ? (
          <Empty title="Kayıt yok" />
        ) : (
          <table className="t">
            <thead>
              <tr>
                <th>Zaman</th>
                <th>Kişi</th>
                <th>İşlem</th>
                <th>Ayrıntı</th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => {
                const t = new Date(e.createdAt);
                return (
                  <tr key={e.id}>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      {fmtDateShort(ymdOf(t, tz))} {hmOf(t, tz)}
                    </td>
                    <td>{e.actor ? e.actor.fullName ?? e.actor.username : <span className="muted">—</span>}</td>
                    <td>{e.action === 'auth.login_failed' ? <Badge tone="coral">{ACTION_LABEL[e.action]}</Badge> : (ACTION_LABEL[e.action] ?? e.action)}</td>
                    <td className="muted">{summary(e)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {next && (
        <div style={{ marginTop: 14, textAlign: 'center' }}>
          <Button onClick={() => void load(next)} busy={loading}>
            Daha eski kayıtlar
          </Button>
        </div>
      )}
    </>
  );
}
