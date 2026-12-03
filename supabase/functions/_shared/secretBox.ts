// Encrypts short secrets (the chairperson's SMTP password) with AES-256-GCM.
// Plain WebCrypto, so it runs in the edge function and in the unit tests.
//
// Format: "v1:<base64 iv>:<base64 ciphertext+tag>". A fresh random 12-byte
// IV per encryption; GCM's tag makes any change to the stored text fail to
// decrypt instead of giving a wrong password.

const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Import a 32-byte key given as base64 (the DUTY_MAIL_KEY secret). */
export async function importKey(base64Key: string | undefined | null): Promise<CryptoKey> {
  if (!base64Key) throw new Error('The mail encryption key (DUTY_MAIL_KEY) is not set on the server.');
  let raw: Uint8Array;
  try {
    raw = fromB64(base64Key.trim());
  } catch {
    throw new Error('The mail encryption key (DUTY_MAIL_KEY) is not valid base64.');
  }
  if (raw.length !== 32) throw new Error('The mail encryption key (DUTY_MAIL_KEY) must be 32 bytes.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(key: CryptoKey, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)));
  return `v1:${toB64(iv)}:${toB64(ct)}`;
}

export async function decryptSecret(key: CryptoKey, stored: string): Promise<string> {
  const [v, iv, ct] = stored.split(':');
  if (v !== 'v1' || !iv || !ct) throw new Error('The saved mail password is in an unknown format. Please enter it again.');
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) }, key, fromB64(ct));
    return dec.decode(plain);
  } catch {
    throw new Error('The saved mail password could not be decrypted (was the server key changed?). Please enter it again.');
  }
}
