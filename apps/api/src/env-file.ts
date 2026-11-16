import path from 'node:path';

/** Depo kökündeki .env dosyası varsa yükler (ortam değişkenleri öncelikli kalır). */
export function loadDotEnv(): void {
  const file = path.resolve(import.meta.dirname, '../../../.env');
  try {
    process.loadEnvFile(file);
  } catch {
    // .env yoksa sorun değil; değerler ortamdan gelir.
  }
}
