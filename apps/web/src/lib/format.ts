export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} dk`;
  return m === 0 ? `${h} sa` : `${h} sa ${m} dk`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : 'Beklenmeyen bir hata oluştu.';
}

export const STATE_LABEL: Record<string, string> = {
  upcoming: 'Yaklaşıyor',
  ongoing: 'Devam ediyor',
  ended: 'Bitti',
  cancelled: 'İptal edildi',
};

export const CHANGE_LABEL: Record<string, string> = {
  name: 'ad',
  timezone: 'saat dilimi',
  maxBookingMinutes: 'süre sınırı',
  showTitlesToEveryone: 'başlık görünürlüğü',
  showOwnersToEveryone: 'sahip adı görünürlüğü',
  panelShowTitles: 'kapı ekranı başlığı',
  fullName: 'ad soyad',
  username: 'kullanıcı adı',
  role: 'rol',
  isActive: 'durum',
  floorLabel: 'kat',
  capacity: 'kapasite',
  features: 'olanaklar',
  description: 'açıklama',
  descriptionChanged: 'açıklama',
  title: 'başlık',
  startsAt: 'başlangıç',
  endsAt: 'bitiş',
  roomId: 'oda',
  buildingId: 'bina',
  attendeeCount: 'katılımcı sayısı',
  isPrivate: 'gizlilik',
  panelShowTitle: 'kapı ekranı başlığı',
};

export const ACTION_LABEL: Record<string, string> = {
  'auth.login': 'Giriş yaptı',
  'auth.login_failed': 'Başarısız giriş denemesi',
  'bootstrap.admin_created': 'İlk yönetici oluşturuldu',
  'user.create': 'Kullanıcı ekledi',
  'user.update': 'Kullanıcıyı güncelledi',
  'user.password_reset': 'Parola sıfırladı',
  'user.password_change': 'Parolasını değiştirdi',
  'organization.update': 'Ayarları güncelledi',
  'building.create': 'Bina ekledi',
  'building.update': 'Binayı güncelledi',
  'building.delete': 'Binayı sildi',
  'room.create': 'Oda ekledi',
  'room.update': 'Odayı güncelledi',
  'room.delete': 'Odayı sildi',
  'room.panel_token_create': 'Kapı ekranı bağlantısı oluşturdu',
  'room.panel_token_rotate': 'Kapı ekranı bağlantısını yeniledi',
  'room.panel_token_revoke': 'Kapı ekranını devre dışı bıraktı',
  'room.panel_pair': 'Kapı ekranını eşleştirme koduyla bağladı',
  'room_closure.create': 'Odayı kullanıma kapattı',
  'room_closure.delete': 'Oda kapatmasını kaldırdı',
  'reservation.create': 'Rezervasyon oluşturdu',
  'reservation.update': 'Rezervasyonu düzenledi',
  'reservation.cancel': 'Rezervasyonu iptal etti',
  'reservation.end': 'Toplantıyı erken bitirdi',
};
