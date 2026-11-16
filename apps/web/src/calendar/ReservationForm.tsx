import { useMemo, useState } from 'react';
import { ApiError, api, toApiError, type ConflictItem, type Reservation, type Room } from '../lib/api';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/hooks';
import { dateAt, floorToMinute, fmtDateLong, hmOf, ymdOf } from '../lib/tz';
import { useAuth } from '../state/Auth';
import { useToast } from '../state/Toast';
import { Alert, Button, Check, Field, TimeField } from '../ui/controls';
import { Modal } from '../ui/Modal';

interface Props {
  /** Verilirse düzenleme, verilmezse yeni rezervasyon */
  reservation?: Reservation;
  initial?: { roomId?: string; start?: Date; end?: Date };
  rooms: Room[];
  onClose: () => void;
  onSaved: (r: Reservation) => void;
}

const DURATIONS = [30, 45, 60, 90, 120];

/** Yeni rezervasyon için varsayılan başlangıç: bir sonraki çeyrek saat. */
export function defaultStart(now: Date): Date {
  const t = floorToMinute(now).getTime();
  return new Date(Math.ceil(t / (15 * 60_000)) * 15 * 60_000);
}

export function ReservationForm({ reservation, initial, rooms, onClose, onSaved }: Props) {
  const { tz, org } = useAuth();
  const toast = useToast();
  const now = useNow(15_000);
  const editing = !!reservation;
  const locked = reservation?.state === 'ongoing'; // devam eden toplantıda yalnızca bitiş ve bilgiler değişir

  const initStart = reservation ? new Date(reservation.startsAt) : initial?.start ?? defaultStart(new Date());
  const initEnd = reservation ? new Date(reservation.endsAt) : initial?.end ?? new Date(initStart.getTime() + 60 * 60_000);

  const [roomId, setRoomId] = useState(reservation?.roomId ?? initial?.roomId ?? rooms[0]?.id ?? '');
  const [date, setDate] = useState(ymdOf(initStart, tz));
  const [startT, setStartT] = useState(hmOf(initStart, tz));
  const [endDate, setEndDate] = useState(ymdOf(initEnd, tz));
  const [endT, setEndT] = useState(hmOf(initEnd, tz));
  const [title, setTitle] = useState(reservation?.title ?? '');
  const [description, setDescription] = useState(reservation?.description ?? '');
  const [attendees, setAttendees] = useState(reservation?.attendeeCount ? String(reservation.attendeeCount) : '');
  const [isPrivate, setIsPrivate] = useState(reservation?.isPrivate ?? false);
  const [multiDay, setMultiDay] = useState(ymdOf(initStart, tz) !== ymdOf(initEnd, tz));
  const [showDesc, setShowDesc] = useState(!!reservation?.description);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const start = useMemo(() => dateAt(date, startT || '00:00', tz), [date, startT, tz]);
  const end = useMemo(() => dateAt(multiDay ? endDate : date, endT || '00:00', tz), [date, endDate, endT, multiDay, tz]);
  const room = rooms.find((r) => r.id === roomId);
  const minutes = Math.round((end.getTime() - start.getTime()) / 60_000);
  const startChanged = !reservation || start.getTime() !== new Date(reservation.startsAt).getTime();

  const errors = {
    time: !startT || !endT || !date
      ? 'Tarih ve saatleri girin.'
      : minutes <= 0
        ? 'Bitiş saati başlangıçtan sonra olmalı.'
        : startChanged && start < floorToMinute(now)
          ? 'Geçmişe rezervasyon yapılamaz.'
          : org?.maxBookingMinutes && minutes > org.maxBookingMinutes
            ? `Bir rezervasyon en fazla ${formatDuration(org.maxBookingMinutes)} olabilir.`
            : undefined,
    title: !title.trim() ? 'Bir başlık girin.' : undefined,
    room: !room ? 'Bir oda seçin.' : undefined,
    attendees:
      attendees && (!/^\d+$/.test(attendees) || Number(attendees) < 1)
        ? 'Geçerli bir sayı girin.'
        : room && attendees && Number(attendees) > room.capacity
          ? `Bu odanın kapasitesi ${room.capacity} kişi.`
          : undefined,
  };
  const invalid = Object.values(errors).some(Boolean);

  const shiftEnd = (newStart: Date) => {
    // Başlangıç değişince süre korunur.
    const dur = minutes > 0 ? minutes : 60;
    const e = new Date(newStart.getTime() + dur * 60_000);
    setEndDate(ymdOf(e, tz));
    setEndT(hmOf(e, tz));
  };
  const changeStart = (d: string, t: string) => {
    setDate(d);
    setStartT(t);
    if (d && t) shiftEnd(dateAt(d, t, tz));
  };
  const setDuration = (m: number) => {
    const e = new Date(start.getTime() + m * 60_000);
    setEndDate(ymdOf(e, tz));
    setEndT(hmOf(e, tz));
    setMultiDay(ymdOf(e, tz) !== date);
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setTried(true);
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      const desc = description.trim() || null;
      const count = attendees ? Number(attendees) : null;
      let saved: Reservation;
      if (!reservation) {
        saved = (
          await api.createReservation({
            roomId,
            title: title.trim(),
            description: desc,
            attendeeCount: count,
            isPrivate,
            startsAt: start.toISOString(),
            endsAt: end.toISOString(),
          })
        ).reservation;
        toast.ok('Rezervasyon oluşturuldu.');
      } else {
        const patch: Parameters<typeof api.updateReservation>[1] = {};
        if (roomId !== reservation.roomId) patch.roomId = roomId;
        if (title.trim() !== reservation.title) patch.title = title.trim();
        if (desc !== (reservation.description ?? null)) patch.description = desc;
        if (count !== (reservation.attendeeCount ?? null)) patch.attendeeCount = count;
        if (isPrivate !== reservation.isPrivate) patch.isPrivate = isPrivate;
        if (start.toISOString() !== new Date(reservation.startsAt).toISOString()) patch.startsAt = start.toISOString();
        if (end.toISOString() !== new Date(reservation.endsAt).toISOString()) patch.endsAt = end.toISOString();
        if (Object.keys(patch).length === 0) {
          onClose();
          return;
        }
        saved = (await api.updateReservation(reservation.id, patch)).reservation;
        toast.ok('Değişiklikler kaydedildi.');
      }
      onSaved(saved);
    } catch (e) {
      setError(toApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const grouped = useMemo(() => {
    const m = new Map<string, Room[]>();
    for (const r of rooms) m.set(r.buildingName, [...(m.get(r.buildingName) ?? []), r]);
    return [...m.entries()];
  }, [rooms]);

  return (
    <Modal
      title={editing ? 'Rezervasyonu düzenle' : 'Yeni rezervasyon'}
      subtitle={editing && locked ? 'Toplantı başladığı için yalnızca bitiş saati ve bilgiler değiştirilebilir.' : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button variant="primary" type="submit" form="res-form" busy={busy} disabled={tried && invalid}>
            {editing ? 'Değişiklikleri kaydet' : 'Rezerve et'}
          </Button>
        </>
      }
    >
      <form id="res-form" className="stack" onSubmit={submit} noValidate>
        {error && <ErrorBox error={error} tz={tz} />}

        <Field label="Oda" error={tried ? errors.room : undefined} hint={room ? `${room.capacity} kişilik${room.features.length ? ` · ${room.features.join(', ')}` : ''}` : undefined}>
          {(id) => (
            <select id={id} value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={locked}>
              {grouped.map(([b, list]) => (
                <optgroup key={b} label={b}>
                  {list.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.floorLabel ? ` (${r.floorLabel})` : ''}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
        </Field>

        <div className="grid-3">
          <Field label="Tarih">
            {(id) => <input id={id} type="date" value={date} onChange={(e) => changeStart(e.target.value, startT)} disabled={locked} required />}
          </Field>
          <Field label="Başlangıç">
            {(id) => <TimeField id={id} value={startT} onChange={(v) => changeStart(date, v)} disabled={locked} />}
          </Field>
          <Field label="Bitiş">
            {(id) => <TimeField id={id} value={endT} onChange={setEndT} />}
          </Field>
        </div>

        {multiDay && (
          <Field label="Bitiş tarihi">
            {(id) => <input id={id} type="date" value={endDate} min={date} onChange={(e) => setEndDate(e.target.value)} />}
          </Field>
        )}

        <div>
          <div className="chips" role="group" aria-label="Süre">
            {DURATIONS.map((m) => (
              <button key={m} type="button" className="chip" aria-pressed={minutes === m} onClick={() => setDuration(m)}>
                {formatDuration(m)}
              </button>
            ))}
            {!multiDay && !locked && (
              <button type="button" className="chip" onClick={() => setMultiDay(true)}>
                Başka bir günde bitiyor
              </button>
            )}
          </div>
          {errors.time ? (
            <p className="field-msg err" style={{ marginTop: 6 }}>
              {errors.time}
            </p>
          ) : (
            minutes > 0 && (
              <p className="field-msg" style={{ marginTop: 6 }}>
                {date ? `${fmtDateLong(date)} · ` : ''}Süre: {formatDuration(minutes)}
              </p>
            )
          )}
        </div>

        <Field label="Başlık" error={tried ? errors.title : undefined}>
          {(id) => <input id={id} type="text" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Örn. Haftalık ekip toplantısı" autoFocus={!editing} />}
        </Field>

        <div className="grid-2">
          <Field label="Katılımcı sayısı (isteğe bağlı)" error={errors.attendees}>
            {(id) => <input id={id} type="text" inputMode="numeric" value={attendees} onChange={(e) => setAttendees(e.target.value.trim())} />}
          </Field>
          <div />
        </div>

        {showDesc ? (
          <Field label="Açıklama" hint="Yalnızca siz ve yöneticiler görebilir.">
            {(id) => <textarea id={id} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
        ) : (
          <div>
            <Button variant="quiet" small icon="plus" onClick={() => setShowDesc(true)}>
              Açıklama ekle
            </Button>
          </div>
        )}

        <Check checked={isPrivate} onChange={setIsPrivate} label="Gizli toplantı" hint="Takvimde başkalarına yalnızca “Dolu” görünür; başlık ve adınız gösterilmez." />
      </form>
    </Modal>
  );
}

function ErrorBox({ error, tz }: { error: ApiError; tz: string }) {
  const items = Array.isArray(error.details) ? (error.details as ConflictItem[]) : [];
  if (error.code === 'ROOM_UNAVAILABLE' && items.length) {
    return (
      <Alert>
        <b>Oda bu saat aralığında dolu.</b>
        <ul className="conflict-list">
          {items.map((c) => (
            <li key={c.id}>
              {hmOf(new Date(c.startsAt), tz)}–{hmOf(new Date(c.endsAt), tz)}
              {c.isOwn ? ' · sizin rezervasyonunuz' : [c.title, c.ownerName].filter(Boolean).length ? ` · ${[c.title, c.ownerName].filter(Boolean).join(' · ')}` : ''}
            </li>
          ))}
        </ul>
        Başka bir saat veya oda seçin; “Boş odalar” sayfası uygun odaları gösterir.
      </Alert>
    );
  }
  if (error.code === 'ROOM_CLOSED' && Array.isArray(error.details)) {
    const reasons = (error.details as { reason: string | null }[]).map((d) => d.reason).filter(Boolean);
    return (
      <Alert>
        Oda bu saat aralığında kullanıma kapalı{reasons.length ? ` (${reasons.join(', ')})` : ''}.
      </Alert>
    );
  }
  if (error.code === 'VALIDATION_ERROR' && Array.isArray(error.details)) {
    return (
      <Alert>
        {(error.details as { field: string; message: string }[]).map((d) => d.message).join(' ')}
      </Alert>
    );
  }
  return <Alert>{error.message}</Alert>;
}
