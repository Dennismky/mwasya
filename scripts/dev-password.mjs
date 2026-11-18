// Makes the value for DEV_LOGIN_PASSWORD_HASH (developer sign-in on mwasya.site, see api/_lib/devLogin.ts).
// Usage: npm run dev-password -- 'your long password'
import { randomBytes, scryptSync } from 'node:crypto';

const pw = process.argv[2];
if (!pw || pw.length < 12) {
  console.error("Usage: npm run dev-password -- 'a password of 12 or more characters'");
  process.exit(1);
}
const salt = randomBytes(16);
const hash = scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
console.log(['scrypt', salt.toString('hex'), hash.toString('hex')].join('$'));
