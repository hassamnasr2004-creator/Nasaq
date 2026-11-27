import { SignedSession, UserAccount } from '../types/wardrobe';

const PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const DERIVED_KEY_BITS = 256;

const encoder = new TextEncoder();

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
  const bytes = new Uint8Array(byteLength);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSaltBase64(): string {
  const salt = new Uint8Array(SALT_BYTES);
  window.crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

/**
 * Generates a non-extractable HMAC-SHA256 CryptoKey stored inside IndexedDB.
 * Because `extractable` is false, DevTools scripts cannot export the raw key bytes
 * to forge signatures for tampered roles or account statuses.
 */
export async function generateProtectedHmacKey(): Promise<CryptoKey> {
  return window.crypto.subtle.generateKey(
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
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

  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_KEY_BITS
  );

  return {
    hash: bytesToBase64(new Uint8Array(derivedBits)),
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

export async function signPayloadHMAC(key: CryptoKey, payload: string): Promise<string> {
  const sigBuffer = await window.crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return bytesToBase64(new Uint8Array(sigBuffer));
}

export async function verifyPayloadHMAC(
  key: CryptoKey,
  payload: string,
  signatureBase64: string
): Promise<boolean> {
  try {
    const sigBytes = base64ToBytes(signatureBase64);
    return await window.crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer as ArrayBuffer,
      encoder.encode(payload)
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
  key: CryptoKey,
  user: Omit<UserAccount, 'hmacSignature'>
): Promise<UserAccount> {
  const canonical = buildUserCanonicalPayload(user);
  const hmacSignature = await signPayloadHMAC(key, canonical);
  return { ...user, hmacSignature };
}

export async function verifyUserAccountIntegrity(
  key: CryptoKey,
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
  key: CryptoKey,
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
  key: CryptoKey,
  session: SignedSession | null
): Promise<boolean> {
  if (!session || !session.hmacSignature) return false;
  return verifyPayloadHMAC(key, buildSessionCanonicalPayload(session), session.hmacSignature);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Deterministic 64-char hex SHA-256 hash of a normalized user name.
 * Used exclusively as a privacy-preserving uniqueness key in Firestore nameRegistry.
 */
export async function deriveNameKeyHex(normalizedName: string): Promise<string> {
  const digest = await window.crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`KHIZANATI_NAME_V1|${normalizedName}`)
  );
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Deterministic 256-bit (64-char hex) PBKDF2-HMAC-SHA256 cloud vault capability ID (V2).
 * Keyed uniquely on the password so:
 * - Multiple users can share the same display name with distinct passwords.
 * - No two users can ever register the exact same password.
 * - Reproducible identically across laptop, phone, and any browser.
 */
export async function derivePasswordVaultIdHex(password: string): Promise<string> {
  const saltDigest = await window.crypto.subtle.digest(
    'SHA-256',
    encoder.encode('KHIZANATI_PWD_VAULT_V2')
  );

  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltDigest,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_KEY_BITS
  );

  return bytesToHex(new Uint8Array(derivedBits));
}

/**
 * Legacy V1 cloud vault capability ID (name + password) retained solely
 * for automatic seamless migration into V2 password-unique vaults.
 */
export async function deriveVaultIdHex(normalizedName: string, password: string): Promise<string> {
  const saltDigest = await window.crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`KHIZANATI_VAULT_V1|${normalizedName}`)
  );

  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await window.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltDigest,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    DERIVED_KEY_BITS
  );

  return bytesToHex(new Uint8Array(derivedBits));
}

