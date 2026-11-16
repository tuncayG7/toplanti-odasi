import { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { CalendarPage } from './calendar/CalendarPage';
import { AdminLayout } from './pages/admin/AdminLayout';
import { AuditPage } from './pages/admin/AuditPage';
import { RoomsPage } from './pages/admin/RoomsPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { UsersPage } from './pages/admin/UsersPage';
import { AvailablePage } from './pages/AvailablePage';
import { ChangePasswordDialog, ForcePasswordPage } from './pages/ChangePassword';
import { LoginPage } from './pages/LoginPage';
import { MinePage } from './pages/MinePage';
import { useAuth } from './state/Auth';
import { Spinner } from './ui/controls';
import { Icon, Mark } from './ui/Icon';

export function App() {
  const { status, user } = useAuth();
  if (status === 'loading') {
    return (
      <div style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}>
        <Spinner />
      </div>
    );
  }
  if (!user) return <LoginPage />;
  if (user.mustChangePassword) return <ForcePasswordPage />;
  return <Shell />;
}

function Shell() {
  const { user, org, logout } = useAuth();
  const [menu, setMenu] = useState(false);
  const [pwd, setPwd] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menu]);

  const initials = (user?.fullName ?? '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toLocaleUpperCase('tr'))
    .join('');

  return (
    <>
      <header className="topbar">
        <NavLink to="/" className="brand">
          <Mark />
          <span>{org?.name ?? 'Toplantı odaları'}</span>
        </NavLink>
        <nav className="nav" aria-label="Ana menü">
          <NavLink to="/" end>
            <Icon name="calendar" />
            Takvim
          </NavLink>
          <NavLink to="/bos-odalar">
            <Icon name="bolt" />
            Boş odalar
          </NavLink>
          <NavLink to="/rezervasyonlarim">
            <Icon name="list" />
            Rezervasyonlarım
          </NavLink>
          {user?.role === 'admin' && (
            <NavLink to="/yonetim">
              <Icon name="gear" />
              Yönetim
            </NavLink>
          )}
        </nav>
        <div className="userbox" ref={boxRef}>
          <button className="user-btn" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu">
            <span className="avatar">{initials}</span>
            <span className="user-name">{user?.fullName}</span>
            <Icon name="chevD" size={15} />
          </button>
          {menu && (
            <div className="menu" role="menu">
              <div className="who">
                <b>{user?.fullName}</b>
                <small>
                  @{user?.username} · {user?.role === 'admin' ? 'Yönetici' : 'Kullanıcı'}
                </small>
              </div>
              <button
                role="menuitem"
                onClick={() => {
                  setMenu(false);
                  setPwd(true);
                }}
              >
                <Icon name="lock" /> Parolamı değiştir
              </button>
              <button role="menuitem" onClick={() => void logout()}>
                <Icon name="logout" /> Çıkış yap
              </button>
            </div>
          )}
        </div>
      </header>

      <main>
        <Routes>
          <Route path="/" element={<CalendarPage />} />
          <Route path="/bos-odalar" element={<AvailablePage />} />
          <Route path="/rezervasyonlarim" element={<MinePage />} />
          <Route path="/yonetim" element={user?.role === 'admin' ? <AdminLayout /> : <Navigate to="/" replace />}>
            <Route index element={<Navigate to="kullanicilar" replace />} />
            <Route path="kullanicilar" element={<UsersPage />} />
            <Route path="odalar" element={<RoomsPage />} />
            <Route path="ayarlar" element={<SettingsPage />} />
            <Route path="kayit" element={<AuditPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {pwd && <ChangePasswordDialog onClose={() => setPwd(false)} />}
    </>
  );
}
