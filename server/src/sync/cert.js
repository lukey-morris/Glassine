// A self-signed certificate for the iPhone connection. No certificate authority vouches for a
// computer on a home network, so the phone learns this certificate's fingerprint from the pairing
// QR code and refuses to talk to anything else.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  const len = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), body]);
};
const seq = (...p) => der(0x30, ...p);
const oid = (hex) => der(0x06, Buffer.from(hex, 'hex'));
const ECDSA_SHA256 = seq(oid('2a8648ce3d040302'));
const time = (d) => der(0x18, Buffer.from(d.toISOString().replace(/[-:T]|\.\d+/g, ''))); // GeneralizedTime

/** PEM key and certificate (P-256, SHA-256) for `name`, valid for 20 years. */
export function selfSigned(name) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const serial = crypto.randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40; // positive, and no leading zero byte
  const subject = seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(name)))));
  const now = Date.now(), day = 86400000;
  const altName = seq(oid('551d11'), der(0x04, seq(der(0x82, Buffer.from(name)))));
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), ECDSA_SHA256, subject,
    seq(time(new Date(now - day)), time(new Date(now + 20 * 365 * day))), subject,
    publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, seq(altName)),
  );
  const cert = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`,
  };
}

/** The saved identity, made on first use. Its fingerprint is the SHA-256 of the DER certificate, in hex. */
export function loadIdentity(dataDir) {
  const file = path.join(dataDir, 'phone-sync.pem');
  let pem;
  try { pem = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const made = selfSigned('glassine.local');
    pem = made.key + made.cert;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, pem, { mode: 0o600 });
  }
  const at = pem.indexOf('-----BEGIN CERTIFICATE-----');
  const cert = pem.slice(at);
  return { key: pem.slice(0, at), cert, fingerprint: crypto.createHash('sha256').update(new crypto.X509Certificate(cert).raw).digest('hex') };
}
