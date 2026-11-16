/**
 * Metni panoya kopyalar; başarılıysa true döner.
 * `navigator.clipboard` yalnızca güvenli bağlamda (HTTPS veya localhost) vardır; yerel ağda HTTP ile açılan sayfada yoktur.
 * Bu durumda eski yönteme (gizli textarea + execCommand) düşülür; o da olmazsa false döner ve çağıran, kullanıcıdan elle kopyalamasını ister.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* izin verilmedi: eski yöntem denenir */
  }
  const previous = document.activeElement as HTMLElement | null;
  const ta = document.createElement('textarea');
  try {
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    ta.remove();
    previous?.focus?.(); // pencere/odak kapanını bozma
  }
}

export const COPY_FAILED_HINT =
  'Pano bu adreste kullanılamıyor (sayfa HTTPS ile açılmamış olabilir). Metne tıklayıp tümünü seçin ve elle kopyalayın.';
