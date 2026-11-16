import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/hanken-grotesk';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { PanelApp } from './panel/PanelApp';
import { AuthProvider } from './state/Auth';
import { ToastProvider } from './state/Toast';
import './styles.css';

// Oda kapısı ekranı oturumsuz çalışır: kullanıcı oturumu, yönlendirici ve bildirimler yüklenmez.
const isPanel = window.location.pathname === '/panel' || window.location.pathname.startsWith('/panel/');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isPanel ? (
      <PanelApp />
    ) : (
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    )}
  </StrictMode>,
);
