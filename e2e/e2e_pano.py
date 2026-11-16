# "Kopyala" düğmeleri: güvenli bağlamda gerçek pano; HTTP'de (pano yok) eski yol; hiçbiri yoksa açık uyarı.
# Önce: sh e2e/fresh_e2e.sh (sunucu 3333). Çıktıdaki her satırda True/all beklenir. (HTTP, init script ile taklit edilir.)
from playwright.sync_api import sync_playwright
B='http://127.0.0.1:3333'
def open_dialog(pg):
    pg.goto(B+'/'); pg.get_by_label('Kullanıcı adı').fill('admin'); pg.get_by_label('Parola').fill('Yonetici-2026'); pg.get_by_role('button',name='Giriş yap').click(); pg.wait_for_selector('.tg')
    pg.goto(B+'/yonetim/odalar'); pg.wait_for_selector('.split'); pg.get_by_role('button', name='Merkez Ofis').click(); pg.wait_for_timeout(300)
    pg.locator('table.t tbody tr', has_text='Boğaz').get_by_role('button', name='Düzenle').click(); pg.wait_for_selector('dialog[open]')
    if pg.get_by_role('button', name='Bağlantı oluştur').count():
        pg.get_by_role('button', name='Bağlantı oluştur').click()
    else:  # bu odanın bağlantısı daha önce üretilmiş: yenile + onayla
        pg.get_by_role('button', name='Bağlantıyı yenile').click(); pg.get_by_role('button', name='Yeni bağlantı oluştur').click()
    pg.wait_for_selector('[data-testid=panel-link]')
HINT='Pano bu adreste kullanılamıyor'
with sync_playwright() as p:
    br=p.chromium.launch()
    # 1) güvenli bağlam (127.0.0.1): gerçek pano
    ctx=br.new_context(permissions=['clipboard-read','clipboard-write'],locale='tr-TR'); pg=ctx.new_page(); open_dialog(pg)
    link=pg.locator('[data-testid=panel-link]').inner_text()
    pg.get_by_role('button',name='Kopyala').click(); pg.wait_for_timeout(300)
    clip=pg.evaluate('navigator.clipboard.readText()')
    print('1) güvenli bağlam: Kopyalandı görünür:',pg.get_by_role('button',name='Kopyalandı').count()==1,'| pano içeriği bağlantıyla aynı:',clip==link,'| uyarı yok:',pg.locator(f'text={HINT}').count()==0)
    ctx.close()
    # 2) HTTP taklidi: navigator.clipboard yok + güvenli bağlam değil → execCommand yolu
    ctx=br.new_context(locale='tr-TR'); ctx.add_init_script("Object.defineProperty(window,'isSecureContext',{value:false}); Object.defineProperty(navigator,'clipboard',{value:undefined});")
    pg=ctx.new_page(); open_dialog(pg)
    print('   (taklit doğrulama) isSecureContext:',pg.evaluate('window.isSecureContext'),'| navigator.clipboard:',pg.evaluate('typeof navigator.clipboard'))
    pg.get_by_role('button',name='Kopyala').click(); pg.wait_for_timeout(300)
    print('2) HTTP taklidi: eski yolla Kopyalandı:',pg.get_by_role('button',name='Kopyalandı').count()==1,'| uyarı yok:',pg.locator(f'text={HINT}').count()==0,'| açık pencere sayısı:',pg.locator('dialog[open]').count(),'| bağlantı metni hâlâ görünür:',pg.locator('[data-testid=panel-link]').is_visible())
    ctx.close()
    # 3) her yol başarısız: execCommand false → açık uyarı
    ctx=br.new_context(locale='tr-TR'); ctx.add_init_script("Object.defineProperty(window,'isSecureContext',{value:false}); Object.defineProperty(navigator,'clipboard',{value:undefined}); document.execCommand=()=>false;")
    pg=ctx.new_page(); open_dialog(pg)
    pg.get_by_role('button',name='Kopyala').click(); pg.wait_for_timeout(300)
    print('3) pano tamamen yok: uyarı gösterildi:',pg.locator(f'text={HINT}').count()==1,'| düğme hâlâ "Kopyala":',pg.get_by_role('button',name='Kopyala',exact=True).count()==1)
    sel=pg.evaluate("(()=>{const el=document.querySelector('[data-testid=panel-link]'); return getComputedStyle(el).userSelect})()")
    print('   metin tek tıkla seçilebilir (user-select):',sel)
    br.close()
