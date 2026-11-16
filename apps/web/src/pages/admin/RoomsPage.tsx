import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { ApiError, api, toApiError, type Building, type Closure, type Room } from '../../lib/api';
import { COPY_FAILED_HINT, copyText } from '../../lib/clipboard';
import { useLoad } from '../../lib/hooks';
import { dateAt, fmtDateShort, floorToMinute, hmOf, ymdOf } from '../../lib/tz';
import { useAuth } from '../../state/Auth';
import { useToast } from '../../state/Toast';
import { Alert, Badge, Button, Check, Confirm, Empty, Field, Spinner, Switch, TimeField } from '../../ui/controls';
import { Icon } from '../../ui/Icon';
import { Modal } from '../../ui/Modal';

type Dialog =
  | { kind: 'building'; building?: Building }
  | { kind: 'room'; room?: Room }
  | { kind: 'closures'; room: Room }
  | { kind: 'delete-building'; building: Building }
  | { kind: 'delete-room'; room: Room };

export function RoomsPage() {
  const data = useLoad(async () => {
    const [b, r] = await Promise.all([api.buildings(), api.rooms({ includeInactive: true })]);
    return { buildings: b.buildings, rooms: r.rooms };
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const buildings = data.data?.buildings ?? [];
  const current = buildings.find((b) => b.id === selected) ?? buildings[0];
  const rooms = (data.data?.rooms ?? []).filter((r) => r.buildingId === current?.id);
  const reload = () => void data.reload(true);

  if (data.loading && !data.data) return <Spinner />;

  return (
    <>
      <div className="split">
        <aside className="panel side">
          <div className="side-head">
            <b>Binalar</b>
            <Button small icon="plus" onClick={() => setDialog({ kind: 'building' })}>
              Ekle
            </Button>
          </div>
          {buildings.length === 0 ? (
            <p className="muted" style={{ padding: 16 }}>
              Önce bir bina ekleyin.
            </p>
          ) : (
            <ul className="side-list">
              {buildings.map((b) => (
                <li key={b.id}>
                  <button className={b.id === current?.id ? 'active' : ''} onClick={() => setSelected(b.id)}>
                    <Icon name="building" />
                    <span>{b.name}</span>
                    <small>{b.roomCount} oda</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section>
          {!current ? (
            <div className="panel">
              <Empty title="Henüz bina yok" action={<Button variant="primary" icon="plus" onClick={() => setDialog({ kind: 'building' })}>Bina ekle</Button>}>
                Odaları bir binanın altında tanımlarsınız.
              </Empty>
            </div>
          ) : (
            <>
              <div className="actions" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                <div>
                  <h2 style={{ fontSize: 22 }}>{current.name}</h2>
                  {current.description && <p className="muted">{current.description}</p>}
                </div>
                <div className="actions">
                  <Button small icon="edit" onClick={() => setDialog({ kind: 'building', building: current })}>
                    Binayı düzenle
                  </Button>
                  <Button small icon="trash" onClick={() => setDialog({ kind: 'delete-building', building: current })}>
                    Sil
                  </Button>
                  <Button variant="primary" icon="plus" onClick={() => setDialog({ kind: 'room' })}>
                    Oda ekle
                  </Button>
                </div>
              </div>
              <div className="panel table-wrap">
                {rooms.length === 0 ? (
                  <Empty title="Bu binada oda yok">“Oda ekle” ile ilk odayı tanımlayın.</Empty>
                ) : (
                  <table className="t">
                    <thead>
                      <tr>
                        <th>Oda</th>
                        <th className="right">Kapasite</th>
                        <th>Olanaklar</th>
                        <th>Durum</th>
                        <th>
                  <span className="sr-only">İşlemler</span>
                </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rooms.map((r) => (
                        <tr key={r.id} className={r.isActive ? '' : 'dim'}>
                          <td>
                            <b>{r.name}</b>
                            {r.floorLabel && <div className="muted">{r.floorLabel}</div>}
                          </td>
                          <td className="right num">{r.capacity}</td>
                          <td>
                            <div className="mini-chips">
                              {r.features.map((f) => (
                                <span key={f}>{f}</span>
                              ))}
                            </div>
                          </td>
                          <td>{r.isActive ? <Badge tone="teal">Aktif</Badge> : <Badge tone="coral">Pasif</Badge>}</td>
                          <td className="right">
                            <div className="actions" style={{ justifyContent: 'flex-end' }}>
                              <Button small icon="clock" onClick={() => setDialog({ kind: 'closures', room: r })}>
                                Kapatmalar
                              </Button>
                              <Button small icon="edit" onClick={() => setDialog({ kind: 'room', room: r })}>
                                Düzenle
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}
        </section>
      </div>

      {dialog?.kind === 'building' && (
        <BuildingDialog
          {...(dialog.building ? { building: dialog.building } : {})}
          onClose={() => setDialog(null)}
          onSaved={(b) => {
            setSelected(b.id);
            setDialog(null);
            reload();
          }}
        />
      )}
      {dialog?.kind === 'room' && current && (
        <RoomDialog
          {...(dialog.room ? { room: dialog.room } : {})}
          buildings={buildings}
          defaultBuildingId={current.id}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            reload();
          }}
          onDelete={dialog.room ? () => setDialog({ kind: 'delete-room', room: dialog.room! }) : undefined}
          onPanelChanged={reload}
        />
      )}
      {dialog?.kind === 'closures' && <ClosuresDialog room={dialog.room} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete-building' && (
        <DeleteDialog
          title={`“${dialog.building.name}” silinsin mi?`}
          run={() => api.deleteBuilding(dialog.building.id)}
          onClose={() => setDialog(null)}
          onDone={() => {
            setSelected(null);
            setDialog(null);
            reload();
          }}
        >
          Bina kalıcı olarak silinir. İçinde oda varsa silinemez.
        </DeleteDialog>
      )}
      {dialog?.kind === 'delete-room' && (
        <DeleteDialog
          title={`“${dialog.room.name}” silinsin mi?`}
          run={() => api.deleteRoom(dialog.room.id)}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            reload();
          }}
        >
          Rezervasyon geçmişi olan oda silinemez; bunun yerine odayı pasif yapabilirsiniz.
        </DeleteDialog>
      )}
    </>
  );
}

function DeleteDialog({ title, children, run, onClose, onDone }: { title: string; children: React.ReactNode; run: () => Promise<void>; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Confirm
      title={title}
      confirmLabel="Sil"
      danger
      busy={busy}
      onClose={onClose}
      onConfirm={async () => {
        setBusy(true);
        setError(null);
        try {
          await run();
          toast.ok('Silindi.');
          onDone();
        } catch (e) {
          setError(toApiError(e).message);
          setBusy(false);
        }
      }}
    >
      <div className="stack">
        <p>{children}</p>
        {error && <Alert>{error}</Alert>}
      </div>
    </Confirm>
  );
}

function BuildingDialog({ building, onClose, onSaved }: { building?: Building; onClose: () => void; onSaved: (b: Building) => void }) {
  const toast = useToast();
  const [name, setName] = useState(building?.name ?? '');
  const [description, setDescription] = useState(building?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Bina adı girin.');
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), description: description.trim() || null };
      const res = building ? await api.updateBuilding(building.id, body) : await api.createBuilding(body);
      toast.ok(building ? 'Bina güncellendi.' : 'Bina eklendi.');
      onSaved(res.building);
    } catch (err) {
      setError(toApiError(err).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={building ? 'Binayı düzenle' : 'Bina ekle'}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" type="submit" form="b-form" busy={busy}>
            Kaydet
          </Button>
        </>
      }
    >
      <form id="b-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <Field label="Bina adı">{(id) => <input id={id} type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
        <Field label="Açıklama (isteğe bağlı)">{(id) => <input id={id} type="text" value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      </form>
    </Modal>
  );
}

function RoomDialog({ room, buildings, defaultBuildingId, onClose, onSaved, onDelete, onPanelChanged }: { room?: Room; buildings: Building[]; defaultBuildingId: string; onClose: () => void; onSaved: () => void; onDelete: (() => void) | undefined; onPanelChanged: () => void }) {
  const toast = useToast();
  const [buildingId, setBuildingId] = useState(room?.buildingId ?? defaultBuildingId);
  const [name, setName] = useState(room?.name ?? '');
  const [floor, setFloor] = useState(room?.floorLabel ?? '');
  const [capacity, setCapacity] = useState(room ? String(room.capacity) : '');
  const [description, setDescription] = useState(room?.description ?? '');
  const [features, setFeatures] = useState((room?.features ?? []).join(', '));
  const [isActive, setIsActive] = useState(room?.isActive ?? true);
  const [panelTitle, setPanelTitle] = useState<'default' | 'show' | 'hide'>(room?.panelShowTitle === true ? 'show' : room?.panelShowTitle === false ? 'hide' : 'default');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const capErr = !/^\d+$/.test(capacity) || Number(capacity) < 1 ? 'Kapasite en az 1 olmalı.' : undefined;
  const nameErr = !name.trim() ? 'Oda adı girin.' : undefined;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (capErr || nameErr) return;
    setBusy(true);
    setError(null);
    const body = {
      buildingId,
      name: name.trim(),
      floorLabel: floor.trim() || null,
      capacity: Number(capacity),
      description: description.trim() || null,
      features: features.split(',').map((f) => f.trim()).filter(Boolean),
      isActive,
      panelShowTitle: panelTitle === 'default' ? null : panelTitle === 'show',
    };
    try {
      if (room) await api.updateRoom(room.id, body);
      else await api.createRoom(body);
      toast.ok(room ? 'Oda güncellendi.' : 'Oda eklendi.');
      onSaved();
    } catch (err) {
      setError(toApiError(err).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={room ? 'Odayı düzenle' : 'Oda ekle'}
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <Button variant="quiet" icon="trash" onClick={onDelete} style={{ marginRight: 'auto' }}>
              Sil
            </Button>
          )}
          <Button variant="quiet" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" type="submit" form="r-form" busy={busy}>
            Kaydet
          </Button>
        </>
      }
    >
      <form id="r-form" className="stack" onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        <div className="grid-2">
          <Field label="Oda adı" error={tried ? nameErr : undefined}>
            {(id) => <input id={id} type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!room} />}
          </Field>
          <Field label="Bina">
            {(id) => (
              <select id={id} value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
                {buildings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="grid-2">
          <Field label="Kat (isteğe bağlı)">{(id) => <input id={id} type="text" value={floor} onChange={(e) => setFloor(e.target.value)} placeholder="Örn. 2. Kat" />}</Field>
          <Field label="Kapasite (kişi)" error={tried ? capErr : undefined}>
            {(id) => <input id={id} type="text" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value.trim())} />}
          </Field>
        </div>
        <Field label="Olanaklar" hint="Virgülle ayırın. Örn. Ekran, Kamera, Beyaz tahta">
          {(id) => <input id={id} type="text" value={features} onChange={(e) => setFeatures(e.target.value)} />}
        </Field>
        <Field label="Açıklama (isteğe bağlı)">{(id) => <input id={id} type="text" value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
        <Field label="Kapı ekranında toplantı başlığı" hint="“Kurum ayarı” seçeneği Ayarlar sayfasındaki değeri kullanır. Gizli toplantıların başlığı hiçbir zaman gösterilmez.">
          {(id) => (
            <select id={id} value={panelTitle} onChange={(e) => setPanelTitle(e.target.value as typeof panelTitle)}>
              <option value="default">Kurum ayarı</option>
              <option value="show">Göster</option>
              <option value="hide">Gizle</option>
            </select>
          )}
        </Field>
        <Switch checked={isActive} onChange={setIsActive} label="Oda kullanıma açık" hint="Kapalıyken yeni rezervasyon alınmaz ve kullanıcılar odayı listede görmez. Mevcut rezervasyonlar korunur." />
      </form>
      {room ? <PanelSection room={room} onChanged={onPanelChanged} /> : <p className="field-msg" style={{ marginTop: 12 }}>Oda kaydedildikten sonra “Odayı düzenle” penceresinden kapı ekranı bağlantısı oluşturabilirsiniz.</p>}
    </Modal>
  );
}

function ClosuresDialog({ room, onClose }: { room: Room; onClose: () => void }) {
  const { tz } = useAuth();
  const toast = useToast();
  const list = useLoad(() => api.roomClosures(room.id), [room.id]);
  const nowD = floorToMinute(new Date());
  const [sd, setSd] = useState(ymdOf(nowD, tz));
  const [st, setSt] = useState(hmOf(nowD, tz));
  const [openEnded, setOpenEnded] = useState(false);
  const [ed, setEd] = useState(ymdOf(new Date(nowD.getTime() + 86_400_000), tz));
  const [et, setEt] = useState('18:00');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [lastRoom, setLastRoom] = useState(room.id);
  useEffect(() => setLastRoom(room.id), [room.id]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createClosure(room.id, {
        startsAt: dateAt(sd, st, tz).toISOString(),
        endsAt: openEnded ? null : dateAt(ed, et, tz).toISOString(),
        reason: reason.trim() || null,
      });
      toast.ok('Oda kullanıma kapatıldı.');
      setReason('');
      void list.reload(true);
    } catch (err) {
      setError(toApiError(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (c: Closure) => {
    try {
      await api.deleteClosure(room.id, c.id);
      toast.ok('Kapatma kaldırıldı.');
      void list.reload(true);
    } catch (err) {
      toast.err(toApiError(err).message);
    }
  };
  const fmt = (iso: string) => `${fmtDateShort(ymdOf(new Date(iso), tz))} ${hmOf(new Date(iso), tz)}`;
  const conflicts = error?.code === 'ROOM_HAS_RESERVATIONS' && Array.isArray(error.details) ? (error.details as { id: string; title: string; startsAt: string; endsAt: string }[]) : [];

  return (
    <Modal title={`${room.name}: kullanıma kapatma`} subtitle="Bakım gibi nedenlerle odayı belirli bir aralıkta rezervasyona kapatın." size="lg" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Kapat</Button>}>
      <div className="stack" data-room={lastRoom}>
        {list.loading && !list.data ? (
          <Spinner />
        ) : (list.data?.closures ?? []).length === 0 ? (
          <p className="muted">Planlanmış veya süren bir kapatma yok.</p>
        ) : (
          <ul className="closure-list">
            {list.data!.closures.map((c) => (
              <li key={c.id}>
                <div>
                  <b>
                    {fmt(c.startsAt)} → {c.endsAt ? fmt(c.endsAt) : 'süresiz'}
                  </b>
                  {c.reason && <div className="muted">{c.reason}</div>}
                </div>
                <Button small icon="trash" onClick={() => void remove(c)}>
                  Kaldır
                </Button>
              </li>
            ))}
          </ul>
        )}

        <form className="stack closure-form" onSubmit={add}>
          <b>Yeni kapatma</b>
          {error && (
            <Alert>
              {error.message}
              {conflicts.length > 0 && (
                <ul>
                  {conflicts.map((c) => (
                    <li key={c.id}>
                      {fmt(c.startsAt)} · {c.title}
                    </li>
                  ))}
                </ul>
              )}
            </Alert>
          )}
          <div className="grid-2">
            <Field label="Başlangıç tarihi">{(id) => <input id={id} type="date" value={sd} onChange={(e) => setSd(e.target.value)} required />}</Field>
            <Field label="Başlangıç saati">{(id) => <TimeField id={id} value={st} onChange={setSt} />}</Field>
          </div>
          <Check checked={openEnded} onChange={setOpenEnded} label="Süresiz" hint="Kapatmayı kaldırana kadar oda rezervasyona kapalı kalır." />
          {!openEnded && (
            <div className="grid-2">
              <Field label="Bitiş tarihi">{(id) => <input id={id} type="date" value={ed} onChange={(e) => setEd(e.target.value)} required />}</Field>
              <Field label="Bitiş saati">{(id) => <TimeField id={id} value={et} onChange={setEt} />}</Field>
            </div>
          )}
          <Field label="Neden (isteğe bağlı)">{(id) => <input id={id} type="text" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Örn. Bakım" />}</Field>
          <div>
            <Button variant="primary" type="submit" busy={busy} disabled={!st || (!openEnded && !et) || !sd || (!openEnded && !ed)}>
              Odayı kapat
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

/** Oda kapısındaki tablet için erişim bağlantısı: etkinleştir / yenile / devre dışı bırak. */
function PanelSection({ room, onChanged }: { room: Room; onChanged: () => void }) {
  const { tz } = useAuth();
  const toast = useToast();
  const [enabled, setEnabled] = useState(room.panelEnabled);
  const [created, setCreated] = useState(room.panelTokenCreatedAt);
  const [confirm, setConfirm] = useState<'rotate' | 'revoke' | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    try {
      const r = await api.createPanelToken(room.id);
      setEnabled(true);
      setCreated(r.createdAt);
      setLink(`${window.location.origin}/panel#${r.token}`);
      setConfirm(null);
      onChanged();
    } catch (e) {
      toast.err(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    setBusy(true);
    try {
      await api.revokePanelToken(room.id);
      setEnabled(false);
      setCreated(null);
      setConfirm(null);
      toast.ok('Kapı ekranı devre dışı bırakıldı.');
      onChanged();
    } catch (e) {
      toast.err(toApiError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel-section" aria-labelledby="panel-sec">
      <div>
        <h3 id="panel-sec">Kapı ekranı</h3>
        <p className="field-msg">
          {enabled
            ? `Etkin${created ? ` · bağlantı ${fmtDateShort(ymdOf(new Date(created), tz))} ${hmOf(new Date(created), tz)} tarihinde oluşturuldu` : ''}`
            : 'Kapalı. Oda kapısındaki tablette odanın durumunu gösterir; oturum açmadan, yalnızca bu odaya özel bağlantıyla çalışır.'}
        </p>
      </div>
      <div className="actions">
        {enabled ? (
          <>
            <Button small icon="edit" onClick={() => setConfirm('rotate')}>
              Bağlantıyı yenile
            </Button>
            <Button small variant="quiet" onClick={() => setConfirm('revoke')}>
              Devre dışı bırak
            </Button>
          </>
        ) : (
          <Button small variant="primary" icon="plus" busy={busy} onClick={() => void create()}>
            Bağlantı oluştur
          </Button>
        )}
      </div>
      {confirm === 'rotate' && (
        <Confirm title="Bağlantı yenilensin mi?" confirmLabel="Yeni bağlantı oluştur" danger busy={busy} onConfirm={() => void create()} onClose={() => setConfirm(null)}>
          Eski bağlantı hemen geçersiz olur; tablet yeni bağlantıyla yeniden eşleştirilmelidir.
        </Confirm>
      )}
      {confirm === 'revoke' && (
        <Confirm title="Kapı ekranı devre dışı bırakılsın mı?" confirmLabel="Devre dışı bırak" danger busy={busy} onConfirm={() => void revoke()} onClose={() => setConfirm(null)}>
          Tablet bu odanın durumunu göstermeyi bırakır.
        </Confirm>
      )}
      {link && <PanelLinkDialog room={room} link={link} onClose={() => setLink(null)} />}
    </section>
  );
}

function PanelLinkDialog({ room, link, onClose }: { room: Room; link: string; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(link, { margin: 1, width: 260, errorCorrectionLevel: 'M', color: { dark: '#131e29', light: '#ffffff' } })
      .then((u) => alive && setQr(u))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [link]);
  const [copyFailed, setCopyFailed] = useState(false);
  const copy = async () => {
    const ok = await copyText(link);
    setCopied(ok);
    setCopyFailed(!ok);
  };
  return (
    <Modal title={`${room.name}: kapı ekranı bağlantısı`} subtitle="Bu bağlantı yalnızca şimdi gösterilir." onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Tamam</Button>}>
      <div className="stack">
        <div className="qr-row">
          {qr ? <img src={qr} width={200} height={200} alt={`${room.name} kapı ekranı bağlantısının QR kodu`} /> : <Spinner label="QR hazırlanıyor…" />}
          <ol className="qr-steps">
            <li>Tablette tarayıcıyı açın ve QR kodu okutun ya da bağlantıyı yazın/yapıştırın.</li>
            <li>Ekran açılınca bağlantı adres çubuğundan silinir ve tablette saklanır; bir daha açmanız gerekmez.</li>
            <li>Tarayıcıyı tam ekran (kiosk) moduna alın.</li>
          </ol>
        </div>
        <div className="copy-box" style={{ fontSize: 13, wordBreak: 'break-all', letterSpacing: 0 }}>
          <span data-testid="panel-link" style={{ userSelect: 'all' }}>{link}</span>
          <Button small icon={copied ? 'check' : 'copy'} onClick={() => void copy()}>
            {copied ? 'Kopyalandı' : 'Kopyala'}
          </Button>
        </div>
        {copyFailed && <Alert tone="warn">{COPY_FAILED_HINT}</Alert>}
        <Alert tone="warn">Bağlantıya sahip olan herkes bu odanın durumunu görebilir. Bağlantıyı yalnızca tablete iletin; kaybolursa yenileyin.</Alert>
      </div>
    </Modal>
  );
}
