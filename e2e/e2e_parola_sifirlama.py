# Yönetim → Kullanıcılar → "Parola sıfırla": kısa parola reddi, elle parola, boşken geçici parola, elle parolayla giriş + zorunlu değişim.
# Önce: sh e2e/fresh_e2e.sh (sunucu 3333). Çıktıdaki her satır True olmalı.
from playwright.sync_api import sync_playwright
B='http://127.0.0.1:3333'
with sync_playwright() as p:
    br=p.chromium.launch(); ctx=br.new_context(viewport={'width':1280,'height':900},locale='tr-TR'); pg=ctx.new_page()
    pg.goto(B+'/'); pg.get_by_label('Kullanıcı adı').fill('admin'); pg.get_by_label('Parola').fill('Yonetici-2026'); pg.get_by_role('button',name='Giriş yap').click(); pg.wait_for_selector('.tg')
    pg.goto(B+'/yonetim/kullanicilar'); pg.wait_for_selector('text=Ayşe Yılmaz')
    def open_reset():
        pg.get_by_role('button',name='Parola sıfırla').first.click(); pg.wait_for_selector('text=Parola sıfırlansın mı?')
    # 1) kısa parola → hata, istek gitmez
    open_reset(); pg.get_by_label('Yeni parola (isteğe bağlı)').fill('kisa'); 
    pg.get_by_role('button',name='Parolayı belirle').click(); pg.wait_for_timeout(300)
    print('1) kısa parola hatası:', pg.locator('text=Parola en az 8 karakter olmalı.').count()==1, '| pencere açık:', pg.locator('text=Parola sıfırlansın mı?').count()==1)
    # 2) elle parola
    pg.get_by_label('Yeni parola (isteğe bağlı)').fill('Elle-Parola-2026'); pg.get_by_role('button',name='Parolayı belirle').click(); pg.wait_for_timeout(600)
    print('2) toast:', pg.locator('text=yeni parola belirlendi').count()>=1, '| geçici parola penceresi gösterilmedi:', pg.locator('[data-testid=temp-password]').count()==0, '| pencere kapandı:', pg.locator('text=Parola sıfırlansın mı?').count()==0)
    # 3) boş bırakınca eski akış
    open_reset(); print('3) düğme etiketi (boşken):', pg.get_by_role('button',name='Geçici parola üret').count()==1)
    pg.get_by_role('button',name='Geçici parola üret').click(); pg.wait_for_selector('[data-testid=temp-password]')
    print('   üretilen geçici parola gösterildi:', len(pg.locator('[data-testid=temp-password]').inner_text())>=8)
    ctx.close()
    # 4) elle belirlenen parolayla giriş + zorunlu değişim (ikinci sıfırlama geçici üretmişti; elle olanı yeniden ver)
    ctx=br.new_context(locale='tr-TR'); pg=ctx.new_page()
    pg.goto(B+'/'); pg.get_by_label('Kullanıcı adı').fill('admin'); pg.get_by_label('Parola').fill('Yonetici-2026'); pg.get_by_role('button',name='Giriş yap').click(); pg.wait_for_selector('.tg')
    pg.goto(B+'/yonetim/kullanicilar'); pg.wait_for_selector('text=Ayşe Yılmaz')
    pg.get_by_role('button',name='Parola sıfırla').first.click(); pg.get_by_label('Yeni parola (isteğe bağlı)').fill('Elle-Parola-2026'); pg.get_by_role('button',name='Parolayı belirle').click(); pg.wait_for_timeout(600)
    ctx.close()
    ctx=br.new_context(locale='tr-TR'); pg=ctx.new_page()
    pg.goto(B+'/'); pg.get_by_label('Kullanıcı adı').fill('ayse'); pg.get_by_label('Parola').fill('Elle-Parola-2026'); pg.get_by_role('button',name='Giriş yap').click(); pg.wait_for_timeout(800)
    print('4) elle parolayla giriş → zorunlu parola değişimi ekranı:', 'parola' in pg.inner_text('body').lower() and pg.locator('.tg').count()==0, '| adres:', pg.url.replace(B,''))
    br.close()
