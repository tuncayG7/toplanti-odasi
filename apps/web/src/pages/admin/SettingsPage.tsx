import { useMemo, useState } from 'react';
import { api, toApiError } from '../../lib/api';
import { timeZoneList } from '../../lib/tz';
import { useAuth } from '../../state/Auth';
import { useToast } from '../../state/Toast';
import { Alert, Button, Field, Switch } from '../../ui/controls';

export function SettingsPage() {
  const { org, refreshOrg } = useAuth();
  const toast = useToast();
  const zones = useMemo(() => timeZoneList(), []);
  const [name, setName] = useState(org?.name ?? '');
  const [timezone, setTimezone] = useState(org?.timezone ?? 'Europe/Istanbul');
  const [limited, setLimited] = useState(org?.maxBookingMinutes != null);
  const [maxMinutes, setMaxMinutes] = useState(String(org?.maxBookingMinutes ?? 240));
  const [titles, setTitles] = useState(org?.showTitlesToEveryone ?? true);
  const [owners, setOwners] = useState(org?.showOwnersToEveryone ?? true);
  const [panelTitles, setPanelTitles] = useState(org?.panelShowTitles ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!org) return null;
  const maxNum = Number(maxMinutes);
  const maxErr = limited && (!/^\d+$/.test(maxMinutes) || maxNum < 5 || maxNum > 10080) ? '5 ile 10080 (7 gün) dakika arasında bir değer girin.' : undefined;
  const tzErr = !zones.includes(timezone) ? 'Listeden geçerli bir saat dilimi seçin (ör. Europe/Istanbul).' : undefined;
  const dirty =
    name.trim() !== org.name ||
    timezone !== org.timezone ||
    (limited ? maxNum : null) !== org.maxBookingMinutes ||
    titles !== org.showTitlesToEveryone ||
    owners !== org.showOwnersToEveryone ||
    panelTitles !== org.panelShowTitles;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (maxErr || tzErr || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.updateOrganization({
        name: name.trim(),
        timezone,
        maxBookingMinutes: limited ? maxNum : null,
        showTitlesToEveryone: titles,
        showOwnersToEveryone: owners,
        panelShowTitles: panelTitles,
      });
      await refreshOrg();
      toast.ok('Ayarlar kaydedildi.');
    } catch (err) {
      setError(toApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="settings" noValidate>
      {error && <Alert>{error}</Alert>}

      <section className="panel pad">
        <h2>Genel</h2>
        <div className="stack">
          <Field label="Kurum adı" error={!name.trim() ? 'Kurum adı boş olamaz.' : undefined}>
            {(id) => <input id={id} type="text" value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <Field label="Saat dilimi" error={tzErr} hint="Takvimdeki saatler ve gün sınırları bu saat dilimine göre gösterilir.">
            {(id) => (
              <>
                <input id={id} type="text" list="tz-list" value={timezone} onChange={(e) => setTimezone(e.target.value)} autoCapitalize="none" />
                <datalist id="tz-list">
                  {zones.map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <div>
            <Switch checked={limited} onChange={setLimited} label="Rezervasyon süresini sınırla" hint="Kapalıyken süre sınırı yoktur (teknik üst sınır 7 gündür)." />
            {limited && (
              <div style={{ maxWidth: 220 }}>
                <Field label="En uzun süre (dakika)" error={maxErr}>
                  {(id) => <input id={id} type="text" inputMode="numeric" value={maxMinutes} onChange={(e) => setMaxMinutes(e.target.value.trim())} />}
                </Field>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="panel pad">
        <h2>Gizlilik</h2>
        <p className="muted" style={{ margin: '4px 0 6px' }}>
          Rezervasyon sahibi ve yöneticiler her zaman tüm bilgileri görür. Aşağıdaki ayarlar <b>diğer kullanıcılar</b> için geçerlidir. Gizlenen bilgi sunucudan hiç gönderilmez.
        </p>
        <Switch checked={titles} onChange={setTitles} label="Toplantı başlıklarını herkese göster" hint="Kapalıyken başkaları takvimde başlık yerine “Dolu” görür." />
        <Switch checked={owners} onChange={setOwners} label="Rezervasyon sahibinin adını herkese göster" hint="Kapalıyken başkaları kimin rezerve ettiğini göremez." />
        <Switch checked={panelTitles} onChange={setPanelTitles} label="Oda kapısındaki ekranda başlık göster" hint="Oda bazında değiştirilebilir (Binalar ve odalar). Kullanıcının “gizli” işaretlediği toplantıların başlığı hiçbir zaman gösterilmez." />
        <p className="field-msg" style={{ marginTop: 8 }}>
          Kullanıcılar ayrıca kendi toplantılarını tek tek “gizli” olarak işaretleyebilir.
        </p>
      </section>

      <div className="actions">
        <Button variant="primary" type="submit" busy={busy} disabled={!dirty}>
          Ayarları kaydet
        </Button>
        {!dirty && <span className="muted">Değişiklik yok</span>}
      </div>
    </form>
  );
}
