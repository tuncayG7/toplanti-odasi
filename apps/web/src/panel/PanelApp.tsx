import { useEffect, useRef, useState } from 'react';
import { hmOf, fmtDateLong } from '../lib/tz';
import { Mark } from '../ui/Icon';
import './panel.css';
import { STATUS_WORD, STALE_AFTER_MS, isStale, progress, subline, whenLabel, type PanelItem, type PanelState } from './describe';

const KEY = 'toplanti:panel-token';
const POLL_MS = 15_000;

/**
 * Anahtar `/panel#<anahtar>` bağlantısından alınır; adres çubuğundan ve geçmişten hemen silinir
 * (# parçası sunucuya veya günlüklere gitmez) ve bu cihazda saklanır.
 */
function readToken(): string | null {
  const hash = window.location.hash.slice(1);
  if (hash) {
    try {
      window.localStorage.setItem(KEY, hash);
    } catch {
      /* depolama kapalıysa yalnızca bu oturumda geçerli */
    }
    window.history.replaceState(null, '', window.location.pathname);
    return hash;
  }
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function forgetToken() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* yok say */
  }
}

type Phase = 'loading' | 'pairing' | 'invalid' | 'ok';

export function PanelApp() {
  const [token, setToken] = useState<string | null>(() => readToken());
  const [phase, setPhase] = useState<Phase>(token ? 'loading' : 'pairing');
  const [state, setState] = useState<PanelState | null>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const skew = useRef(0);
  const version = useRef<string | null>(null);

  // Saat: her saniye; sunucu saatiyle farkı kapatır (tabletin saati yanlış olsa da doğru gösterir).
  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Yoklama
  useEffect(() => {
    if (!token) return;
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch('/api/panel/state', { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
        if (stop) return;
        if (res.status === 401) {
          forgetToken();
          setToken(null);
          setState(null);
          setPhase('invalid');
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const s = (await res.json()) as PanelState;
        if (stop) return;
        skew.current = new Date(s.now).getTime() - Date.now();
        // Sunucu güncellenmişse ekran kendini yeniler (arayüz paketi değişmiş olabilir).
        if (version.current && version.current !== s.version) {
          window.location.reload();
          return;
        }
        version.current = s.version;
        setState(s);
        setLastOk(Date.now());
        setPhase('ok');
        document.title = `${s.room.name} · ${s.organization.name}`;
      } catch {
        /* bağlantı kesintisi: son bilinen durum gösterilir, "bağlantı yok" uyarısı çıkar */
      }
    };
    void load();
    const id = window.setInterval(load, POLL_MS);
    const onVis = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [token]);

  // Ekran açık kalsın (destekleyen tarayıcılarda).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const acquire = async () => {
      try {
        const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
        lock = (await nav.wakeLock?.request('screen')) ?? null;
      } catch {
        /* izin yok / desteklenmiyor */
      }
    };
    void acquire();
    const onVis = () => document.visibilityState === 'visible' && void acquire();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release();
    };
  }, []);

  if (phase === 'pairing' || phase === 'invalid') {
    return <Pairing invalid={phase === 'invalid'} onToken={(t) => { try { window.localStorage.setItem(KEY, t); } catch { /* yok say */ } setToken(t); setPhase('loading'); }} />;
  }
  if (!state) {
    return (
      <div className="panel-root p-neutral">
        <main className="panel-center" role="status">
          Bağlanılıyor…
        </main>
      </div>
    );
  }

  const now = new Date(tick + skew.current);
  const tz = state.organization.timezone;
  const stale = isStale(lastOk, tick);
  const ymd = (() => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
    return p;
  })();

  return (
    <div className={`panel-root p-${state.status}`}>
      <header className="panel-top">
        <div className="panel-org">
          <Mark size={30} />
          <span>{state.organization.name}</span>
        </div>
        <div className="panel-clock">
          <time dateTime={now.toISOString()}>{hmOf(now, tz)}</time>
          <small>{fmtDateLong(ymd)}</small>
        </div>
      </header>

      <main className="panel-main">
        <section className="panel-hero" aria-live="polite">
          <h1 className="panel-room">{state.room.name}</h1>
          <p className="panel-meta">
            {[state.room.buildingName, state.room.floorLabel, `${state.room.capacity} kişilik`].filter(Boolean).join(' · ')}
          </p>
          <div className="panel-status" data-testid="panel-status">
            {STATUS_WORD[state.status]}
          </div>
          {state.status === 'busy' && state.current && (
            <div className="panel-current">
              <p className="panel-title">{state.current.title ?? 'Toplantı devam ediyor'}</p>
              <p className="panel-time">
                {hmOf(new Date(state.current.startsAt), tz)}–{hmOf(new Date(state.current.endsAt), tz)}
              </p>
              <div className="panel-bar" role="progressbar" aria-label="Toplantının geçen süresi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress(state.current, now) * 100)}>
                <span style={{ width: `${progress(state.current, now) * 100}%` }} />
              </div>
            </div>
          )}
          <p className="panel-sub" data-testid="panel-sub">
            {subline(state, now)}
          </p>
        </section>

        <aside className="panel-agenda" aria-label="Sıradaki toplantılar">
          <h2>Sıradaki toplantılar</h2>
          {state.agenda.length === 0 ? (
            <p className="panel-empty">Önümüzdeki 24 saatte planlanmış toplantı yok.</p>
          ) : (
            <ul>
              {state.agenda.map((a: PanelItem) => (
                <li key={a.startsAt + a.endsAt} className={a.state === 'ongoing' ? 'now' : ''}>
                  <span className="when">
                    {whenLabel(a.startsAt, tz, now)}
                    <small>–{hmOf(new Date(a.endsAt), tz)}</small>
                  </span>
                  <span className="what">{a.title ?? 'Dolu'}</span>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </main>

      <footer className="panel-foot">
        {stale ? (
          <span className="panel-offline" role="alert">
            Bağlantı yok{lastOk ? ` · son güncelleme ${hmOf(new Date(lastOk + skew.current), tz)}` : ''}
          </span>
        ) : (
          <span className="panel-ok">Canlı · her {POLL_MS / 1000} saniyede güncellenir</span>
        )}
        <span data-stale-after={STALE_AFTER_MS} />
      </footer>
    </div>
  );
}

function Pairing({ invalid, onToken }: { invalid: boolean; onToken: (t: string) => void }) {
  const [text, setText] = useState('');
  return (
    <div className="panel-root p-neutral">
      <main className="panel-center pairing">
        <Mark size={44} />
        <h1>{invalid ? 'Bağlantı geçersiz' : 'Bu ekran eşleştirilmemiş'}</h1>
        <p>
          {invalid
            ? 'Bu ekranın bağlantısı iptal edilmiş ya da yenilenmiş. Yönetim sayfasından yeni bir kapı ekranı bağlantısı oluşturup açın.'
            : 'Yönetim › Binalar ve odalar › Odayı düzenle › Kapı ekranı bölümünden bağlantı oluşturun ve bu tablette açın (QR kodu okutabilirsiniz).'}
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const t = text.trim().split('#').pop() ?? '';
            if (t) onToken(t);
          }}
        >
          <label htmlFor="pt">Bağlantıyı ya da anahtarı yapıştırın</label>
          <input id="pt" type="text" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          <button type="submit" disabled={!text.trim()}>
            Eşleştir
          </button>
        </form>
      </main>
    </div>
  );
}
