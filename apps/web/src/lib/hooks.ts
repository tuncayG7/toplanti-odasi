import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { toApiError, type ApiError } from './api';

interface LoadState<T> {
  data?: T;
  error?: ApiError;
  loading: boolean;
}

/** Veri yükleme: bağımlılıklar değişince yeniden yükler; eski isteklerin sonucu yok sayılır. */
export function useLoad<T>(fn: () => Promise<T>, deps: DependencyList) {
  const [state, setState] = useState<LoadState<T>>({ loading: true });
  const seq = useRef(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(async (silent = false) => {
    const id = ++seq.current;
    if (!silent) setState((s) => (s.data !== undefined ? { data: s.data, loading: true } : { loading: true }));
    try {
      const data = await fnRef.current();
      if (id === seq.current) setState({ data, loading: false });
    } catch (e) {
      if (id !== seq.current) return;
      // Sessiz (arka plan) yenilemede hata, ekrandaki veriyi bozmaz.
      setState((s) => (silent ? s : { ...(s.data !== undefined ? { data: s.data } : {}), error: toApiError(e), loading: false }));
    }
  }, []);

  useEffect(() => {
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload: run };
}

/** Sekme görünürken düzenli aralıkla çalışır; sekmeye dönünce hemen bir kez çalışır. */
export function usePolling(cb: () => void, ms: number) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') ref.current();
    };
    const id = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [ms]);
}

/** Her `ms` milisaniyede güncellenen "şimdi". */
export function useNow(ms = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}
