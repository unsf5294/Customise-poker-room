// Random ids and secrets. Uses only the Web Crypto API, so it runs on the server and in the
// browser (the practice game runs a Room in the browser).

const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // no 0/o/1/l, easy to read aloud

function randomBytes(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Short, readable random id (for game ids and player ids). */
export function shortId(len = 8): string {
  let s = "";
  for (const b of randomBytes(len)) s += ALPHABET[b & 31];
  return s;
}

/** Long random secret for admin keys and seat tokens (32 base64url characters). */
export function secret(): string {
  let bin = "";
  for (const b of randomBytes(24)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** String comparison whose time does not depend on where the strings differ. */
export function safeEqual(a: string, b: string): boolean {
  const n = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
