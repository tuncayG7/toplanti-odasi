import { NavLink, Outlet } from 'react-router-dom';

export function AdminLayout() {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Yönetim</h1>
          <p>Kullanıcıları, odaları ve gizlilik ayarlarını buradan yönetin.</p>
        </div>
      </div>
      <nav className="tabs" aria-label="Yönetim">
        <NavLink to="kullanicilar">Kullanıcılar</NavLink>
        <NavLink to="odalar">Binalar ve odalar</NavLink>
        <NavLink to="ayarlar">Ayarlar</NavLink>
        <NavLink to="kayit">İşlem kaydı</NavLink>
      </nav>
      <Outlet />
    </div>
  );
}
