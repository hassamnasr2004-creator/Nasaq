import { SignedSession, UserAccount } from '../types/wardrobe';

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_KEY_BITS = 256;

const encoder = new TextEncoder();

export type HmacSigningKey = CryptoKey | { readonly __fallbackHmacBytes: Uint8Array };

function hasSubtleCrypto(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle !== 'undefined'
  );
}

function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/* ============================================================================
   PURE-JS FIPS 180-4 SHA-256 / HMAC-SHA256 / PBKDF2 FALLBACK
   Only invoked if `crypto.subtle` is unavailable (e.g. non-HTTPS LAN phone access).
   Produces bit-for-bit identical digests to native Web Crypto API.
   ============================================================================ */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Sync(input: Uint8Array): Uint8Array {
  const len = input.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[len] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, h0, false);
  outDv.setUint32(4, h1, false);
  outDv.setUint32(8, h2, false);
  outDv.setUint32(12, h3, false);
  outDv.setUint32(16, h4, false);
  outDv.setUint32(20, h5, false);
  outDv.setUint32(24, h6, false);
  outDv.setUint32(28, h7, false);
  return out;
}

function hmacSha256Sync(keyBytes: Uint8Array, message: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = keyBytes.length > blockSize ? sha256Sync(keyBytes) : keyBytes;
  const oPad = new Uint8Array(blockSize + 32);
  const iPad = new Uint8Array(blockSize + message.length);
  for (let i = 0; i < blockSize; i++) {
    const kb = i < k.length ? k[i] : 0;
    oPad[i] = kb ^ 0x5c;
    iPad[i] = kb ^ 0x36;
  }
  iPad.set(message, blockSize);
  const inner = sha256Sync(iPad);
  oPad.set(inner, blockSize);
  return sha256Sync(oPad);
}

function pbkdf2Sha256Sync(
  passwordBytes: Uint8Array,
  saltBytes: Uint8Array,
  iterations: number
): Uint8Array {
  const block = new Uint8Array(saltBytes.length + 4);
  block.set(saltBytes);
  block[saltBytes.length] = 0;
  block[saltBytes.length + 1] = 0;
  block[saltBytes.length + 2] = 0;
  block[saltBytes.length + 3] = 1;

  let u = hmacSha256Sync(passwordBytes, block);
  const result = new Uint8Array(u);
  for (let i = 1; i < iterations; i++) {
    u = hmacSha256Sync(passwordBytes, u);
    for (let j = 0; j < 32; j++) {
      result[j] ^= u[j];
    }
  }
  return result;
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  if (hasSubtleCrypto()) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data.buffer as ArrayBuffer);
    return new Uint8Array(digest);
  }
  return sha256Sync(data);
}

async function derivePbkdf2Bits256(secret: string, saltBytes: Uint8Array): Promise<Uint8Array> {
  const secretBytes = encoder.encode(secret);
  if (hasSubtleCrypto()) {
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      secretBytes,
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await globalThis.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes.buffer as ArrayBuffer,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
      },
      keyMaterial,
      DERIVED_KEY_BITS
    );
    return new Uint8Array(derivedBits);
  }
  return pbkdf2Sha256Sync(secretBytes, saltBytes, PBKDF2_ITERATIONS);
}

/** Constant-time byte comparison to prevent timing leakage */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function generateRandomHex(byteLength = 16): string {
  return bytesToHex(getRandomBytes(byteLength));
}

export function generateSaltBase64(): string {
  return bytesToBase64(getRandomBytes(SALT_BYTES));
}

/**
 * Generates a non-extractable HMAC-SHA256 CryptoKey when Web Crypto is available,
 * or a random 256-bit fallback key in non-secure contexts.
 */
export async function generateProtectedHmacKey(): Promise<HmacSigningKey> {
  if (hasSubtleCrypto()) {
    return globalThis.crypto.subtle.generateKey(
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify']
    );
  }
  return { __fallbackHmacBytes: getRandomBytes(32) };
}

function isFallbackKey(key: HmacSigningKey): key is { readonly __fallbackHmacBytes: Uint8Array } {
  return typeof key === 'object' && key !== null && '__fallbackHmacBytes' in key;
}

/**
 * Hashes a secret (password or Master PIN) using PBKDF2-HMAC-SHA256 with 100,000 iterations
 * and a unique 16-byte cryptographic salt.
 */
export async function hashSecretPBKDF2(
  secret: string,
  saltBase64?: string
): Promise<{ hash: string; salt: string }> {
  const salt = saltBase64 ?? generateSaltBase64();
  const saltBytes = base64ToBytes(salt);
  const derived = await derivePbkdf2Bits256(secret, saltBytes);
  return {
    hash: bytesToBase64(derived),
    salt,
  };
}

export async function verifySecretPBKDF2(
  secret: string,
  expectedHashBase64: string,
  saltBase64: string
): Promise<boolean> {
  try {
    const { hash } = await hashSecretPBKDF2(secret, saltBase64);
    const actualBytes = base64ToBytes(hash);
    const expectedBytes = base64ToBytes(expectedHashBase64);
    return timingSafeEqual(actualBytes, expectedBytes);
  } catch {
    return false;
  }
}

export async function signPayloadHMAC(key: HmacSigningKey, payload: string): Promise<string> {
  const data = encoder.encode(payload);
  if (isFallbackKey(key) || !hasSubtleCrypto()) {
    const raw = isFallbackKey(key) ? key.__fallbackHmacBytes : getRandomBytes(32);
    return bytesToBase64(hmacSha256Sync(raw, data));
  }
  const sigBuffer = await globalThis.crypto.subtle.sign('HMAC', key, data);
  return bytesToBase64(new Uint8Array(sigBuffer));
}

export async function verifyPayloadHMAC(
  key: HmacSigningKey,
  payload: string,
  signatureBase64: string
): Promise<boolean> {
  try {
    const sigBytes = base64ToBytes(signatureBase64);
    const data = encoder.encode(payload);
    if (isFallbackKey(key) || !hasSubtleCrypto()) {
      if (!isFallbackKey(key)) return false;
      const expected = hmacSha256Sync(key.__fallbackHmacBytes, data);
      return timingSafeEqual(sigBytes, expected);
    }
    return await globalThis.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      data
    );
  } catch {
    return false;
  }
}

/**
 * Canonical string for UserAccount integrity signing.
 * Protects id, username, role, accountStatus, and credential hashes against DevTools tampering.
 */
export function buildUserCanonicalPayload(
  user: Omit<UserAccount, 'hmacSignature' | 'lastLoginAt'>
): string {
  return [
    'USER_V1',
    user.id,
    user.username,
    user.fullName,
    user.role,
    user.accountStatus,
    user.passwordHash,
    user.passwordSalt,
    user.pinHash ?? '',
    user.pinSalt ?? '',
    String(user.createdAt),
  ].join('|');
}

export async function signUserAccount(
  key: HmacSigningKey,
  user: Omit<UserAccount, 'hmacSignature'>
): Promise<UserAccount> {
  const canonical = buildUserCanonicalPayload(user);
  const hmacSignature = await signPayloadHMAC(key, canonical);
  return { ...user, hmacSignature };
}

export async function verifyUserAccountIntegrity(
  key: HmacSigningKey,
  user: UserAccount
): Promise<boolean> {
  if (!user || !user.hmacSignature) return false;
  const canonical = buildUserCanonicalPayload(user);
  return verifyPayloadHMAC(key, canonical, user.hmacSignature);
}

export function buildSessionCanonicalPayload(
  session: Omit<SignedSession, 'hmacSignature'>
): string {
  return [
    'SESSION_V1',
    session.sessionId,
    session.userId,
    session.role,
    String(session.issuedAt),
    session.nonce,
  ].join('|');
}

export async function createSignedSession(
  key: HmacSigningKey,
  user: UserAccount
): Promise<SignedSession> {
  const base: Omit<SignedSession, 'hmacSignature'> = {
    sessionId: `sess_${generateRandomHex(12)}`,
    userId: user.id,
    role: user.role,
    issuedAt: Date.now(),
    nonce: generateRandomHex(12),
  };
  const hmacSignature = await signPayloadHMAC(key, buildSessionCanonicalPayload(base));
  return { ...base, hmacSignature };
}

export async function verifySignedSession(
  key: HmacSigningKey,
  session: SignedSession | null
): Promise<boolean> {
  if (!session || !session.hmacSignature) return false;
  return verifyPayloadHMAC(key, buildSessionCanonicalPayload(session), session.hmacSignature);
}

/**
 * Deterministic 64-char hex SHA-256 hash of a normalized user name.
 */
export async function deriveNameKeyHex(normalizedName: string): Promise<string> {
  const digest = await sha256Bytes(encoder.encode(`KHIZANATI_NAME_V1|${normalizedName}`));
  return bytesToHex(digest);
}

/**
 * Deterministic 256-bit (64-char hex) PBKDF2-HMAC-SHA256 cloud vault capability ID (V2).
 * Keyed uniquely on the password so:
 * - Multiple users can share the same display name with distinct passwords.
 * - No two users can ever register the exact same password.
 * - Reproducible identically across laptop, phone, and any browser.
 */
export async function derivePasswordVaultIdHex(password: string): Promise<string> {
  const saltDigest = await sha256Bytes(encoder.encode('KHIZANATI_PWD_VAULT_V2'));
  const derived = await derivePbkdf2Bits256(password, saltDigest);
  return bytesToHex(derived);
}

/**
 * Legacy V1 cloud vault capability ID (name + password) retained solely
 * for automatic seamless migration into V2 password-unique vaults.
 */
export async function deriveVaultIdHex(normalizedName: string, password: string): Promise<string> {
  const saltDigest = await sha256Bytes(encoder.encode(`KHIZANATI_VAULT_V1|${normalizedName}`));
  const derived = await derivePbkdf2Bits256(password, saltDigest);
  return bytesToHex(derived);
}
