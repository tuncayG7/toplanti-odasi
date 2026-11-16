import re, sys, json
from playwright.sync_api import sync_playwright, expect

B = 'http://127.0.0.1:3333'
errors = []

def watch(page, label):
    page.on('console', lambda m: errors.append(f'[{label}] console.{m.type}: {m.text}') if (m.type == 'error' and 'status of 401' not in m.text) else None)
    page.on('pageerror', lambda e: errors.append(f'[{label}] pageerror: {e}'))
    page.on('requestfailed', lambda r: errors.append(f'[{label}] requestfailed: {r.url} {r.failure}'))

def login(page, user, pw):
    page.goto(B + '/')
    page.get_by_label('Kullanıcı adı').fill(user)
    page.get_by_label('Parola').fill(pw)
    page.get_by_role('button', name='Giriş yap').click()

with sync_playwright() as p:
    br = p.chromium.launch()
    ctx = br.new_context(viewport={'width': 1440, 'height': 900}, locale='tr-TR', timezone_id='Europe/Istanbul')
    page = ctx.new_page(); watch(page, 'ayse')

    # 1) giriş sayfası
    page.goto(B + '/'); page.wait_for_selector('text=Giriş yap'); page.wait_for_timeout(300)
    page.screenshot(path='/tmp/shots/01-login.png')
    # yanlış parola
    page.get_by_label('Kullanıcı adı').fill('ayse'); page.get_by_label('Parola').fill('yanlis')
    page.get_by_role('button', name='Giriş yap').click()
    expect(page.get_by_text('Kullanıcı adı veya parola hatalı.')).to_be_visible()
    page.get_by_label('Parola').fill('Parola-2026'); page.get_by_role('button', name='Giriş yap').click()
    page.wait_for_selector('.tg')
    print('giriş OK; başlık:', page.locator('h1').first.inner_text())

    # 2) yarının takvimi
    tomorrow = page.evaluate("(() => { const d = new Date(Date.now() + 86400000); return new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Istanbul'}).format(d); })()")
    # Hafta görünümü varsayılan odası (Kapalıçarşı) yalnızca yarından sonraki gün rezervasyon içerir; hafta sınırına takılmamak için o günün haftası açılır.
    after = page.evaluate("(() => { const d = new Date(Date.now() + 2 * 86400000); return new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Istanbul'}).format(d); })()")
    page.goto(f'{B}/?tarih={tomorrow}'); page.wait_for_selector('.tg-item'); page.wait_for_timeout(500)
    page.screenshot(path='/tmp/shots/02-day.png')
    print('yarın:', tomorrow, '| blok sayısı:', page.locator('.tg-item').count())

    # 3) boş bir aralığa tıkla → form
    heads = [t.split('\n')[0] for t in page.locator('.tg-head').all_inner_texts()]
    print('sütunlar:', heads)
    col = page.locator('.tg-col').nth(heads.index('Galata'))
    box = col.bounding_box()
    # 15:00 → (15-7)*60 = 480px aşağı
    page.mouse.click(box['x'] + box['width']/2, box['y'] + 480 + 5)
    page.wait_for_selector('dialog[open]'); page.wait_for_timeout(250)
    page.screenshot(path='/tmp/shots/03-form.png')
    print('form açıldı; oda:', page.locator('dialog select').first.evaluate('e => e.selectedOptions[0].text'), '| başlangıç:', page.locator('dialog input[placeholder="SS:DD"]').nth(0).input_value(), '| bitiş:', page.locator('dialog input[placeholder="SS:DD"]').nth(1).input_value())
    page.get_by_label('Başlık', exact=True).fill('Ürün yol haritası')
    page.get_by_role('button', name='Rezerve et').click()
    page.wait_for_selector('dialog[open]', state='detached')
    expect(page.locator('.tg-item', has_text='Ürün yol haritası')).to_be_visible()
    print('rezervasyon oluşturuldu ve ızgarada göründü')

    # 4) çakışma denemesi
    page.get_by_role('button', name='Rezervasyon yap').click(); page.wait_for_selector('dialog[open]')
    page.locator('dialog select').first.select_option(label='Galata (3. Kat)')
    page.locator('dialog input[type=date]').first.fill(tomorrow)
    t0 = page.locator('dialog input[placeholder="SS:DD"]').nth(0); t1 = page.locator('dialog input[placeholder="SS:DD"]').nth(1)
    t0.fill('1330'); t0.blur(); t1.fill('14'); t1.blur()
    print('saat normalleşmesi: 1330 →', t0.input_value(), '| 14 →', t1.input_value())
    page.get_by_label('Başlık', exact=True).fill('Çakışan deneme')
    page.get_by_role('button', name='Rezerve et').click()
    expect(page.get_by_text('Oda bu saat aralığında dolu.')).to_be_visible()
    page.wait_for_timeout(200); page.screenshot(path='/tmp/shots/04-conflict.png')
    print('çakışma mesajı:', page.locator('.alert').inner_text().replace('\n', ' | '))
    page.get_by_role('button', name='Vazgeç').click()

    # 5) başkasının ve gizli rezervasyon ayrıntısı
    page.locator('.tg-item', has_text='Müşteri sunumu').click(); page.wait_for_selector('dialog[open]'); page.wait_for_timeout(200)
    page.screenshot(path='/tmp/shots/05-detail.png')
    print('başkasının detayı — aksiyon düğmeleri:', page.locator('dialog .btn').all_inner_texts())
    page.get_by_role('button', name='Kapat').last.click()
    print('gizli blok etiketi:', page.locator('.tg-item.hidden').first.inner_text().replace('\n', ' '))

    page.goto(B + '/'); page.wait_for_selector('.tg'); page.wait_for_timeout(400)
    print('bugün: şimdi çizgisi sayısı =', page.locator('.tg-now').count(), '| gutter etiketi:', page.locator('.tg-now-pill').all_inner_texts())
    page.screenshot(path='/tmp/shots/02b-today.png')
    page.goto(f'{B}/?tarih={tomorrow}'); page.wait_for_selector('.tg-item')

    # 6) hafta görünümü
    page.goto(f'{B}/?tarih={after}&gorunum=hafta'); page.wait_for_selector('.tg-item'); page.wait_for_timeout(400)
    page.screenshot(path='/tmp/shots/06-week.png')

    # 7) boş odalar
    page.get_by_role('link', name='Boş odalar').click(); page.wait_for_selector('.row'); page.wait_for_timeout(300)
    page.screenshot(path='/tmp/shots/07-available.png')
    print('şimdi boş odalar:', [t.split('\n')[0].strip() for t in page.locator('.row-main h2').all_inner_texts()])

    # 8) rezervasyonlarım
    page.get_by_role('link', name='Rezervasyonlarım').click(); page.wait_for_selector('.row'); page.wait_for_timeout(300)
    page.screenshot(path='/tmp/shots/08-mine.png')
    print('rezervasyonlarım:', page.locator('.row-main h2').all_inner_texts())

    # 9) iptal akışı
    row = page.locator('.row', has_text='Ürün yol haritası')
    row.get_by_role('button', name='İptal et').click(); page.wait_for_selector('dialog[open]')
    page.get_by_role('button', name='Rezervasyonu iptal et').click()
    page.wait_for_selector('dialog[open]', state='detached')
    expect(page.locator('.row', has_text='Ürün yol haritası')).to_have_count(0)
    print('iptal OK')

    # 10) mobil
    m = br.new_context(viewport={'width': 390, 'height': 844}, locale='tr-TR', timezone_id='Europe/Istanbul', device_scale_factor=2, has_touch=True, is_mobile=True)
    mp = m.new_page(); watch(mp, 'mobile'); login(mp, 'ayse', 'Parola-2026'); mp.wait_for_selector('.tg'); mp.goto(f'{B}/?tarih={tomorrow}'); mp.wait_for_selector('.tg-item'); mp.wait_for_timeout(400)
    mp.screenshot(path='/tmp/shots/09-mobile-day.png')
    mp.get_by_role('link', name='Boş odalar').click(); mp.wait_for_selector('.row'); mp.wait_for_timeout(300)
    mp.screenshot(path='/tmp/shots/10-mobile-available.png')
    # dokunma ile oluşturma
    mp.locator('nav a', has_text='Takvim').click(); mp.wait_for_selector('.tg')
    mp.goto(f'{B}/?tarih={tomorrow}'); mp.wait_for_selector('.tg-item')
    c = mp.locator('.tg-col').nth(0).bounding_box()
    mp.touchscreen.tap(c['x'] + 40, c['y'] + 60 * 3 + 5)
    mp.wait_for_selector('dialog[open]'); mp.wait_for_timeout(250)
    mp.screenshot(path='/tmp/shots/11-mobile-form.png')
    nb = mp.locator('nav.nav').bounding_box(); print('mobil alt gezinme: y=%.0f h=%.0f (ekran 844)' % (nb['y'], nb['height']))
    print('mobil FAB:', mp.locator('.fab-mobile').count())
    print('mobil dokunma → form başlangıcı:', mp.locator('dialog input[placeholder="SS:DD"]').nth(0).input_value())

    # 11) koyu tema
    d = br.new_context(viewport={'width': 1440, 'height': 900}, locale='tr-TR', timezone_id='Europe/Istanbul', color_scheme='dark')
    dp = d.new_page(); watch(dp, 'dark'); login(dp, 'ayse', 'Parola-2026'); dp.wait_for_selector('.tg')
    dp.goto(f'{B}/?tarih={tomorrow}'); dp.wait_for_selector('.tg-item'); dp.wait_for_timeout(500)
    dp.screenshot(path='/tmp/shots/12-dark-day.png')
    br.close()

print('\nKONSOL/AĞ HATALARI:', json.dumps(errors, ensure_ascii=False, indent=1) if errors else 'yok')
