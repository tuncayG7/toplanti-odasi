const B = 'http://127.0.0.1:3333';
async function call(method, path, body, sid) {
  const res = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(sid ? { cookie: `sid=${sid}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const sc = res.headers.get('set-cookie');
  const json = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return { body: json, sid: sc?.match(/sid=([^;]+)/)?.[1] };
}
const admin = (await call('POST', '/api/auth/login', { username: 'admin', password: 'Yonetici-2026' })).sid;
await call('PATCH', '/api/organization', { timezone: 'Europe/Istanbul' }, admin);
const merkez = (await call('POST', '/api/buildings', { name: 'Merkez Ofis' }, admin)).body.building.id;
const ek = (await call('POST', '/api/buildings', { name: 'Ek Bina' }, admin)).body.building.id;
const room = async (b, name, capacity, floorLabel, features) => (await call('POST', '/api/rooms', { buildingId: b, name, capacity, floorLabel, features }, admin)).body.room.id;
const bogaz = await room(merkez, 'Boğaz', 12, '3. Kat', ['Ekran', 'Kamera', 'Beyaz tahta']);
const galata = await room(merkez, 'Galata', 8, '3. Kat', ['Ekran']);
const kapali = await room(merkez, 'Kapalıçarşı', 4, '2. Kat', []);
const moda = await room(merkez, 'Moda', 6, '2. Kat', ['Beyaz tahta']);
await room(ek, 'Çamlıca', 20, 'Zemin', ['Projeksiyon', 'Ekran', 'Kamera']);
const mk = async (username, fullName) => {
  await call('POST', '/api/users', { username, fullName, password: 'Parola-2026', role: 'user', mustChangePassword: false }, admin);
  // zorunlu değişimi kapat (örnek veri): doğrudan giriş + parola değişimi
  const s = (await call('POST', '/api/auth/login', { username, password: 'Parola-2026' })).sid;
  return s;
};
const ayse = await mk('ayse', 'Ayşe Yılmaz');
const mehmet = await mk('mehmet', 'Mehmet Demir');
const zeynep = await mk('zeynep', 'Zeynep Kaya');
const d = new Date();
const day = (n, h, m = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n, h - 3, m)).toISOString(); // İstanbul saati (UTC+3)
const book = (sid, roomId, s, e, title, extra = {}) => call('POST', '/api/reservations', { roomId, title, startsAt: s, endsAt: e, ...extra }, sid);
const T = 1; // yarın
await book(ayse, bogaz, day(T, 9, 30), day(T, 10, 30), 'Haftalık ekip toplantısı', { attendeeCount: 8 });
await book(mehmet, bogaz, day(T, 11), day(T, 12, 30), 'Müşteri sunumu');
await book(zeynep, bogaz, day(T, 14), day(T, 15), 'Tasarım gözden geçirme', { isPrivate: true });
await book(ayse, bogaz, day(T, 16), day(T, 17, 30), 'Sprint planlama');
await book(mehmet, galata, day(T, 10), day(T, 11), '1:1 görüşme');
await book(zeynep, galata, day(T, 13), day(T, 14, 30), 'Bütçe toplantısı');
await book(ayse, moda, day(T, 15), day(T, 16), 'Mülakat');
await call('POST', `/api/rooms/${moda}/closures`, { startsAt: day(T, 9), endsAt: day(T, 12), reason: 'Bakım' }, admin);
await book(mehmet, kapali, day(T + 1, 10), day(T + 1, 11), 'Eğitim hazırlığı');
// şu an başlayan (devam eden) toplantı
const nowMin = new Date(Math.floor(Date.now() / 60000) * 60000);
await book(mehmet, galata, nowMin.toISOString(), new Date(nowMin.getTime() + 60 * 60000).toISOString(), 'Acil görüşme');
await book(ayse, bogaz, new Date(nowMin.getTime() + 90 * 60000).toISOString(), new Date(nowMin.getTime() + 150 * 60000).toISOString(), 'Müşteri görüşmesi');
console.log('örnek veri hazır; yarın =', day(T, 0).slice(0, 10));
