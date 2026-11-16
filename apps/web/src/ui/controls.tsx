import { useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { parseTime } from '../lib/time';
import { Icon, type IconName } from './Icon';
import { Modal } from './Modal';

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'quiet' | 'outline' | 'danger';
  icon?: IconName;
  busy?: boolean;
  small?: boolean;
}
export function Button({ variant = 'outline', icon, busy, small, children, className = '', disabled, type = 'button', ...rest }: BtnProps) {
  return (
    <button
      type={type}
      className={`btn btn-${variant}${small ? ' btn-sm' : ''} ${className}`.trim()}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <span className="spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={small ? 15 : 17} /> : null}
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | undefined; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {error ? <p className="field-msg err">{error}</p> : hint ? <p className="field-msg">{hint}</p> : null}
    </div>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="switch-row">
      <div className="switch-text">
        <label htmlFor={id}>{label}</label>
        {hint && <p className="field-msg">{hint}</p>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} className={`switch${checked ? ' on' : ''}`} onClick={() => onChange(!checked)} disabled={disabled}>
        <span />
      </button>
    </div>
  );
}

const QUARTERS = Array.from({ length: 4 * 17 }, (_, i) => {
  const mins = 6 * 60 + i * 15;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
});

/**
 * 24 saatlik saat alanı. Yerel <input type="time"> tarayıcının dil ayarına göre 12 saatlik (AM/PM) görünebildiğinden
 * kullanılmaz. Değer her zaman "SS:DD" ya da (geçersizse) "" olarak bildirilir.
 */
export function TimeField({ id, value, onChange, disabled, invalid }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean }) {
  const [text, setText] = useState(value);
  const listId = useId();
  useEffect(() => {
    // Dışarıdan gelen değişiklikleri yansıt; kullanıcı yazarken kendi yazdığını ezme.
    if (parseTime(text) !== value) setText(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="SS:DD"
        maxLength={5}
        list={listId}
        value={text}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseTime(e.target.value) ?? '');
        }}
        onBlur={() => {
          const p = parseTime(text);
          if (p) setText(p);
        }}
      />
      <datalist id={listId}>
        {QUARTERS.map((q) => (
          <option key={q} value={q} />
        ))}
      </datalist>
    </>
  );
}

/** Onay kutusu: kısa etiket + ayrı açıklama (ekran okuyucuya aria-describedby ile bağlanır). */
export function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className="check">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={hint ? `${id}-hint` : undefined} />
      <div>
        <label htmlFor={id}>
          <b>{label}</b>
        </label>
        {hint && (
          <span id={`${id}-hint`} className="field-msg" style={{ display: 'block' }}>
            {hint}
          </span>
        )}
      </div>
    </div>
  );
}

export function Badge({ tone = 'neutral', children, icon }: { tone?: 'neutral' | 'cobalt' | 'teal' | 'coral' | 'amber'; children: ReactNode; icon?: IconName }) {
  return (
    <span className={`badge badge-${tone}`}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

export function Alert({ tone = 'err', children }: { tone?: 'err' | 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'err' ? 'alert' : 'note'}>
      <Icon name="alert" size={16} />
      <div>{children}</div>
    </div>
  );
}

export function Spinner({ label = 'Yükleniyor…' }: { label?: string }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Confirm({
  title,
  children,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            Vazgeç
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} busy={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Modal>
  );
}
