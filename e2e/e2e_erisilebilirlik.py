"""axe-core ile erişilebilirlik taraması + gözden geçirilmemiş ekranların ekran görüntüleri.
Kullanım: ./e2e/fresh_e2e.sh && python3 e2e/e2e_erisilebilirlik.py"""
import json, sys, os
from playwright.sync_api import sync_playwright

B = 'http://127.0.0.1:3333'
AXE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'node_modules', 'axe-core', 'axe.min.js')
report = []

def scan(page, name):
    page.add_script_tag(path=AXE)
    res = page.evaluate("axe.run(document, {runOnly: {type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','best-practice']}})")
    for v in res['violations']:
        report.append((name, v['impact'], v['id'], len(v['nodes']), v['nodes'][0]['target'], v['help']))
    print(f"{name}: {len(res['violations'])} ihlal")

def login(page, user, pw):
    page.goto(B + '/'); page.get_by_label('Kullanıcı adı').fill(user); page.get_by_label('Parola', exact=True).fill(pw)
    page.get_by_role('button', name='Giriş yap').click()

with sync_playwright() as p:
    br = p.chromium.launch()
    for scheme in ('light', 'dark'):
        ctx = br.new_context(viewport={'width': 1440, 'height': 900}, locale='tr-TR', timezone_id='Europe/Istanbul', color_scheme=scheme, bypass_csp=True)
        pg = ctx.new_page(); s = scheme[0]
        pg.goto(B + '/'); pg.wait_for_selector('text=Giriş yap'); scan(pg, f'{s}:giriş')
        login(pg, 'ayse', 'Parola-2026'); pg.wait_for_selector('.tg')
        tomorrow = pg.evaluate("new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul'}).format(new Date(Date.now()+86400000))")
        # Hafta görünümü varsayılan odası (Kapalıçarşı) yalnızca yarından sonraki gün rezervasyon içerir; hafta sınırına takılmamak için o günün haftası açılır.
        after = pg.evaluate("new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul'}).format(new Date(Date.now()+2*86400000))")
        pg.goto(f'{B}/?tarih={tomorrow}'); pg.wait_for_selector('.tg-item'); pg.wait_for_timeout(300); scan(pg, f'{s}:takvim-gün')
        pg.goto(f'{B}/?tarih={after}&gorunum=hafta'); pg.wait_for_selector('.tg-item'); pg.wait_for_timeout(400); scan(pg, f'{s}:takvim-hafta')
        if scheme == 'light': pg.screenshot(path='/tmp/shots/30-week.png')
        pg.get_by_role('button', name='Rezervasyon yap').click(); pg.wait_for_selector('dialog[open]'); pg.wait_for_timeout(250); scan(pg, f'{s}:form-penceresi')
        pg.keyboard.press('Escape'); pg.wait_for_selector('dialog[open]', state='detached')
        pg.locator('.tg-item').first.click(); pg.wait_for_selector('dialog[open]'); pg.wait_for_timeout(200); scan(pg, f'{s}:ayrıntı-penceresi')
        pg.keyboard.press('Escape')
        pg.locator('nav a', has_text='Boş odalar').click(); pg.wait_for_selector('.row'); scan(pg, f'{s}:boş-odalar')
        pg.locator('nav a', has_text='Rezervasyonlarım').click(); pg.wait_for_selector('.row'); pg.wait_for_timeout(200); scan(pg, f'{s}:rezervasyonlarım')
        if scheme == 'light': pg.screenshot(path='/tmp/shots/31-mine.png')
        ctx.close()

        ctx = br.new_context(viewport={'width': 1440, 'height': 900}, locale='tr-TR', timezone_id='Europe/Istanbul', color_scheme=scheme, bypass_csp=True)
        a = ctx.new_page(); login(a, 'admin', 'Yonetici-2026'); a.wait_for_selector('.tg')
        a.goto(B + '/yonetim/kullanicilar'); a.wait_for_selector('table.t'); a.wait_for_timeout(200); scan(a, f'{s}:yönetim-kullanıcılar')
        if scheme == 'light': a.screenshot(path='/tmp/shots/32-users.png')
        a.goto(B + '/yonetim/odalar'); a.wait_for_selector('.split'); a.wait_for_timeout(200); scan(a, f'{s}:yönetim-odalar')
        a.locator('table.t tbody tr').first.get_by_role('button', name='Kapatmalar').click(); a.wait_for_selector('dialog[open]'); a.wait_for_timeout(300); scan(a, f'{s}:kapatma-penceresi')
        if scheme == 'light': a.screenshot(path='/tmp/shots/33-closures.png')
        a.keyboard.press('Escape')
        a.goto(B + '/yonetim/ayarlar'); a.wait_for_selector('.settings'); a.wait_for_timeout(200); scan(a, f'{s}:yönetim-ayarlar')
        if scheme == 'light': a.screenshot(path='/tmp/shots/34-settings.png')
        a.goto(B + '/yonetim/kayit'); a.wait_for_selector('table.t'); a.wait_for_timeout(200); scan(a, f'{s}:işlem-kaydı')
        if scheme == 'light': a.screenshot(path='/tmp/shots/35-audit.png')
        ctx.close()
    br.close()

print('\n=== İHLALLER (tekilleştirilmiş) ===')
seen = {}
for name, impact, rid, n, target, help_ in report:
    seen.setdefault((rid, impact, help_), []).append((name, n, target))
for (rid, impact, help_), items in sorted(seen.items(), key=lambda kv: {'critical':0,'serious':1,'moderate':2,'minor':3}.get(kv[0][1], 9)):
    print(f'[{impact}] {rid}: {help_}')
    for name, n, target in items[:4]: print(f'    {name}: {n} öğe, örn. {target}')
if not report: print('ihlal yok')
