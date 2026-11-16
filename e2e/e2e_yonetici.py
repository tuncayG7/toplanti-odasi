import json, re
from playwright.sync_api import sync_playwright, expect

B = 'http://127.0.0.1:3333'
errors = []
def watch(page, label):
    page.on('console', lambda m: errors.append(f'[{label}] {m.text[:160]}') if (m.type == 'error' and 'status of 401' not in m.text and 'status of 409' not in m.text) else None)
    page.on('pageerror', lambda e: errors.append(f'[{label}] pageerror: {e}'))

def login(page, user, pw):
    page.goto(B + '/'); page.get_by_label('Kullanıcı adı').fill(user); page.get_by_label('Parola', exact=True).fill(pw)
    page.get_by_role('button', name='Giriş yap').click()

with sync_playwright() as p:
    br = p.chromium.launch()
    def ctx(**kw): return br.new_context(viewport={'width': 1440, 'height': 900}, locale='tr-TR', timezone_id='Europe/Istanbul', **kw)
    a = ctx().new_page(); watch(a, 'admin')
    login(a, 'admin', 'Yonetici-2026'); a.wait_for_selector('.tg')
    tomorrow = a.evaluate("new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul'}).format(new Date(Date.now()+86400000))")

    # --- kullanıcı ekle
    a.locator('nav a', has_text='Yönetim').click(); a.wait_for_selector('table.t')
    a.get_by_role('button', name='Kullanıcı ekle').click(); a.wait_for_selector('dialog[open]')
    a.get_by_label('Ad soyad').fill('Deniz Arslan'); a.get_by_label('Kullanıcı adı').fill('deniz')
    a.get_by_role('button', name='Kaydet', exact=True).click()
    a.wait_for_selector('[data-testid=temp-password]'); temp = a.locator('[data-testid=temp-password]').inner_text()
    a.wait_for_timeout(200); a.screenshot(path='/tmp/shots/20-temp.png')
    print('geçici parola uzunluğu:', len(temp))
    a.get_by_role('button', name='Tamam').click(); a.wait_for_selector('dialog[open]', state='detached')
    a.screenshot(path='/tmp/shots/21-users.png')
    print('kullanıcılar:', [r.split('\n')[0] for r in a.locator('table.t tbody tr').all_inner_texts()])

    # --- yeni kullanıcı: zorunlu parola değişimi
    d = ctx().new_page(); watch(d, 'deniz')
    login(d, 'deniz', temp); d.wait_for_selector('text=Yeni parola belirleyin'); d.wait_for_timeout(200)
    d.screenshot(path='/tmp/shots/22-force-password.png')
    d.get_by_label('Geçici parola').fill(temp); d.get_by_label('Yeni parola', exact=True).fill('Yeni-Parola-9'); d.get_by_label('Yeni parola (tekrar)').fill('Yeni-Parola-9')
    d.get_by_role('button', name='Parolayı kaydet ve devam et').click(); d.wait_for_selector('.tg')
    print('zorunlu parola değişimi sonrası takvim açıldı:', d.locator('h1').first.inner_text())
    d.close()

    # --- gizlilik ayarı
    a.locator('nav a', has_text='Yönetim').click(); a.get_by_role('link', name='Ayarlar').click(); a.wait_for_selector('.settings'); a.wait_for_timeout(200)
    a.screenshot(path='/tmp/shots/23-settings.png')
    sw = a.get_by_role('switch', name='Toplantı başlıklarını herkese göster'); expect(sw).to_have_attribute('aria-checked', 'true')
    sw.click(); a.get_by_role('button', name='Ayarları kaydet').click(); expect(a.get_by_text('Ayarlar kaydedildi.').first).to_be_visible()
    y = ctx().new_page(); watch(y, 'ayse'); login(y, 'ayse', 'Parola-2026'); y.wait_for_selector('.tg')
    y.goto(f'{B}/?tarih={tomorrow}'); y.wait_for_selector('.tg-item'); y.wait_for_timeout(400)
    titles = y.locator('.tg-item .ttl').all_inner_texts()
    print('gizlilik kapalıyken Ayşe\'nin gördüğü başlıklar:', titles)
    y.screenshot(path='/tmp/shots/24-privacy-off.png')
    assert 'Müşteri sunumu' not in titles and 'Haftalık ekip toplantısı' in titles, titles
    # sahip adı da kapat → "who" satırları kaybolmalı
    a.get_by_role('switch', name='Rezervasyon sahibinin adını herkese göster').click(); a.get_by_role('button', name='Ayarları kaydet').click(); expect(a.get_by_text('Ayarlar kaydedildi.').first).to_be_visible()
    y.reload(); y.wait_for_selector('.tg-item'); y.wait_for_timeout(300)
    others = y.locator('.tg-item:not(.mine):not(.closed) .who').all_inner_texts()
    print('sahip adı gizliyken başkalarının bloklarında ad satırı sayısı:', len(others))
    assert len(others) == 0
    # ayarı geri aç
    a.get_by_role('switch', name='Toplantı başlıklarını herkese göster').click(); a.get_by_role('switch', name='Rezervasyon sahibinin adını herkese göster').click()
    a.get_by_role('button', name='Ayarları kaydet').click(); expect(a.get_by_text('Ayarlar kaydedildi.').first).to_be_visible()

    # --- bina/oda/kapatma
    a.get_by_role('link', name='Binalar ve odalar').click(); a.wait_for_selector('.split'); a.wait_for_timeout(200)
    a.get_by_role('button', name='Ekle', exact=True).click(); a.get_by_label('Bina adı').fill('Atölye Binası'); a.get_by_role('button', name='Kaydet', exact=True).click(); a.wait_for_selector('dialog[open]', state='detached')
    a.get_by_role('button', name='Oda ekle').first.click(); a.wait_for_selector('dialog[open]')
    a.get_by_label('Oda adı').fill('Atölye'); a.get_by_label('Kapasite (kişi)').fill('10'); a.get_by_label('Olanaklar').fill('Ekran, kamera, EKRAN'); a.get_by_role('button', name='Kaydet', exact=True).click()
    a.wait_for_selector('dialog[open]', state='detached'); a.wait_for_timeout(300)
    print('Atölye Binası odaları:', a.locator('table.t tbody tr').all_inner_texts())
    a.get_by_role('button', name='Merkez Ofis').click(); a.wait_for_timeout(300)
    row = a.locator('table.t tbody tr', has_text='Galata'); row.get_by_role('button', name='Kapatmalar').click(); a.wait_for_selector('dialog[open]'); a.wait_for_timeout(300)
    inputs = a.locator('dialog input[type=date]')
    inputs.nth(0).fill(tomorrow); inputs.nth(1).fill(tomorrow)
    tf = a.locator('dialog input[placeholder="SS:DD"]'); tf.nth(0).fill('12:00'); tf.nth(1).fill('15:00')
    a.get_by_role('button', name='Odayı kapat').click(); expect(a.locator('dialog .alert')).to_be_visible(); a.wait_for_timeout(200)
    print('kapatma çakışma uyarısı:', a.locator('dialog .alert').inner_text().replace('\n', ' | '))
    a.screenshot(path='/tmp/shots/25-closure-conflict.png')
    a.get_by_role('button', name='Kapat', exact=True).last.click()
    a.screenshot(path='/tmp/shots/26-rooms.png')

    # --- kullanıcıyı pasifleştir (rezervasyonlarıyla)
    a.get_by_role('link', name='Kullanıcılar').click(); a.wait_for_selector('table.t')
    r = a.locator('table.t tbody tr', has_text='Ayşe Yılmaz'); print('Ayşe aktif rezervasyon sayısı:', r.locator('td').nth(3).inner_text())
    r.get_by_role('button', name='Pasifleştir').click(); a.wait_for_selector('dialog[open]'); a.wait_for_timeout(200)
    a.screenshot(path='/tmp/shots/27-deactivate.png')
    a.get_by_role('button', name='Pasifleştir', exact=True).last.click(); expect(a.locator('.toast', has_text='iptal edildi')).to_be_visible()
    print('bildirim:', a.locator('.toast', has_text='iptal edildi').inner_text())
    y.goto(B + '/'); y.wait_for_selector('text=Giriş yap'); print('pasifleştirilen kullanıcının oturumu kapandı: giriş ekranı gösteriliyor')

    # --- işlem kaydı
    a.get_by_role('link', name='İşlem kaydı').click(); a.wait_for_selector('table.t'); a.wait_for_timeout(200)
    a.screenshot(path='/tmp/shots/28-audit.png')
    print('işlem kaydı ilk 6 satır:'); [print('   ', t.replace('\n', ' | ')) for t in a.locator('table.t tbody tr').all_inner_texts()[:6]]
    br.close()
print('\nHATALAR:', json.dumps(errors, ensure_ascii=False, indent=1) if errors else 'yok')
