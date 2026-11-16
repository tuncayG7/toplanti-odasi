import { useState } from 'react';
import { api, toApiError, type AdminUser, type Role } from '../../lib/api';
import { COPY_FAILED_HINT, copyText } from '../../lib/clipboard';
import { useLoad } from '../../lib/hooks';
import { useAuth } from '../../state/Auth';
import { useToast } from '../../state/Toast';
import { Alert, Badge, Button, Check, Confirm, Empty, Field, Spinner } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';

type Dialog =
  | { kind: 'create' }
  | { kind: 'edit'; user: AdminUser }
  | { kind: 'reset'; user: AdminUser }
  | { kind: 'deactivate'; user: AdminUser }
  | { kind: 'temp'; name: string; password: string };

export function UsersPage() {
  const { user: me } = useAuth();
  const toast = useToast();
  const list = useLoad(() => api.users(), []);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const users = list.data?.users ?? [];

  const reactivate = async (u: AdminUser) => {
    try {
      await api.updateUser(u.id, { isActive: true });
      toast.ok(`${u.fullName} yeniden etkinleştirildi.`);
      void list.reload(true);
    } catch (e) {
      toast.err(toApiError(e).message);
    }
  };

  return (
    <>
      <div className="actions" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
        <p className="muted">{users.length} kullanıcı</p>
        <Button variant="primary" icon="plus" onClick={() => setDialog({ kind: 'create' })}>
          Kullanıcı ekle
        </Button>
      </div>
      <div className="panel table-wrap">
        {list.loading && !list.data ? (
          <Spinner />
        ) : users.length === 0 ? (
          <Empty title="Kullanıcı yok" />
        ) : (
          <table className="t">
            <thead>
              <tr>
                <th>Kullanıcı</th>
                <th>Rol</th>
                <th>Durum</th>
                <th className="right">Aktif rezervasyon</th>
                <th>
                  <span className="sr-only">İşlemler</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.isActive ? '' : 'dim'}>
                  <td>
                    <b>{u.fullName}</b>
                    <div className="muted">@{u.username}</div>
                  </td>
                  <td>{u.role === 'admin' ? <Badge tone="cobalt">Yönetici</Badge> : <Badge>Kullanıcı</Badge>}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {u.isActive ? <Badge tone="teal">Aktif</Badge> : <Badge tone="coral">Pasif</Badge>}
                      {u.mustChangePassword && <Badge tone="amber">Parola değişimi bekliyor</Badge>}
                    </div>
                  </td>
                  <td className="right num">{u.upcomingReservations}</td>
                  <td className="right">
                    <div className="actions" style={{ justifyContent: 'flex-end' }}>
                      <Button small icon="edit" onClick={() => setDialog({ kind: 'edit', user: u })}>
                        Düzenle
                      </Button>
                      <Button small icon="lock" onClick={() => setDialog({ kind: 'reset', user: u })}>
                        Parola sıfırla
                      </Button>
                      {u.id !== me?.id &&
                        (u.isActive ? (
                          <Button small variant="quiet" onClick={() => setDialog({ kind: 'deactivate', user: u })}>
                            Pasifleştir
                          </Button>
                        ) : (
                          <Button small variant="quiet" onClick={() => void reactivate(u)}>
                            Etkinleştir
                          </Button>
                        ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {dialog?.kind === 'create' && (
        <UserDialog
          onClose={() => setDialog(null)}
          onSaved={(temp, name) => {
            void list.reload(true);
            setDialog(temp ? { kind: 'temp', name, password: temp } : null);
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <UserDialog
          user={dialog.user}
          isSelf={dialog.user.id === me?.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            void list.reload(true);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'reset' && (
        <ResetDialog
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={(pw) => {
            void list.reload(true);
            if (pw) setDialog({ kind: 'temp', name: dialog.user.fullName, password: pw });
            else {
              toast.ok(`${dialog.user.fullName} için yeni parola belirlendi. İlk girişte değiştirmesi istenecek.`);
              setDialog(null);
            }
          }}
        />
      )}
      {dialog?.kind === 'deactivate' && (
        <DeactivateDialog
          user={dialog.user}
          onClose={() => setDialog(null)}
          onDone={() => {
            void list.reload(true);
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === 'temp' && <TempPasswordDialog name={dialog.name} password={dialog.password} onClose={() => setDialog(null)} />}
    </>
  );
}

function UserDialog({ user, isSelf, onClose, onSaved }: { user?: AdminUser; isSelf?: boolean; onClose: () => void; onSaved: (tempPassword: string | undefined, name: string) => void }) {
  const toast = useToast();
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'user');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const errs = {
    fullName: !fullName.trim() ? 'Ad soyad girin.' : undefined,
    username: !/^[A-Za-z0-9._-]{3,50}$/.test(username.trim()) ? 'En az 3 karakter; harf, rakam, nokta, alt çizgi ve tire kullanılabilir.' : undefined,
    password: password && password.length < 8 ? 'Parola en az 8 karakter olmalı.' : undefined,
  };
  const invalid = Object.values(errs).some(Boolean);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await api.updateUser(user.id, {
          ...(fullName.trim() !== user.fullName ? { fullName: fullName.trim() } : {}),
          ...(username.trim() !== user.username ? { username: username.trim() } : {}),
          ...(role !== user.role ? { role } : {}),
        });
        toast.ok('Kullanıcı güncellendi.');
        onSaved(undefined, fullName);
      } else {
        const res = await api.createUser({ username: username.trim(), fullName: fullName.trim(), role, ...(password ? { password } : {}) });
        toast.ok('Kullanıcı eklendi.');
        onSaved(res.temporaryPassword, res.user.fullName);
      }
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={user ? 'Kullanıcıyı düzenle' : 'Kullanıcı ekle'}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" type="submit" form="user-form" busy={busy}>
            Kaydet
          </Button>
        </>
      }
    >
      <form id="user-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Ad soyad" error={tried ? errs.fullName : undefined}>
          {(id) => <input id={id} type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus />}
        </Field>
        <Field label="Kullanıcı adı" error={tried ? errs.username : undefined} hint="Girişte kullanılır; büyük/küçük harf fark etmez.">
          {(id) => <input id={id} type="text" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} />}
        </Field>
        <Field label="Rol" hint={isSelf ? 'Kendi yönetici yetkinizi buradan kaldıramazsınız.' : undefined}>
          {(id) => (
            <select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isSelf}>
              <option value="user">Kullanıcı</option>
              <option value="admin">Yönetici</option>
            </select>
          )}
        </Field>
        {!user && (
          <Field label="Parola (isteğe bağlı)" error={tried ? errs.password : undefined} hint="Boş bırakırsanız geçici bir parola üretilir. Kullanıcı ilk girişte kendi parolasını belirler.">
            {(id) => <input id={id} type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
        )}
      </form>
    </Modal>
  );
}

function ResetDialog({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: (tempPassword: string | undefined) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const tooShort = password.length > 0 && password.length < 8;
  return (
    <Modal
      title="Parola sıfırlansın mı?"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={async () => {
              if (tooShort) {
                setTried(true);
                return;
              }
              setBusy(true);
              try {
                const res = await api.resetPassword(user.id, password || undefined);
                onDone(res.temporaryPassword);
              } catch (e) {
                toast.err(toApiError(e).message);
                onClose();
              }
            }}
          >
            {password ? 'Parolayı belirle' : 'Geçici parola üret'}
          </Button>
        </>
      }
    >
      <p style={{ marginBottom: 14 }}>
        {user.fullName} için parola sıfırlanacak. Kullanıcının açık oturumları kapanır ve bir sonraki girişte parolasını değiştirmesi istenir.
      </p>
      <Field
        label="Yeni parola (isteğe bağlı)"
        error={tried && tooShort ? 'Parola en az 8 karakter olmalı.' : undefined}
        hint="Boş bırakırsanız geçici bir parola üretilir. Kendiniz yazarsanız kullanıcıya güvenli bir yolla iletin."
      >
        {(id) => <input id={id} type="text" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />}
      </Field>
    </Modal>
  );
}

function DeactivateDialog({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [release, setRelease] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Confirm
      title={`${user.fullName} pasifleştirilsin mi?`}
      confirmLabel="Pasifleştir"
      danger
      busy={busy}
      onClose={onClose}
      onConfirm={async () => {
        setBusy(true);
        try {
          const res = await api.updateUser(user.id, { isActive: false, cancelFutureReservations: release && user.upcomingReservations > 0 });
          const { cancelled, ended } = res.released;
          toast.ok(cancelled + ended > 0 ? `Kullanıcı pasifleştirildi; ${cancelled} rezervasyon iptal edildi, ${ended} toplantı bitirildi.` : 'Kullanıcı pasifleştirildi.');
          onDone();
        } catch (e) {
          toast.err(toApiError(e).message);
          onClose();
        }
      }}
    >
      <div className="stack">
        <p>Kullanıcı artık giriş yapamaz ve açık oturumları kapanır.</p>
        {user.upcomingReservations > 0 ? (
          <Check
            checked={release}
            onChange={setRelease}
            label={`${user.upcomingReservations} aktif rezervasyonunu da kaldır`}
            hint="Başlamamış rezervasyonlar iptal edilir, devam eden toplantı bitirilir; odalar hemen boşalır. İşaretlemezseniz rezervasyonlar odayı tutmaya devam eder."
          />
        ) : (
          <p className="muted">Bu kullanıcının aktif rezervasyonu yok.</p>
        )}
      </div>
    </Confirm>
  );
}

export function TempPasswordDialog({ name, password, onClose }: { name: string; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = async () => {
    const ok = await copyText(password);
    setCopied(ok);
    setCopyFailed(!ok);
  };
  return (
    <Modal
      title="Geçici parola"
      size="sm"
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          Tamam
        </Button>
      }
    >
      <div className="stack">
        <p>
          <b>{name}</b> için geçici parola aşağıdadır. Bu pencere kapanınca tekrar gösterilemez; kullanıcıya güvenli bir yolla iletin.
        </p>
        <div className="copy-box">
          <span data-testid="temp-password" style={{ userSelect: 'all' }}>{password}</span>
          <Button small icon={copied ? 'check' : 'copy'} onClick={() => void copy()}>
            {copied ? 'Kopyalandı' : 'Kopyala'}
          </Button>
        </div>
        {copyFailed && <Alert tone="warn">{COPY_FAILED_HINT}</Alert>}
        <p className="field-msg" style={{ display: 'flex', gap: 6 }}>
          <Icon name="lock" size={14} /> Kullanıcı ilk girişte kendi parolasını belirlemek zorundadır.
        </p>
      </div>
    </Modal>
  );
}
