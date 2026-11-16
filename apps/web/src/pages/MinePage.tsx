import { useState } from 'react';
import { api, type Reservation } from '../lib/api';
import { useLoad, usePolling } from '../lib/hooks';
import { fmtDateShort, fmtWeekday, hmOf, ymdOf } from '../lib/tz';
import { ReservationForm } from '../calendar/ReservationForm';
import { ReservationActions, stateBadge } from '../calendar/ReservationDetail';
import { Badge, Empty, Spinner } from '../ui/controls';
import { useAuth } from '../state/Auth';
import { Link } from 'react-router-dom';

export function MinePage() {
  const { tz } = useAuth();
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const [editing, setEditing] = useState<Reservation | null>(null);
  const rooms = useLoad(() => api.rooms(), []);
  const list = useLoad(() => api.reservations({ when: tab, mine: true, status: tab === 'past' ? 'all' : 'active', limit: 100 }), [tab]);
  usePolling(() => void list.reload(true), 30_000);
  const items = list.data?.reservations ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Rezervasyonlarım</h1>
          <p>Yaklaşan ve geçmiş rezervasyonlarınız.</p>
        </div>
      </div>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'upcoming'} onClick={() => setTab('upcoming')}>
          Yaklaşan
        </button>
        <button role="tab" aria-selected={tab === 'past'} onClick={() => setTab('past')}>
          Geçmiş
        </button>
      </div>

      <div className="panel">
        {list.loading && !list.data ? (
          <Spinner />
        ) : items.length === 0 ? (
          <Empty
            title={tab === 'upcoming' ? 'Yaklaşan rezervasyonunuz yok' : 'Geçmiş rezervasyon yok'}
            action={
              tab === 'upcoming' ? (
                <Link className="btn btn-primary" to="/bos-odalar">
                  Boş oda bul
                </Link>
              ) : undefined
            }
          >
            {tab === 'upcoming' ? 'Takvimden veya “Boş odalar” sayfasından rezervasyon yapabilirsiniz.' : 'Tamamlanan ve iptal edilen rezervasyonlar burada görünür.'}
          </Empty>
        ) : (
          <div className="rows">
            {items.map((r) => {
              const s = new Date(r.startsAt);
              const ymd = ymdOf(s, tz);
              return (
                <div className={`row${r.state === 'cancelled' || r.state === 'ended' ? ' dimmed' : ''}`} key={r.id}>
                  <div className="row-when">
                    <b>{hmOf(s, tz)}</b>
                    <span>
                      {fmtDateShort(ymd)}, {fmtWeekday(ymd)}
                    </span>
                  </div>
                  <div className="row-main">
                    <h2>{r.title}</h2>
                    <p>
                      {r.roomName} · {r.buildingName} · {hmOf(s, tz)}–{hmOf(new Date(r.endsAt), tz)}
                    </p>
                    <div className="badges">
                      {stateBadge(r)}
                      {r.isPrivate && <Badge icon="lock" tone="amber">Gizli</Badge>}
                    </div>
                  </div>
                  <div className="actions">
                    <ReservationActions small reservation={r} onChanged={() => void list.reload(true)} onEdit={() => setEditing(r)} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {editing && rooms.data && (
        <ReservationForm
          reservation={editing}
          rooms={rooms.data.rooms}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload(true);
          }}
        />
      )}
    </div>
  );
}
