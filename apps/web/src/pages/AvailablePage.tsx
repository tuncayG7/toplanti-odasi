import { useMemo, useState } from 'react';
import { api, type AvailableRoom, type Reservation } from '../lib/api';
import { formatDuration } from '../lib/format';
import { useLoad, useNow, usePolling } from '../lib/hooks';
import { addDays, dateAt, floorToMinute, fmtDateLong, fmtDateShort, hmOf, ymdOf } from '../lib/tz';
import { ReservationForm } from '../calendar/ReservationForm';
import { useAuth } from '../state/Auth';
import { Button, Empty, Field, Spinner, TimeField } from '../ui/controls';
import { Icon } from '../ui/Icon';

const DURATIONS = [30, 60, 90, 120];

export function AvailablePage() {
  const { tz } = useAuth();
  const now = useNow(30_000);
  const [mode, setMode] = useState<'now' | 'pick'>('now');
  const [duration, setDuration] = useState(60);
  const [date, setDate] = useState(() => ymdOf(new Date(), tz));
  const [time, setTime] = useState(() => hmOf(new Date(Date.now() + 15 * 60_000), tz));
  const [capacity, setCapacity] = useState('');
  const [features, setFeatures] = useState<string[]>([]);
  const [buildingId, setBuildingId] = useState('');
  const [booking, setBooking] = useState<{ room: AvailableRoom; start: Date; end: Date } | null>(null);

  const meta = useLoad(async () => {
    const [b, r] = await Promise.all([api.buildings(), api.rooms()]);
    return { buildings: b.buildings, rooms: r.rooms };
  }, []);
  const allFeatures = useMemo(() => [...new Set((meta.data?.rooms ?? []).flatMap((r) => r.features))].sort((a, b) => a.localeCompare(b, 'tr')), [meta.data]);

  const searchStart = mode === 'now' ? floorToMinute(new Date()) : dateAt(date, time || '00:00', tz);
  const q = useLoad(
    () =>
      api.availability({
        ...(mode === 'pick' ? { startsAt: searchStart.toISOString() } : {}),
        durationMinutes: duration,
        ...(buildingId ? { buildingId } : {}),
        ...(capacity && /^\d+$/.test(capacity) ? { minCapacity: Number(capacity) } : {}),
        features,
      }),
    [mode, duration, date, time, capacity, features.join('|'), buildingId, tz],
  );
  usePolling(() => mode === 'now' && void q.reload(true), 30_000);

  // Türkçe ekler sayının okunuşuna göre değiştiğinden ("09:00'a", "15:55'e") ek kullanmayan bir ifade seçildi.
  const nextBusyText = (iso: string | null) => {
    if (!iso) return 'Sonrasında da boş';
    const d = new Date(iso);
    const day = ymdOf(d, tz);
    const today = ymdOf(now, tz);
    const when = day === today ? '' : day === addDays(today, 1) ? 'yarın ' : `${fmtDateShort(day)} `;
    return `Sonraki dolu saat: ${when}${hmOf(d, tz)}`;
  };
  const rooms = q.data?.rooms ?? [];
  const startsAt = q.data ? new Date(q.data.startsAt) : searchStart;
  const endsAt = q.data ? new Date(q.data.endsAt) : new Date(searchStart.getTime() + duration * 60_000);
  const toggle = (f: string) => setFeatures((l) => (l.includes(f) ? l.filter((x) => x !== f) : [...l, f]));

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Boş odalar</h1>
          <p>
            {mode === 'now' ? 'Şu andan itibaren' : `${fmtDateShort(date)}, ${time}`} · {formatDuration(duration)} için uygun olanlar
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Zaman">
          <button aria-pressed={mode === 'now'} onClick={() => setMode('now')}>
            Şimdi
          </button>
          <button aria-pressed={mode === 'pick'} onClick={() => setMode('pick')}>
            Belirli bir zaman
          </button>
        </div>
      </div>

      <div className="panel filters">
        <div className="field">
          <label>Süre</label>
          <div className="chips" role="group" aria-label="Süre">
            {DURATIONS.map((d) => (
              <button key={d} className="chip" aria-pressed={duration === d} onClick={() => setDuration(d)}>
                {formatDuration(d)}
              </button>
            ))}
          </div>
        </div>
        {mode === 'pick' && (
          <>
            <Field label="Tarih" hint={fmtDateLong(date)}>
              {(id) => <input id={id} type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />}
            </Field>
            <Field label="Saat">{(id) => <TimeField id={id} value={time} onChange={setTime} />}</Field>
          </>
        )}
        <Field label="En az kişi">
          {(id) => <input id={id} type="text" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value.trim())} placeholder="Örn. 6" style={{ width: 110 }} />}
        </Field>
        {(meta.data?.buildings.length ?? 0) > 1 && (
          <Field label="Bina">
            {(id) => (
              <select id={id} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                <option value="">Tümü</option>
                {meta.data?.buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {allFeatures.length > 0 && (
          <div className="field">
            <label>Olanaklar</label>
            <div className="chips" role="group" aria-label="Olanaklar">
              {allFeatures.map((f) => (
                <button key={f} className="chip" aria-pressed={features.includes(f)} onClick={() => toggle(f)}>
                  {f}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="panel">
        {q.loading && !q.data ? (
          <Spinner />
        ) : q.error && !q.data ? (
          <Empty title="Oda araması yapılamadı">{q.error.message}</Empty>
        ) : rooms.length === 0 ? (
          <Empty title="Uygun oda bulunamadı">Süreyi kısaltmayı, başka bir saati ya da filtreleri gevşetmeyi deneyin.</Empty>
        ) : (
          <div className="rows">
            {rooms.map((r) => (
              <div className="row" key={r.id} style={{ gridTemplateColumns: '1fr auto' }}>
                <div className="row-main">
                  <h2>
                    <span className="free-dot" aria-hidden="true" />
                    {r.name}
                  </h2>
                  <p>
                    {r.buildingName}
                    {r.floorLabel ? ` · ${r.floorLabel}` : ''} · {r.capacity} kişilik
                    {' · '}
                    <span style={{ color: 'var(--teal-ink)', fontWeight: 600 }}>{nextBusyText(r.freeUntil)}</span>
                  </p>
                  {r.features.length > 0 && (
                    <div className="mini-chips" style={{ marginTop: 6 }}>
                      {r.features.map((f) => (
                        <span key={f}>{f}</span>
                      ))}
                    </div>
                  )}
                </div>
                <Button variant="primary" icon="plus" onClick={() => setBooking({ room: r, start: startsAt, end: endsAt })}>
                  Rezerve et
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="field-msg" style={{ marginTop: 10, display: 'flex', gap: 6, alignItems: 'center' }}>
        <Icon name="clock" size={14} /> Liste her 30 saniyede bir yenilenir; rezerve etmeden önce oda başkası tarafından alınmış olabilir.
      </p>

      {booking && meta.data && (
        <ReservationForm
          initial={{ roomId: booking.room.id, start: booking.start, end: booking.end }}
          rooms={meta.data.rooms}
          onClose={() => setBooking(null)}
          onSaved={(_r: Reservation) => {
            setBooking(null);
            void q.reload(true);
          }}
        />
      )}
      <span className="sr-only" aria-live="polite">
        {rooms.length} oda bulundu {hmOf(now, tz)}
      </span>
    </div>
  );
}
