import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Parola özeti: scrypt (Node yerleşik, ek bağımlılık yok). Parametreler özetin içinde saklanır;
 * böylece maliyet ileride artırılsa bile eski özetler doğrulanabilir.
 * Varsayılan değerler OWASP'ın scrypt önerisine uygundur (N=2^15, r=8, p=3).
 */
let cost = { N: 2 ** 15, r: 8, p: 3 };

/** Yalnızca testlerde hızlandırmak için kullanılır. */
export function setScryptCostForTesting(c: { N: number; r: number; p: number }): void {
  cost = c;
}

const KEY_LENGTH = 64;
const maxmemFor = (N: number, r: number) => 128 * N * r * 2 + 1024 * 1024;

function derive(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N, r, p, maxmem: maxmemFor(N, r) }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const { N, r, p } = cost;
  const key = await derive(password, salt, N, r, p);
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  // Bozuk/kötü niyetli parametrelerle aşırı bellek veya CPU kullanımı engellenir.
  if (!Number.isInteger(N) || N < 2 || N > 2 ** 20 || (N & (N - 1)) !== 0) return false;
  if (!Number.isInteger(r) || r < 1 || r > 16 || !Number.isInteger(p) || p < 1 || p > 16) return false;
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const expected = Buffer.from(parts[5] ?? '', 'base64');
  if (salt.length === 0 || expected.length !== KEY_LENGTH) return false;
  const actual = await derive(password, salt, N, r, p);
  return timingSafeEqual(actual, expected);
}

let dummyHash: string | undefined;
/** Kullanıcı bulunamadığında da aynı işlem süresini harcayarak kullanıcı adı sızmasını zorlaştırır. */
export async function dummyVerify(password: string): Promise<void> {
  dummyHash ??= await hashPassword('zaman-esitleme-icin-sahte-parola');
  await verifyPassword(password, dummyHash);
}

// Karışabilecek karakterler (0/O, 1/l/I) çıkarılmıştır.
const TEMP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
export function generateTemporaryPassword(length = 12): string {
  let out = '';
  for (let i = 0; i < length; i++) out += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  return out;
}
