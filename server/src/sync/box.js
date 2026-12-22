// Messages left on the relay for the other side. Both ends derive the same box name and key from the
// token made when the phone was paired: the phone has the token, the computer has its hash.
import crypto from 'node:crypto';

export const boxId = (tokenHash) => crypto.createHash('sha256').update(`glassine-box:${tokenHash}`).digest('hex').slice(0, 32);
const boxKey = (tokenHash) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(tokenHash, 'hex'), Buffer.alloc(0), 'glassine-relay-v1', 32));

/** AES-256-GCM as nonce, ciphertext, tag, like CryptoKit's `combined`. The file's name is authenticated too, so files can't be swapped. */
export function seal(tokenHash, name, data) {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', boxKey(tokenHash), nonce);
  c.setAAD(Buffer.from(name));
  return Buffer.concat([nonce, c.update(data), c.final(), c.getAuthTag()]);
}
export function open(tokenHash, name, sealed) {
  if (sealed.length < 28) throw new Error('Too short');
  const d = crypto.createDecipheriv('aes-256-gcm', boxKey(tokenHash), sealed.subarray(0, 12));
  d.setAAD(Buffer.from(name));
  d.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]);
}
