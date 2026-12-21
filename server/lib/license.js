// Signed licenses. The server signs with a private ECDSA P-256 key; the app verifies
// with the public key (WebCrypto), so it can check the license even when offline.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function loadKeys(dataDir) {
  const privFile = path.join(dataDir, 'license-private.pem');
  if (!fs.existsSync(privFile)) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    fs.writeFileSync(privFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    console.log('[license] Generated a new signing key at', privFile, '- BACK THIS FILE UP.');
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(privFile));
  const publicKey = crypto.createPublicKey(privateKey);
  const jwk = publicKey.export({ format: 'jwk' });
  return { privateKey, publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
}

export function signToken(privateKey, payload) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign('sha256', Buffer.from(body), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${body}.${b64u(sig)}`;
}

export function verifyToken(privateKey, token) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const pub = crypto.createPublicKey(privateKey);
  const ok = crypto.verify('sha256', Buffer.from(body), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
  if (!ok) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString()); } catch { return null; }
}
