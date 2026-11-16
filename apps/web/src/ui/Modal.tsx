import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

let openCount = 0;

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  /** Başlığın altında küçük açıklama */
  subtitle?: ReactNode;
}

/** Yerel <dialog> kullanır: odak tuzağı, Esc ile kapanma ve arka planı etkisizleştirme tarayıcıdan gelir. */
export function Modal({ title, subtitle, onClose, children, footer, size = 'md' }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) d.showModal();
    openCount += 1;
    document.documentElement.classList.add('modal-open');
    const onCancel = (e: Event) => {
      e.preventDefault();
      closeRef.current();
    };
    d.addEventListener('cancel', onCancel);
    return () => {
      d.removeEventListener('cancel', onCancel);
      openCount -= 1;
      if (openCount <= 0) document.documentElement.classList.remove('modal-open');
      if (d.open) d.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal modal-${size}`}
      aria-labelledby="modal-title"
      onMouseDown={(e) => {
        if (e.target === ref.current) closeRef.current(); // arka plana tıklama
      }}
    >
      <div className="modal-panel">
        <header className="modal-head">
          <div>
            <h2 id="modal-title">{title}</h2>
            {subtitle && <p className="modal-sub">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
            <Icon name="x" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </dialog>
  );
}
