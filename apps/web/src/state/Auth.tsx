import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onUnauthorized, type Organization, type SessionUser } from '../lib/api';

interface AuthState {
  status: 'loading' | 'ready';
  user: SessionUser | null;
  org: Organization | null;
  tz: string;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshOrg: () => Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<'loading' | 'ready'>('loading');
  const [user, setUser] = useState<SessionUser | null>(null);
  const [org, setOrg] = useState<Organization | null>(null);

  const loadOrg = useCallback(async () => {
    setOrg((await api.organization()).organization);
  }, []);

  useEffect(() => {
    onUnauthorized(() => setUser(null));
    (async () => {
      try {
        setUser((await api.me()).user);
        await loadOrg();
      } catch {
        setUser(null);
      } finally {
        setStatus('ready');
      }
    })();
    return () => onUnauthorized(null);
  }, [loadOrg]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      org,
      tz: org?.timezone ?? 'Europe/Istanbul',
      login: async (username, password) => {
        const res = await api.login(username, password);
        setUser(res.user);
        // Parolasını değiştirmesi gereken kullanıcı henüz diğer uçlara erişemez; kurum bilgisi değişimden sonra yüklenir.
        if (!res.user.mustChangePassword) await loadOrg();
      },
      logout: async () => {
        await api.logout().catch(() => undefined);
        setUser(null);
        setOrg(null);
      },
      refreshUser: async () => {
        const u = (await api.me()).user;
        setUser(u);
        if (!u.mustChangePassword) await loadOrg();
      },
      refreshOrg: loadOrg,
    }),
    [status, user, org, loadOrg],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('AuthProvider eksik');
  return v;
}
