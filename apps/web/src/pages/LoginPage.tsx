import { useState } from 'react';
import { toApiError } from '../lib/api';
import { useAuth } from '../state/Auth';
import { Alert, Button, Field } from '../ui/controls';
import { Mark } from '../ui/Icon';

export function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(toApiError(err).message);
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <aside className="auth-art" aria-hidden="true">
        <Mark size={40} />
        <div>
          <h2>Odanı birkaç saniyede ayır.</h2>
          <p>Hangi oda ne zaman boş, tek bakışta görün; çakışma olmadan rezerve edin.</p>
        </div>
        <svg className="plan" viewBox="0 0 420 260" fill="none">
          <rect x="6" y="6" width="408" height="248" rx="18" stroke="#fff" strokeOpacity=".35" strokeWidth="2" />
          <rect x="26" y="26" width="150" height="208" rx="10" fill="#fff" fillOpacity=".92" />
          <rect x="196" y="26" width="198" height="96" rx="10" fill="var(--teal)" />
          <rect x="196" y="138" width="92" height="96" rx="10" fill="#fff" fillOpacity=".4" />
          <rect x="302" y="138" width="92" height="96" rx="10" fill="#fff" fillOpacity=".22" />
          <path d="M26 190h150" stroke="var(--cobalt)" strokeOpacity=".25" strokeWidth="2" strokeDasharray="4 6" />
        </svg>
      </aside>
      <main className="auth-form">
        <form onSubmit={submit} className="stack" noValidate>
          <div>
            <h1>Giriş yap</h1>
            <p className="muted">Kullanıcı adınız ve parolanızla devam edin.</p>
          </div>
          {error && <Alert>{error}</Alert>}
          <Field label="Kullanıcı adı">
            {(id) => <input id={id} type="text" autoComplete="username" autoCapitalize="none" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} required />}
          </Field>
          <Field label="Parola">
            {(id) => <input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
          </Field>
          <Button variant="primary" type="submit" busy={busy} disabled={!username || !password}>
            Giriş yap
          </Button>
          <p className="field-msg">Parolanızı unuttuysanız yöneticinizden sıfırlamasını isteyin.</p>
        </form>
      </main>
    </div>
  );
}
