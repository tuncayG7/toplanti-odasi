import { setScryptCostForTesting } from '../src/modules/auth/password.js';

// Testleri hızlandırmak için düşük maliyetli scrypt (üretimde N=2^15, r=8, p=3).
setScryptCostForTesting({ N: 2 ** 10, r: 8, p: 1 });
