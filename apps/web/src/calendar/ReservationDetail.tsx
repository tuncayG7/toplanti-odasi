import { useState } from 'react';
import { api, toApiError, type Reservation } from '../lib/api';
import { STATE_LABEL } from '../lib/format';
import { fmtDateFull, hmOf, ymdOf } from '../lib/tz';
import { useAuth } from '../state/Auth';
import { useToast } from '../state/Toast';
import { Badge, Button, Confirm } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

export function whenText(r: Reservation, tz: string): string {
  const s = new Date(r.startsAt);
  const e = new Date(r.endsAt);
  const sameDay = ymdOf(s, tz) === ymdOf(e, tz);
  return sameDay
    ? `${fmtDateFull(ymdOf(s, tz))}, ${hmOf(s, tz)}–${hmOf(e, tz)}`
    : `${fmtDateFull(ymdOf(s, tz))} ${hmOf(s, tz)} → ${fmtDateFull(ymdOf(e, tz))} ${hmOf(e, tz)}`;
}

export function stateBadge(r: Reservation) {
  const tone = r.state === 'ongoing' ? 'teal' : r.state === 'cancelled' ? 'coral' : r.state === 'upcoming' ? 'cobalt' : 'neutral';
  return <Badge tone={tone}>{STATE_LABEL[r.state]}</Badge>;
}

interface ActionProps {
  reservation: Reservation;
  onChanged: () => void;
  onEdit: () => void;
  small?: boolean;
}

/** Düzenle / Erken bitir / İptal et: yalnızca izin verilenler görünür (izinleri sunucu hesaplar). */
export function ReservationActions({ reservation: r, onChanged, onEdit, small }: ActionProps) {
  const toast = useToast();
  const [confirm, setConfirm] = useState<'cancel' | 'end' | null>(null);
  const [busy, setBusy] = useState(false);
  const { canEdit, canCancel, canEnd } = r.permissions;
  if (!canEdit && !canCancel && !canEnd) return null;

  const run = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === 'cancel') {
        await api.cancelReservation(r.id);
        toast.ok('Rezervasyon iptal edildi.');
      } else {
        await api.endReservation(r.id);
        toast.ok('Toplantı bitirildi; oda boşaldı.');
      }
      setConfirm(null);
      onChanged();
    } catch (e) {
      toast.err(toApiError(e).message);
      setConfirm(null);
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {canEdit && (
        <Button small={small} icon="edit" onClick={onEdit}>
          Düzenle
        </Button>
      )}
      {canEnd && (
        <Button small={small} icon="stop" onClick={() => setConfirm('end')}>
          Erken bitir
        </Button>
      )}
      {canCancel && (
        <Button small={small} icon="trash" onClick={() => setConfirm('cancel')}>
          İptal et
        </Button>
      )}
      {confirm && (
        <Confirm
          title={confirm === 'cancel' ? 'Rezervasyon iptal edilsin mi?' : 'Toplantı şimdi bitirilsin mi?'}
          confirmLabel={confirm === 'cancel' ? 'Rezervasyonu iptal et' : 'Toplantıyı bitir'}
          danger
          busy={busy}
          onConfirm={run}
          onClose={() => setConfirm(null)}
        >
          {confirm === 'cancel'
            ? 'Oda bu saat aralığı için başkalarına açılır. Bu işlem geri alınamaz.'
            : 'Oda hemen boşalır ve başkaları tarafından rezerve edilebilir.'}
        </Confirm>
      )}
    </>
  );
}

export function ReservationDetail({ reservation: r, onClose, onChanged, onEdit }: { reservation: Reservation; onClose: () => void; onChanged: () => void; onEdit: () => void }) {
  const { tz } = useAuth();
  const hiddenInfo = r.titleHidden || r.ownerHidden;
  return (
    <Modal
      title={r.title ?? 'Dolu'}
      subtitle={whenText(r, tz)}
      onClose={onClose}
      footer={
        <>
          <ReservationActions
            reservation={r}
            onChanged={() => {
              onChanged();
              onClose();
            }}
            onEdit={onEdit}
          />
          <Button variant="primary" onClick={onClose}>
            Kapat
          </Button>
        </>
      }
    >
      <div className="stack">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {stateBadge(r)}
          {r.isMine && <Badge tone="cobalt">Sizin rezervasyonunuz</Badge>}
          {r.isPrivate && (
            <Badge icon="lock" tone="amber">
              Gizli toplantı
            </Badge>
          )}
        </div>
        <dl className="facts">
          <dt>Oda</dt>
          <dd>
            {r.roomName} <span className="muted">· {r.buildingName}</span>
          </dd>
          <dt>Sahibi</dt>
          <dd>{r.owner ? r.owner.fullName : <span className="muted">Gizli</span>}</dd>
          {r.attendeeCount ? (
            <>
              <dt>Katılımcı</dt>
              <dd>{r.attendeeCount} kişi</dd>
            </>
          ) : null}
          {r.description ? (
            <>
              <dt>Açıklama</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{r.description}</dd>
            </>
          ) : null}
        </dl>
        {hiddenInfo && !r.isMine && (
          <p className="field-msg" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <Icon name="eyeOff" size={14} /> Bu rezervasyonun bazı bilgileri gizlilik ayarları nedeniyle gösterilmiyor.
          </p>
        )}
      </div>
    </Modal>
  );
}
