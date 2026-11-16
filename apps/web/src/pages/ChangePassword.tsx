import { useState } from 'react';
import { api, toApiError } from '../lib/api';
import { useAuth } from '../state/Auth';
import { useToast } from '../state/Toast';
import { Alert, Button, Field } from '../ui/controls';
import { Mark } from '../ui/Icon';
import { Modal } from '../ui/Modal';

function PasswordForm({ onDone, forced }: { onDone: () => void; forced?: boolean }) {
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem = next.length > 0 && next.length < 8 ? 'Parola en az 8 karakter olmalı.' : again && next !== again ? 'Parolalar eşleşmiyor.' : undefined;
  const ready = cur && next.length >= 8 && next === again;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(cur, next);
      toast.ok('Parolanız değiştirildi.');
      onDone();
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form id="pwd-form" className="stack" onSubmit={submit} noValidate>
      {error && <Alert>{error}</Alert>}
      <Field label={forced ? 'Geçici parola' : 'Mevcut parola'}>
        {(id) => <input id={id} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} autoFocus />}
      </Field>
      <Field label="Yeni parola" hint="En az 8 karakter.">
        {(id) => <input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
      </Field>
      <Field label="Yeni parola (tekrar)" error={problem}>
        {(id) => <input id={id} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}
      </Field>
      {forced && (
        <Button variant="primary" type="submit" busy={busy} disabled={!ready}>
          Parolayı kaydet ve devam et
        </Button>
      )}
    </form>
  );
}

export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title="Parolamı değiştir"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" type="submit" form="pwd-form">
            Kaydet
          </Button>
        </>
      }
    >
      <PasswordForm onDone={onClose} />
    </Modal>
  );
}

/** Yönetici parolayı sıfırladıysa kullanıcı, devam etmeden önce yeni bir parola belirler. */
export function ForcePasswordPage() {
  const { refreshUser, logout, user } = useAuth();
  return (
    <main className="auth-form" style={{ minHeight: '100dvh' }}>
      <div style={{ width: 'min(380px,100%)' }} className="stack">
        <Mark size={36} />
        <div>
          <h1 style={{ fontSize: 28 }}>Yeni parola belirleyin</h1>
          <p className="muted">Merhaba {user?.fullName}. Güvenliğiniz için devam etmeden önce parolanızı değiştirmeniz gerekiyor.</p>
        </div>
        <PasswordForm forced onDone={() => void refreshUser()} />
        <Button variant="quiet" onClick={() => void logout()}>
          Çıkış yap
        </Button>
      </div>
    </main>
  );
}
