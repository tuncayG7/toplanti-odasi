import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, type Reservation, type Room } from '../lib/api';
import { useLoad, useNow, usePolling } from '../lib/hooks';
import { addDays, fmtDateFull, fmtDateShort, fmtWeekday, floorToMinute, mondayOf, startOfDay, ymdOf } from '../lib/tz';
import { useAuth } from '../state/Auth';
import { useToast } from '../state/Toast';
import { Button, Empty, Spinner } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { ReservationDetail } from './ReservationDetail';
import { ReservationForm, defaultStart } from './ReservationForm';
import { TimeGrid, type GridColumn, type Selection } from './TimeGrid';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** Kişisel bir kolaylık: son seçilen bina. Depolama kapalıysa sessizce atlanır. */
function safeStorage(op: 'get'): string | null;
function safeStorage(op: 'set', value: string): void;
function safeStorage(op: 'get' | 'set', value?: string): string | null | void {
  try {
    if (op === 'get') return window.localStorage.getItem('toplanti:bina');
    window.localStorage.setItem('toplanti:bina', value ?? '');
  } catch {
    return op === 'get' ? null : undefined;
  }
}

export function CalendarPage() {
  const { tz, user } = useAuth();
  const toast = useToast();
  const now = useNow(30_000);
  const [sp, setSp] = useSearchParams();

  const today = ymdOf(now, tz);
  const view: 'day' | 'week' = sp.get('gorunum') === 'hafta' ? 'week' : 'day';
  const dateParam = sp.get('tarih');
  const date = dateParam && YMD.test(dateParam) ? dateParam : today;
  const setParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) (v === null ? next.delete(k) : next.set(k, v));
    setSp(next, { replace: true });
  };

  const buildings = useLoad(() => api.buildings(), []);
  const roomsQ = useLoad(() => api.rooms(), []);
  const rooms = roomsQ.data?.rooms ?? [];
  const bList = buildings.data?.buildings ?? [];

  // Bina seçimi: adres > son seçim (bu tarayıcıda hatırlanır) > en çok odası olan bina.
  const remembered = safeStorage('get');
  const buildingParam = sp.get('bina') ?? remembered;
  const biggest = [...bList].sort((a, b) => b.roomCount - a.roomCount)[0]?.id;
  const buildingId = buildingParam === 'hepsi' ? undefined : (bList.find((b) => b.id === buildingParam)?.id ?? biggest);
  const buildingRooms = rooms.filter((r) => !buildingId || r.buildingId === buildingId);
  const weekRoom = buildingRooms.find((r) => r.id === sp.get('oda')) ?? buildingRooms[0];

  // Görünür pencere (kurum saat diliminde gün başlangıçları)
  const first = view === 'week' ? mondayOf(date) : date;
  const lastExclusive = addDays(first, view === 'week' ? 7 : 1);
  const winStart = startOfDay(first, tz);
  const winEnd = startOfDay(lastExclusive, tz);

  const data = useLoad(async () => {
    if (!roomsQ.data) return null;
    const scope = view === 'week' ? { roomId: weekRoom?.id } : { buildingId };
    if (view === 'week' && !weekRoom) return { reservations: [], closures: [] };
    const [res, clo] = await Promise.all([
      api.reservations({ from: winStart.toISOString(), to: winEnd.toISOString(), limit: 500, ...scope }),
      api.closuresInWindow(winStart.toISOString(), winEnd.toISOString(), buildingId),
    ]);
    return { reservations: res.reservations, closures: clo.closures };
  }, [view, first, tz, buildingId, weekRoom?.id, !!roomsQ.data]);
  usePolling(() => void data.reload(true), 30_000);

  const columns: GridColumn[] = useMemo(() => {
    if (view === 'day') {
      return buildingRooms.map((r) => ({
        key: r.id,
        roomId: r.id,
        start: winStart,
        end: winEnd,
        title: r.name,
        subtitle: `${r.capacity} kişi${buildingId ? '' : ` · ${r.buildingName}`}${r.floorLabel ? ` · ${r.floorLabel}` : ''}`,
      }));
    }
    if (!weekRoom) return [];
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(first, i);
      return {
        key: d,
        roomId: weekRoom.id,
        start: startOfDay(d, tz),
        end: startOfDay(addDays(d, 1), tz),
        title: fmtWeekday(d),
        subtitle: fmtDateShort(d),
        today: d === today,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, first, tz, today, buildingId, rooms.length, weekRoom?.id]);

  const [form, setForm] = useState<{ reservation?: Reservation; initial?: { roomId?: string; start?: Date; end?: Date } } | null>(null);
  const [detail, setDetail] = useState<Reservation | null>(null);

  const openCreate = (sel?: Selection) => {
    if (!sel) {
      const start = date === today ? defaultStart(new Date()) : new Date(startOfDay(date, tz).getTime() + 9 * 3600_000);
      setForm({ initial: { roomId: (view === 'week' ? weekRoom : buildingRooms[0])?.id, start, end: new Date(start.getTime() + 3600_000) } });
      return;
    }
    // Geçmişe rezervasyon yapılamaz: tamamen geçmişse reddet, kısmen geçmişse şimdiden başlat.
    const nowMin = floorToMinute(new Date());
    if (sel.end <= nowMin) {
      toast.err('Geçmişe rezervasyon yapılamaz.');
      return;
    }
    const start = sel.start < nowMin ? nowMin : sel.start;
    setForm({ initial: { roomId: sel.column.roomId, start, end: sel.end } });
  };

  const label =
    view === 'day' ? fmtDateFull(first) : `${fmtDateShort(first)} – ${fmtDateShort(addDays(first, 6))}${first.slice(0, 4) !== today.slice(0, 4) ? ` ${first.slice(0, 4)}` : ''}`;
  const step = view === 'week' ? 7 : 1;
  const noRooms = roomsQ.data && rooms.length === 0;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{label}</h1>
          {date === today && view === 'day' && <p>Bugün</p>}
        </div>
        <div className="actions">
          <Button variant="primary" className="fab-mobile" icon="plus" onClick={() => openCreate()} disabled={!rooms.length}>
            Rezervasyon yap
          </Button>
        </div>
      </div>

      <div className="cal-bar">
        <div className="cal-nav">
          <button className="icon-btn" onClick={() => setParams({ tarih: addDays(date, -step) })} aria-label={view === 'week' ? 'Önceki hafta' : 'Önceki gün'}>
            <Icon name="chevL" />
          </button>
          <button className="icon-btn" onClick={() => setParams({ tarih: addDays(date, step) })} aria-label={view === 'week' ? 'Sonraki hafta' : 'Sonraki gün'}>
            <Icon name="chevR" />
          </button>
          <Button small onClick={() => setParams({ tarih: null })}>
            Bugün
          </Button>
          <input type="date" value={date} aria-label="Tarih seç" onChange={(e) => e.target.value && setParams({ tarih: e.target.value })} />
        </div>
        <div className="segmented" role="group" aria-label="Görünüm">
          <button aria-pressed={view === 'day'} onClick={() => setParams({ gorunum: null })}>
            Gün
          </button>
          <button aria-pressed={view === 'week'} onClick={() => setParams({ gorunum: 'hafta' })}>
            Hafta
          </button>
        </div>
        <span className="cal-spacer" />
        {bList.length > 1 && (
          <select value={buildingParam === 'hepsi' ? 'hepsi' : (buildingId ?? '')} onChange={(e) => {
              safeStorage('set', e.target.value);
              setParams({ bina: e.target.value, oda: null });
            }} aria-label="Bina">
            {bList.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
            {view === 'day' && <option value="hepsi">Tüm binalar</option>}
          </select>
        )}
        {view === 'week' && buildingRooms.length > 0 && (
          <select value={weekRoom?.id ?? ''} onChange={(e) => setParams({ oda: e.target.value })} aria-label="Oda">
            {buildingRooms.map((r: Room) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {roomsQ.loading || buildings.loading ? (
        <Spinner />
      ) : noRooms ? (
        <div className="panel">
          <Empty
            title="Henüz oda eklenmemiş"
            action={
              user?.role === 'admin' ? (
                <Link className="btn btn-primary" to="/yonetim/odalar">
                  Oda ekle
                </Link>
              ) : undefined
            }
          >
            {user?.role === 'admin' ? 'Rezervasyon alınabilmesi için önce bir bina ve oda tanımlayın.' : 'Odalar tanımlandığında burada görünecek. Yöneticinizle iletişime geçin.'}
          </Empty>
        </div>
      ) : columns.length === 0 ? (
        <div className="panel">
          <Empty title="Bu binada oda yok">Başka bir bina seçin.</Empty>
        </div>
      ) : (
        <>
          {data.error && <p className="field-msg err">{data.error.message}</p>}
          <TimeGrid
            columns={columns}
            reservations={data.data?.reservations ?? []}
            closures={data.data?.closures ?? []}
            tz={tz}
            now={now}
            onSelect={openCreate}
            onOpen={setDetail}
          />
          <div className="legend" aria-hidden="true">
            <span>
              <i className="lg-mine" />
              Sizin rezervasyonlarınız
            </span>
            <span>
              <i className="lg-other" />
              Diğerleri
            </span>
            <span>
              <i className="lg-hidden" />
              Dolu (ayrıntı gizli)
            </span>
            <span>
              <i className="lg-closed" />
              Kullanıma kapalı
            </span>
            <span>
              <i className="lg-now" />
              Şimdi
            </span>
          </div>
        </>
      )}

      {detail && (
        <ReservationDetail
          reservation={detail}
          onClose={() => setDetail(null)}
          onChanged={() => void data.reload(true)}
          onEdit={() => {
            setForm({ reservation: detail });
            setDetail(null);
          }}
        />
      )}
      {form && (
        <ReservationForm
          {...(form.reservation ? { reservation: form.reservation } : {})}
          {...(form.initial ? { initial: form.initial } : {})}
          rooms={rooms}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            void data.reload(true);
          }}
        />
      )}
    </div>
  );
}
