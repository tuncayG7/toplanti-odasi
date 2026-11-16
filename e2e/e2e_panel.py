"""Kapı ekranı E2E: ./e2e/fresh_e2e.sh && python3 e2e/e2e_panel.py  (ekran görüntüleri /tmp/shots/4x-*.png)"""
import json, re, datetime
from playwright.sync_api import sync_playwright, expect

B = 'http://127.0.0.1:3333'
errors = []
import os
AXE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'node_modules', 'axe-core', 'axe.min.js')
def scan(page, name):
    page.add_script_tag(path=AXE)
    res = page.evaluate("axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}})")
    print(f'axe {name}: {len(res["violations"])} ihlal', [ (v['id'], v['nodes'][0]['target']) for v in res['violations'] ])
def watch(page, label):
    page.on('console', lambda m: errors.append(f'[{label}] {m.text[:200]}') if (m.type == 'error' and 'status of 401' not in m.text and 'ERR_INTERNET_DISCONNECTED' not in m.text) else None)
    page.on('pageerror', lambda e: errors.append(f'[{label}] pageerror: {e}'))

with sync_playwright() as p:
    br = p.chromium.launch()
    def ctx(**kw): return br.new_context(viewport={'width': 1280, 'height': 800}, locale='tr-TR', timezone_id='Europe/Istanbul', bypass_csp=True, **kw)

    # --- yönetici: UI'dan bağlantı üret
    ac = ctx(); a = ac.new_page(); watch(a, 'admin')
    a.goto(B + '/'); a.get_by_label('Kullanıcı adı').fill('admin'); a.get_by_label('Parola', exact=True).fill('Yonetici-2026'); a.get_by_role('button', name='Giriş yap').click(); a.wait_for_selector('.tg')
    a.goto(B + '/yonetim/odalar'); a.wait_for_selector('.split')
    a.get_by_role('button', name='Merkez Ofis').click(); a.wait_for_timeout(300)
    a.locator('table.t tbody tr', has_text='Boğaz').get_by_role('button', name='Düzenle').click(); a.wait_for_selector('dialog[open]')
    a.get_by_role('button', name='Bağlantı oluştur').click(); a.wait_for_selector('[data-testid=panel-link]'); a.wait_for_timeout(500)
    link = a.locator('[data-testid=panel-link]').inner_text(); a.screenshot(path='/tmp/shots/40-admin-link.png')
    print('bağlantı biçimi:', re.sub(r'#.+', '#<anahtar %d karakter>' % len(link.split('#')[1]), link))
    assert link.startswith(B + '/panel#') and len(link.split('#')[1]) == 43
    a.get_by_role('button', name='Tamam').click()

    # diğer odalar için API ile anahtar (Galata: dolu, Moda: kapalı), oda kimlikleri
    rooms = {r['name']: r['id'] for r in ac.request.get(B + '/api/rooms?includeInactive=true').json()['rooms']}
    tok = lambda name: ac.request.post(f"{B}/api/rooms/{rooms[name]}/panel-token").json()['token']
    galata, moda = tok('Galata'), tok('Moda')
    until = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=3)).isoformat()
    r = ac.request.post(f"{B}/api/rooms/{rooms['Moda']}/closures", data={'startsAt': '2020-01-01T00:00:00+03:00', 'endsAt': until, 'reason': 'Boya badana'}); assert r.status == 201, r.text()
    ac.request.patch(f"{B}/api/organization", data={'panelShowTitles': True})

    # --- tablet: boş oda (Boğaz)
    tc = ctx(); t = tc.new_page(); watch(t, 'tablet')
    t.goto(link); t.wait_for_selector('[data-testid=panel-status]'); t.wait_for_timeout(600)
    print('Boğaz durumu:', t.locator('[data-testid=panel-status]').inner_text(), '|', t.locator('[data-testid=panel-sub]').inner_text())
    print('adres çubuğu (anahtar silindi mi):', t.url, '| localStorage var:', t.evaluate("!!localStorage.getItem('toplanti:panel-token')"))
    assert '#' not in t.url
    t.screenshot(path='/tmp/shots/41-panel-free.png'); scan(t, 'boş')
    t.reload(); t.wait_for_selector('[data-testid=panel-status]'); print('yeniden yükleme sonrası (kayıtlı anahtarla):', t.locator('[data-testid=panel-status]').inner_text())

    # --- dolu (Galata)
    t2 = ctx().new_page(); watch(t2, 'galata'); t2.goto(f'{B}/panel#{galata}'); t2.wait_for_selector('[data-testid=panel-status]'); t2.wait_for_timeout(600)
    print('Galata durumu:', t2.locator('[data-testid=panel-status]').inner_text(), '|', t2.locator('.panel-title').inner_text(), '|', t2.locator('[data-testid=panel-sub]').inner_text())
    t2.screenshot(path='/tmp/shots/42-panel-busy.png'); scan(t2, 'dolu')
    # başlık gizleme (kurum ayarı) → "Toplantı devam ediyor"
    ac.request.patch(f"{B}/api/organization", data={'panelShowTitles': False}); t2.reload(); t2.wait_for_selector('.panel-title')
    print('başlık gizliyken:', t2.locator('.panel-title').inner_text(), '| gündem etiketleri:', t2.locator('.panel-agenda .what').all_inner_texts())
    ac.request.patch(f"{B}/api/organization", data={'panelShowTitles': True})

    # --- kapalı (Moda), dikey tablet
    pt = br.new_context(viewport={'width': 800, 'height': 1280}, locale='tr-TR', timezone_id='Europe/Istanbul', bypass_csp=True).new_page(); watch(pt, 'moda')
    pt.goto(f'{B}/panel#{moda}'); pt.wait_for_selector('[data-testid=panel-status]'); pt.wait_for_timeout(600)
    print('Moda durumu:', pt.locator('[data-testid=panel-status]').inner_text(), '|', pt.locator('[data-testid=panel-sub]').inner_text())
    pt.screenshot(path='/tmp/shots/43-panel-closed-portrait.png'); scan(pt, 'kapalı')

    # --- eşleşmemiş + yapıştırma
    u = ctx().new_page(); watch(u, 'pair'); u.goto(B + '/panel'); u.wait_for_selector('text=eşleştirilmemiş'); u.screenshot(path='/tmp/shots/44-panel-pairing.png'); scan(u, 'eşleştirme')
    u.get_by_label('Bağlantıyı ya da anahtarı yapıştırın').fill(link); u.get_by_role('button', name='Eşleştir').click(); u.wait_for_selector('[data-testid=panel-status]')
    print('yapıştırarak eşleştirme:', u.locator('[data-testid=panel-status]').inner_text())

    # --- geçersiz anahtar
    bad = ctx().new_page(); watch(bad, 'bad'); bad.goto(B + '/panel#' + 'A' * 43); bad.wait_for_selector('text=Bağlantı geçersiz')
    print('geçersiz anahtar ekranı gösterildi; saklanan anahtar temizlendi:', bad.evaluate("!localStorage.getItem('toplanti:panel-token')"))

    # --- iptal: yönetici anahtarı iptal eder → tablet bir sonraki yoklamada geçersiz ekranına döner
    tc3 = ctx(); t3 = tc3.new_page(); watch(t3, 'revoke'); t3.clock.install(); t3.goto(f'{B}/panel#{galata}'); t3.wait_for_selector('[data-testid=panel-status]')
    ac.request.delete(f"{B}/api/rooms/{rooms['Galata']}/panel-token")
    t3.clock.run_for(16_000); t3.wait_for_selector('text=Bağlantı geçersiz', timeout=5000)
    print('iptal sonrası tablet: geçersiz ekranına döndü')

    # --- bağlantı kesintisi
    t4c = ctx(); t4 = t4c.new_page(); watch(t4, 'offline'); t4.clock.install(); t4.goto(f'{B}/panel#{moda}'); t4.wait_for_selector('[data-testid=panel-status]')
    t4c.set_offline(True); t4.clock.run_for(50_000); t4.wait_for_selector('.panel-offline', timeout=5000)
    print('kesintide uyarı:', t4.locator('.panel-offline').inner_text()); t4.screenshot(path='/tmp/shots/45-panel-offline.png')
    t4c.set_offline(False); t4.clock.run_for(16_000); t4.wait_for_selector('.panel-ok', timeout=5000); print('bağlantı dönünce uyarı kalktı')
    br.close()
print('\nHATALAR:', json.dumps(errors, ensure_ascii=False, indent=1) if errors else 'yok')
