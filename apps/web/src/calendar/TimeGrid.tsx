import { useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { Closure, Reservation } from '../lib/api';
import { floorToMinute, hmOf } from '../lib/tz';
import { Icon } from '../ui/Icon';
import './calendar.css';

/** 1 dakika = 1 piksel; saat çizgileri CSS'te 60px'de bir çizilir. */
const PX = 1;
const SNAP = 15;
const DEFAULT_FROM = 7 * 60;
const DEFAULT_TO = 20 * 60;

export interface GridColumn {
  key: string;
  roomId: string;
  start: Date;
  end: Date;
  title: string;
  subtitle?: string;
  today?: boolean;
}
export interface Selection {
  column: GridColumn;
  start: Date;
  end: Date;
}

interface Props {
  columns: GridColumn[];
  reservations: Reservation[];
  closures: Closure[];
  tz: string;
  now: Date;
  onSelect: (s: Selection) => void;
  onOpen: (r: Reservation) => void;
}

const pad = (n: number) => String(n).padStart(2, '0');
const offsetMin = (t: Date, col: GridColumn) => (t.getTime() - col.start.getTime()) / 60_000;

export function TimeGrid({ columns, reservations, closures, tz, now, onSelect, onOpen }: Props) {
  // Görünen saat aralığı: varsayılan 07-20, ama dışına taşan kayıt varsa genişler.
  const [from, to] = useMemo(() => {
    let lo = DEFAULT_FROM;
    let hi = DEFAULT_TO;
    const widen = (s: Date, e: Date | null, col: GridColumn) => {
      const so = Math.max(0, offsetMin(s, col));
      const eo = e ? Math.min(1440, offsetMin(e, col)) : 1440;
      if (eo <= 0 || so >= 1440) return;
      lo = Math.min(lo, Math.floor(so / 60) * 60);
      hi = Math.max(hi, Math.ceil(eo / 60) * 60);
    };
    for (const col of columns) {
      for (const r of reservations) {
        if (r.roomId === col.roomId) widen(new Date(r.startsAt), new Date(r.endsAt), col);
      }
      for (const c of closures) {
        if (c.roomId === col.roomId) widen(new Date(c.startsAt), c.endsAt ? new Date(c.endsAt) : null, col);
      }
    }
    return [Math.max(0, lo), Math.min(1440, hi)] as const;
  }, [columns, reservations, closures]);

  const height = (to - from) * PX;
  const [hover, setHover] = useState<{ key: string; min: number } | null>(null);
  const [drag, setDrag] = useState<{ col: GridColumn; a: number; b: number } | null>(null);
  const dragInfo = useRef<{ startY: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const minuteAt = (e: { clientY: number }, el: HTMLElement) => from + (e.clientY - el.getBoundingClientRect().top) / PX;
  const clampMin = (m: number) => Math.min(to, Math.max(from, m));
  const toDate = (col: GridColumn, min: number) => new Date(col.start.getTime() + min * 60_000);

  const finishDrag = (col: GridColumn, a: number, b: number) => {
    const lo = Math.floor(Math.min(a, b) / SNAP) * SNAP;
    let hi = Math.ceil(Math.max(a, b) / SNAP) * SNAP;
    if (hi - lo < SNAP) hi = lo + SNAP;
    onSelect({ column: col, start: toDate(col, clampMin(lo)), end: toDate(col, clampMin(hi)) });
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>, col: GridColumn) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target !== e.currentTarget) return;
    const a = minuteAt(e, e.currentTarget);
    dragInfo.current = { startY: e.clientY, moved: false };
    setDrag({ col, a, b: a });
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>, col: GridColumn) => {
    const m = minuteAt(e, e.currentTarget);
    if (drag && drag.col.key === col.key && dragInfo.current) {
      if (Math.abs(e.clientY - dragInfo.current.startY) > 5) dragInfo.current.moved = true;
      setDrag({ ...drag, b: m });
    } else if (e.pointerType === 'mouse' && e.target === e.currentTarget) {
      const snapped = Math.floor(m / 30) * 30;
      setHover((h) => (h && h.key === col.key && h.min === snapped ? h : { key: col.key, min: snapped }));
    } else if (hover) setHover(null);
  };
  const onPointerUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const moved = dragInfo.current?.moved ?? false;
    const d = drag;
    setDrag(null);
    dragInfo.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (moved) {
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      finishDrag(d.col, d.a, d.b);
    }
  };
  const onClick = (e: React.MouseEvent<HTMLDivElement>, col: GridColumn) => {
    if (suppressClick.current || e.target !== e.currentTarget) return;
    const start = Math.floor(clampMin(minuteAt(e, e.currentTarget)) / 30) * 30;
    onSelect({ column: col, start: toDate(col, start), end: toDate(col, Math.min(to, start + 60)) });
  };

  const anyNow = columns.find((c) => now >= c.start && now < c.end);
  const nowMin = anyNow ? offsetMin(now, anyNow) : null;
  const hours: number[] = [];
  for (let h = Math.ceil(from / 60); h * 60 < to; h++) hours.push(h);

  return (
    <div className="tg-wrap">
      <div className="tg" style={{ ['--cols' as string]: columns.length, ['--h' as string]: `${height}px` }}>
        <div className="tg-corner" />
        {columns.map((c) => (
          <div key={c.key} className={`tg-head${c.today ? ' today' : ''}`}>
            <strong title={c.title}>{c.title}</strong>
            {c.subtitle && <small title={c.subtitle}>{c.subtitle}</small>}
          </div>
        ))}

        <div className="tg-gutter" aria-hidden="true">
          {hours.map((h) => (
            <span key={h} className="tg-hour" style={{ top: (h * 60 - from) * PX + 3 }}>
              {pad(h)}:00
            </span>
          ))}
          {nowMin !== null && nowMin >= from && nowMin <= to && (
            <span className="tg-now-pill" style={{ top: (nowMin - from) * PX }}>
              {hmOf(now, tz)}
            </span>
          )}
        </div>

        {columns.map((col) => {
          const colNow = now >= col.start && now < col.end ? offsetMin(now, col) : null;
          const pastTo = now > col.start ? Math.min(offsetMin(now, col), to) : null;
          const cols = reservations.filter((r) => r.roomId === col.roomId && new Date(r.startsAt) < col.end && new Date(r.endsAt) > col.start);
          const cls = closures.filter(
            (c) => c.roomId === col.roomId && new Date(c.startsAt) < col.end && (!c.endsAt || new Date(c.endsAt) > col.start),
          );
          const place = (s: Date, e: Date | null) => {
            const so = Math.max(from, offsetMin(s, col));
            const eo = Math.min(to, e ? offsetMin(e, col) : to);
            return { top: (so - from) * PX, height: Math.max(20, (eo - so) * PX - 1) };
          };
          return (
            <div
              key={col.key}
              className="tg-col"
              onPointerDown={(e) => onPointerDown(e, col)}
              onPointerMove={(e) => onPointerMove(e, col)}
              onPointerUp={onPointerUp}
              onPointerLeave={() => setHover(null)}
              onClick={(e) => onClick(e, col)}
            >
              {pastTo !== null && pastTo > from && <div className="tg-past" style={{ height: (pastTo - from) * PX }} />}

              {cls.map((c) => {
                const p = place(new Date(c.startsAt), c.endsAt ? new Date(c.endsAt) : null);
                return (
                  <div key={c.id} className="tg-item closed" style={p} title={`Kapalı${c.reason ? `: ${c.reason}` : ''}`}>
                    <span className="ttl">Kapalı</span>
                    {c.reason && p.height > 34 && <span className="who">{c.reason}</span>}
                  </div>
                );
              })}

              {cols.map((r) => {
                const s = new Date(r.startsAt);
                const e = new Date(r.endsAt);
                const p = place(s, e);
                const label = r.title ?? 'Dolu';
                const kind = r.isMine ? 'mine' : r.titleHidden ? 'hidden' : '';
                return (
                  <button
                    key={r.id}
                    type="button"
                    className={`tg-item ${kind} ${r.state}`}
                    style={p}
                    onClick={() => onOpen(r)}
                    title={`${hmOf(s, tz)}–${hmOf(e, tz)} · ${label}${r.owner ? ` · ${r.owner.fullName}` : ''}`}
                  >
                    <span className="t">
                      {r.isPrivate && <Icon name="lock" size={11} />}
                      {hmOf(s, tz)}–{hmOf(e, tz)}
                    </span>
                    {p.height > 34 ? <span className="ttl">{label}</span> : <span className="sr-only">{label}</span>}
                    {p.height > 50 && r.owner ? <span className="who">{r.owner.fullName}</span> : r.owner ? <span className="sr-only">{r.owner.fullName}</span> : null}
                  </button>
                );
              })}

              {hover && hover.key === col.key && !drag && (
                <div className="tg-ghost" style={{ top: (hover.min - from) * PX, height: 60 * PX - 2 }}>
                  {hmOf(toDate(col, hover.min), tz)}
                </div>
              )}
              {drag && drag.col.key === col.key && (() => {
                const lo = Math.floor(Math.min(drag.a, drag.b) / SNAP) * SNAP;
                const hi = Math.max(lo + SNAP, Math.ceil(Math.max(drag.a, drag.b) / SNAP) * SNAP);
                return (
                  <div className="tg-sel" style={{ top: (lo - from) * PX, height: (hi - lo) * PX }}>
                    {hmOf(toDate(col, lo), tz)}–{hmOf(toDate(col, hi), tz)}
                  </div>
                );
              })()}

              {colNow !== null && colNow >= from && colNow <= to && <div className="tg-now" style={{ top: (colNow - from) * PX }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** "Şimdi" için kullanılan, dakikaya yuvarlanmış an. */
export const nowFloor = (now: Date) => floorToMinute(now);
