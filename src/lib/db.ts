import {
  AccountStatus,
  ClothingItem,
  CooldownLockRecord,
  SignedSession,
  UserAccount,
  WornOutfitRecord,
} from '../types/wardrobe';
import {
  createSignedSession,
  generateProtectedHmacKey,
  generateRandomHex,
  hashSecretPBKDF2,
  signPayloadHMAC,
  signUserAccount,
  verifyPayloadHMAC,
  verifySecretPBKDF2,
  verifySignedSession,
  verifyUserAccountIntegrity,
} from './crypto';

const DB_NAME = 'khizanati_enterprise_db_v1';
const DB_VERSION = 1;

const KEYS_STORE = 'systemKeys';
const META_STORE = 'securityMeta';
const USERS_STORE = 'users';
const ITEMS_STORE = 'wardrobeItems';
const HISTORY_STORE = 'outfitHistory';
const COOLDOWN_STORE = 'cooldownLocks';

const MASTER_HMAC_KEY_ID = 'master_hmac_key';
const ADMIN_SEAL_ID = 'admin_seal';
const BRUTE_FORCE_ID = 'brute_force_state';
const ACTIVE_SESSION_ID = 'active_device_session';

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

export const BLOCKED_ACCOUNT_ERROR_AR =
  'عفواً، تم تعطيل أو قفل هذا الحساب بواسطة مدير النظام ولا يمكن الدخول';
export const TAMPER_DETECTED_ERROR_AR =
  'تنبيه أمني: تم رصد تعديل غير مصرح به في بيانات الحساب أو الصلاحيات، وتم إغلاق الجلسة تلقائياً.';

export type AuthErrorCode =
  | 'USER_NOT_FOUND'
  | 'USER_EXISTS'
  | 'INVALID_CREDENTIALS'
  | 'LOCKED_OUT'
  | 'ACCOUNT_BLOCKED'
  | 'TAMPERED'
  | 'VALIDATION';

export class AuthError extends Error {
  code: AuthErrorCode;

  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

interface BruteForceRecord {
  id: string;
  failedAttempts: number;
  lockoutUntil: number;
  hmacSignature: string;
}

interface AdminSealRecord {
  id: string;
  sealed: boolean;
  adminUserId: string;
  sealedAt: number;
  hmacSignature: string;
}

interface PersistedSessionRecord {
  id: string;
  session: SignedSession;
}

export interface SessionVerificationResult {
  valid: boolean;
  reason?: 'INVALID_SESSION' | 'TAMPERED' | 'ACCOUNT_BLOCKED';
  user?: UserAccount;
}

export interface UserWithStats {
  user: UserAccount;
  itemsCount: number;
  outfitsCount: number;
  integrityValid: boolean;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('المتصفح لا يدعم IndexedDB'));
      return;
    }

    const req = window.indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEYS_STORE)) {
        db.createObjectStore(KEYS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(USERS_STORE)) {
        const store = db.createObjectStore(USERS_STORE, { keyPath: 'id' });
        store.createIndex('username', 'username', { unique: true });
        store.createIndex('role', 'role', { unique: false });
      }
      if (!db.objectStoreNames.contains(ITEMS_STORE)) {
        const store = db.createObjectStore(ITEMS_STORE, { keyPath: 'id' });
        store.createIndex('userId', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(HISTORY_STORE)) {
        const store = db.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
        store.createIndex('userId', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(COOLDOWN_STORE)) {
        const store = db.createObjectStore(COOLDOWN_STORE, { keyPath: 'id' });
        store.createIndex('userId', 'userId', { unique: false });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح قاعدة البيانات الآمنة'));
  });

  return dbPromise;
}

function txGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      })
  );
}

function txGetAll<T>(storeName: string): Promise<T[]> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as T[]) || []);
        req.onerror = () => reject(req.error);
      })
  );
}

function txGetAllByIndex<T>(
  storeName: string,
  indexName: string,
  value: IDBValidKey
): Promise<T[]> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const idx = tx.objectStore(storeName).index(indexName);
        const req = idx.getAll(value);
        req.onsuccess = () => resolve((req.result as T[]) || []);
        req.onerror = () => reject(req.error);
      })
  );
}

function txPut<T>(storeName: string, record: T): Promise<void> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function txDelete(storeName: string, key: IDBValidKey): Promise<void> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

async function getOrCreateMasterHmacKey(): Promise<CryptoKey> {
  const existing = await txGet<{ id: string; key: CryptoKey }>(KEYS_STORE, MASTER_HMAC_KEY_ID);
  if (existing?.key) return existing.key;
  const freshKey = await generateProtectedHmacKey();
  await txPut(KEYS_STORE, { id: MASTER_HMAC_KEY_ID, key: freshKey });
  return freshKey;
}

function normalizeUsername(username: string): string {
  return username.trim().replace(/\s+/g, ' ').toLowerCase();
}

/* ============================================================================
   BRUTE-FORCE PROTECTION (5 ATTEMPTS -> 5 MINUTES LOCKOUT, SIGNED IN IDB)
   ============================================================================ */

export async function getBruteForceStatus(): Promise<{
  failedAttempts: number;
  lockoutUntil: number;
  isLockedOut: boolean;
  remainingMs: number;
}> {
  const hmacKey = await getOrCreateMasterHmacKey();
  const record = await txGet<BruteForceRecord>(META_STORE, BRUTE_FORCE_ID);
  if (!record) {
    return { failedAttempts: 0, lockoutUntil: 0, isLockedOut: false, remainingMs: 0 };
  }

  const canonical = `BF_V1|${record.failedAttempts}|${record.lockoutUntil}`;
  const sigOk = await verifyPayloadHMAC(hmacKey, canonical, record.hmacSignature);

  // If someone tampered with the lockout counter in DevTools, enforce lockout!
  if (!sigOk) {
    const forcedUntil = Date.now() + LOCKOUT_DURATION_MS;
    await saveBruteForceState(MAX_FAILED_ATTEMPTS, forcedUntil);
    return {
      failedAttempts: MAX_FAILED_ATTEMPTS,
      lockoutUntil: forcedUntil,
      isLockedOut: true,
      remainingMs: LOCKOUT_DURATION_MS,
    };
  }

  const now = Date.now();
  if (record.lockoutUntil > now) {
    return {
      failedAttempts: record.failedAttempts,
      lockoutUntil: record.lockoutUntil,
      isLockedOut: true,
      remainingMs: record.lockoutUntil - now,
    };
  }

  // Lockout expired cleanly
  if (record.lockoutUntil > 0 && record.lockoutUntil <= now) {
    await saveBruteForceState(0, 0);
    return { failedAttempts: 0, lockoutUntil: 0, isLockedOut: false, remainingMs: 0 };
  }

  return {
    failedAttempts: record.failedAttempts,
    lockoutUntil: 0,
    isLockedOut: false,
    remainingMs: 0,
  };
}

async function saveBruteForceState(failedAttempts: number, lockoutUntil: number): Promise<void> {
  const hmacKey = await getOrCreateMasterHmacKey();
  const canonical = `BF_V1|${failedAttempts}|${lockoutUntil}`;
  const hmacSignature = await signPayloadHMAC(hmacKey, canonical);
  await txPut<BruteForceRecord>(META_STORE, {
    id: BRUTE_FORCE_ID,
    failedAttempts,
    lockoutUntil,
    hmacSignature,
  });
}

async function recordFailedLoginAttempt(): Promise<{
  failedAttempts: number;
  lockoutUntil: number;
  isLockedOut: boolean;
}> {
  const current = await getBruteForceStatus();
  const nextCount = current.failedAttempts + 1;
  const lockoutUntil = nextCount >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_DURATION_MS : 0;
  await saveBruteForceState(nextCount, lockoutUntil);
  return {
    failedAttempts: nextCount,
    lockoutUntil,
    isLockedOut: lockoutUntil > Date.now(),
  };
}

/* ============================================================================
   MASTER ADMIN INITIALIZATION & AUTHENTICATION
   ============================================================================ */

export async function isSuperAdminInitialized(): Promise<boolean> {
  const seal = await txGet<AdminSealRecord>(META_STORE, ADMIN_SEAL_ID);
  if (seal?.sealed) return true;
  const users = await txGetAll<UserAccount>(USERS_STORE);
  return users.some((u) => u.role === 'SUPER_ADMIN');
}

export async function initializeSuperAdmin(params: {
  fullName: string;
  username: string;
  password: string;
  masterPin: string;
}): Promise<{ user: UserAccount; session: SignedSession }> {
  const alreadyInitialized = await isSuperAdminInitialized();
  if (alreadyInitialized) {
    throw new Error('تم تهيئة حساب المدير العام مسبقاً، والتسجيل الإداري مغلق نهائياً.');
  }

  const fullName = params.fullName.trim();
  const username = normalizeUsername(params.username);
  if (fullName.length < 2) throw new Error('يرجى إدخال الاسم الكامل للمدير العام.');
  if (username.length < 3 || !/^[a-z0-9._-]+$/.test(username)) {
    throw new Error('اسم المستخدم يجب أن يكون 3 أحرف إنجليزية أو أرقام على الأقل بدون مسافات.');
  }
  if (params.password.length < 8) {
    throw new Error('كلمة مرور المدير العام يجب ألا تقل عن 8 أحرف.');
  }
  if (!/^\d{4,8}$/.test(params.masterPin.trim())) {
    throw new Error('رمز الأمان الرئيسي (Master PIN) يجب أن يتكون من 4 إلى 8 أرقام.');
  }

  const hmacKey = await getOrCreateMasterHmacKey();
  const pwd = await hashSecretPBKDF2(params.password);
  const pin = await hashSecretPBKDF2(params.masterPin.trim());

  const now = Date.now();
  const unsignedUser: Omit<UserAccount, 'hmacSignature'> = {
    id: `admin_${generateRandomHex(10)}`,
    fullName,
    username,
    role: 'SUPER_ADMIN',
    accountStatus: 'ACTIVE',
    passwordHash: pwd.hash,
    passwordSalt: pwd.salt,
    pinHash: pin.hash,
    pinSalt: pin.salt,
    createdAt: now,
    lastLoginAt: now,
  };

  const signedUser = await signUserAccount(hmacKey, unsignedUser);
  await txPut(USERS_STORE, signedUser);

  const sealPayload = `SEAL_V1|true|${signedUser.id}|${now}`;
  const sealSig = await signPayloadHMAC(hmacKey, sealPayload);
  await txPut<AdminSealRecord>(META_STORE, {
    id: ADMIN_SEAL_ID,
    sealed: true,
    adminUserId: signedUser.id,
    sealedAt: now,
    hmacSignature: sealSig,
  });

  const session = await createSignedSession(hmacKey, signedUser);
  await saveActiveDeviceSession(session);
  return { user: signedUser, session };
}

export async function registerStandardUser(params: {
  fullName: string;
  password: string;
}): Promise<{ user: UserAccount; session: SignedSession }> {
  const fullName = params.fullName.trim().replace(/\s+/g, ' ');
  const username = normalizeUsername(fullName);

  if (fullName.length < 2) {
    throw new AuthError('VALIDATION', 'يرجى إدخال اسم لا يقل عن حرفين.');
  }
  if (fullName.length > 60) {
    throw new AuthError('VALIDATION', 'الاسم طويل جداً، يرجى اختصاره إلى 60 حرفاً كحد أقصى.');
  }
  if (params.password.length < 6) {
    throw new AuthError('VALIDATION', 'كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.');
  }

  const existingByIndex = await txGetAllByIndex<UserAccount>(USERS_STORE, 'username', username);
  const allUsers = existingByIndex.length > 0 ? existingByIndex : await txGetAll<UserAccount>(USERS_STORE);
  const alreadyExists = allUsers.some(
    (u) => normalizeUsername(u.username) === username || normalizeUsername(u.fullName) === username
  );
  if (alreadyExists) {
    throw new AuthError('USER_EXISTS', 'هذا الاسم مسجل بالفعل، يمكنك تسجيل الدخول مباشرة.');
  }

  const hmacKey = await getOrCreateMasterHmacKey();
  const pwd = await hashSecretPBKDF2(params.password);
  const now = Date.now();

  // Strictly hardcode role='USER' and status='ACTIVE'
  const unsignedUser: Omit<UserAccount, 'hmacSignature'> = {
    id: `usr_${generateRandomHex(10)}`,
    fullName,
    username,
    role: 'USER',
    accountStatus: 'ACTIVE',
    passwordHash: pwd.hash,
    passwordSalt: pwd.salt,
    createdAt: now,
    lastLoginAt: now,
  };

  const signedUser = await signUserAccount(hmacKey, unsignedUser);
  await txPut(USERS_STORE, signedUser);
  const session = await createSignedSession(hmacKey, signedUser);
  await saveActiveDeviceSession(session);
  return { user: signedUser, session };
}

export async function authenticateUser(params: {
  username: string;
  password: string;
}): Promise<{ user: UserAccount; session: SignedSession }> {
  const bf = await getBruteForceStatus();
  if (bf.isLockedOut) {
    const mins = Math.ceil(bf.remainingMs / 60000);
    throw new AuthError(
      'LOCKED_OUT',
      `تم قفل تسجيل الدخول مؤقتاً بسبب محاولات فاشلة متكررة. حاول بعد ${mins} دقيقة.`
    );
  }

  const normalized = normalizeUsername(params.username);
  if (normalized.length < 2) {
    throw new AuthError('VALIDATION', 'يرجى إدخال الاسم.');
  }

  const matches = await txGetAllByIndex<UserAccount>(USERS_STORE, 'username', normalized);
  let user: UserAccount | undefined = matches[0];

  // Fallback match by normalized fullName for accounts registered earlier
  if (!user) {
    const allUsers = await txGetAll<UserAccount>(USERS_STORE);
    user = allUsers.find(
      (u) => normalizeUsername(u.fullName) === normalized || normalizeUsername(u.username) === normalized
    );
  }

  if (!user) {
    throw new AuthError(
      'USER_NOT_FOUND',
      'هذا الاسم غير مسجل بعد. إذا كنت مستخدماً جديداً، يمكنك إنشاء حساب جديد الآن.'
    );
  }

  const hmacKey = await getOrCreateMasterHmacKey();

  // 1. Verify HMAC-SHA256 integrity BEFORE allowing login
  const integrityOk = await verifyUserAccountIntegrity(hmacKey, user);
  if (!integrityOk) {
    throw new AuthError('TAMPERED', TAMPER_DETECTED_ERROR_AR);
  }

  // 2. Verify password via PBKDF2
  const pwdValid = await verifySecretPBKDF2(params.password, user.passwordHash, user.passwordSalt);
  if (!pwdValid) {
    const fail = await recordFailedLoginAttempt();
    if (fail.isLockedOut) {
      throw new AuthError(
        'LOCKED_OUT',
        'تم استنفاد 5 محاولات خاطئة. تم قفل تسجيل الدخول لمدة 5 دقائق.'
      );
    }
    throw new AuthError(
      'INVALID_CREDENTIALS',
      `كلمة المرور غير صحيحة (${fail.failedAttempts}/${MAX_FAILED_ATTEMPTS} محاولات).`
    );
  }

  // 3. Real-time account status enforcement (DISABLED / LOCKED strictly blocked)
  if (user.accountStatus === 'DISABLED' || user.accountStatus === 'LOCKED') {
    throw new AuthError('ACCOUNT_BLOCKED', BLOCKED_ACCOUNT_ERROR_AR);
  }

  // 4. Reset brute-force counter & record last login
  await saveBruteForceState(0, 0);
  const updatedUser: UserAccount = {
    ...user,
    lastLoginAt: Date.now(),
  };
  await txPut(USERS_STORE, updatedUser);

  const session = await createSignedSession(hmacKey, updatedUser);
  await saveActiveDeviceSession(session);
  return { user: updatedUser, session };
}

/* ============================================================================
   PERSISTENT DEVICE SESSION (HMAC-SIGNED IN INDEXEDDB)
   ============================================================================ */

export async function saveActiveDeviceSession(session: SignedSession): Promise<void> {
  await txPut<PersistedSessionRecord>(META_STORE, {
    id: ACTIVE_SESSION_ID,
    session,
  });
  // Request persistent storage on mobile browsers so the device keeps the session & wardrobe
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

export async function clearActiveDeviceSession(): Promise<void> {
  try {
    await txDelete(META_STORE, ACTIVE_SESSION_ID);
  } catch {
    // Ignore storage cleanup error on logout
  }
}

export async function restorePersistedSession(): Promise<{
  valid: boolean;
  reason?: 'NO_SESSION' | 'INVALID_SESSION' | 'TAMPERED' | 'ACCOUNT_BLOCKED';
  user?: UserAccount;
  session?: SignedSession;
}> {
  const record = await txGet<PersistedSessionRecord>(META_STORE, ACTIVE_SESSION_ID);
  if (!record?.session) {
    return { valid: false, reason: 'NO_SESSION' };
  }

  const check = await verifyActiveSessionAndUser(record.session);
  if (!check.valid || !check.user) {
    await clearActiveDeviceSession();
    return {
      valid: false,
      reason: check.reason ?? 'INVALID_SESSION',
    };
  }

  return {
    valid: true,
    user: check.user,
    session: record.session,
  };
}

/**
 * Cryptographically verifies active session token + live IndexedDB user record +
 * HMAC integrity + accountStatus on every privileged read/action/render.
 */
export async function verifyActiveSessionAndUser(
  session: SignedSession | null
): Promise<SessionVerificationResult> {
  if (!session) return { valid: false, reason: 'INVALID_SESSION' };

  const hmacKey = await getOrCreateMasterHmacKey();
  const sessionSigOk = await verifySignedSession(hmacKey, session);
  if (!sessionSigOk) {
    return { valid: false, reason: 'TAMPERED' };
  }

  const user = await txGet<UserAccount>(USERS_STORE, session.userId);
  if (!user) {
    return { valid: false, reason: 'INVALID_SESSION' };
  }

  const userSigOk = await verifyUserAccountIntegrity(hmacKey, user);
  if (!userSigOk) {
    return { valid: false, reason: 'TAMPERED' };
  }

  // Detect any mismatch between session role and signed user role
  if (user.role !== session.role) {
    return { valid: false, reason: 'TAMPERED' };
  }

  // Verify admin seal integrity if role claims SUPER_ADMIN
  if (user.role === 'SUPER_ADMIN') {
    const seal = await txGet<AdminSealRecord>(META_STORE, ADMIN_SEAL_ID);
    if (!seal || seal.adminUserId !== user.id) {
      return { valid: false, reason: 'TAMPERED' };
    }
    const sealPayload = `SEAL_V1|${seal.sealed}|${seal.adminUserId}|${seal.sealedAt}`;
    const sealOk = await verifyPayloadHMAC(hmacKey, sealPayload, seal.hmacSignature);
    if (!sealOk) {
      return { valid: false, reason: 'TAMPERED' };
    }
  }

  if (user.accountStatus !== 'ACTIVE') {
    return { valid: false, reason: 'ACCOUNT_BLOCKED' };
  }

  return { valid: true, user };
}

async function assertTenantAccess(
  session: SignedSession | null,
  targetUserId: string
): Promise<UserAccount> {
  const check = await verifyActiveSessionAndUser(session);
  if (!check.valid || !check.user) {
    if (check.reason === 'ACCOUNT_BLOCKED') throw new Error(BLOCKED_ACCOUNT_ERROR_AR);
    if (check.reason === 'TAMPERED') throw new Error(TAMPER_DETECTED_ERROR_AR);
    throw new Error('الجلسة غير صالحة، يرجى تسجيل الدخول من جديد.');
  }

  // Strict multi-tenant isolation: standard users can ONLY access their own userId
  if (check.user.role !== 'SUPER_ADMIN' && check.user.id !== targetUserId) {
    throw new Error('صلاحية مرفوضة: لا يمكنك الوصول إلى بيانات مستخدم آخر.');
  }

  return check.user;
}

async function assertSuperAdmin(session: SignedSession | null): Promise<UserAccount> {
  const check = await verifyActiveSessionAndUser(session);
  if (!check.valid || !check.user) {
    if (check.reason === 'TAMPERED') throw new Error(TAMPER_DETECTED_ERROR_AR);
    throw new Error('صلاحية مرفوضة.');
  }
  if (check.user.role !== 'SUPER_ADMIN') {
    throw new Error('هذا الإجراء مخصص للمدير العام (المالك الرئيسي) فقط.');
  }
  return check.user;
}

/* ============================================================================
   PARTITIONED MULTI-TENANT WARDROBE, HISTORY & COOLDOWN OPERATIONS
   ============================================================================ */

export async function getUserWardrobeItems(
  session: SignedSession | null,
  targetUserId: string
): Promise<ClothingItem[]> {
  await assertTenantAccess(session, targetUserId);
  const items = await txGetAllByIndex<ClothingItem>(ITEMS_STORE, 'userId', targetUserId);
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveUserWardrobeItemsBatch(
  session: SignedSession | null,
  targetUserId: string,
  items: ClothingItem[]
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ITEMS_STORE, 'readwrite');
    const store = tx.objectStore(ITEMS_STORE);
    for (const item of items) {
      // Strictly bind record userId to targetUserId
      store.put({ ...item, userId: targetUserId });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateUserWardrobeItem(
  session: SignedSession | null,
  targetUserId: string,
  item: ClothingItem
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const existing = await txGet<ClothingItem>(ITEMS_STORE, item.id);
  if (existing && existing.userId !== targetUserId) {
    throw new Error('صلاحية مرفوضة: القطعة لا تنتمي لهذا الحساب.');
  }
  await txPut(ITEMS_STORE, { ...item, userId: targetUserId });
}

export async function deleteUserWardrobeItem(
  session: SignedSession | null,
  targetUserId: string,
  itemId: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const existing = await txGet<ClothingItem>(ITEMS_STORE, itemId);
  if (!existing) return;
  if (existing.userId !== targetUserId) {
    throw new Error('صلاحية مرفوضة: لا يمكنك حذف قطعة لا تنتمي لهذا الحساب.');
  }
  await txDelete(ITEMS_STORE, itemId);
}

export async function getUserOutfitHistory(
  session: SignedSession | null,
  targetUserId: string
): Promise<WornOutfitRecord[]> {
  await assertTenantAccess(session, targetUserId);
  const records = await txGetAllByIndex<WornOutfitRecord>(HISTORY_STORE, 'userId', targetUserId);
  return records.sort((a, b) => {
    if (a.dateStr !== b.dateStr) return b.dateStr.localeCompare(a.dateStr);
    return b.wornAt - a.wornAt;
  });
}

export async function saveUserWornOutfitForDate(
  session: SignedSession | null,
  targetUserId: string,
  record: Omit<WornOutfitRecord, 'userId'>
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const existingAll = await txGetAllByIndex<WornOutfitRecord>(
    HISTORY_STORE,
    'userId',
    targetUserId
  );

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(HISTORY_STORE, 'readwrite');
    const store = tx.objectStore(HISTORY_STORE);
    for (const old of existingAll) {
      if (old.dateStr === record.dateStr) {
        store.delete(old.id);
      }
    }
    store.put({ ...record, userId: targetUserId });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteUserHistoryEntry(
  session: SignedSession | null,
  targetUserId: string,
  recordId: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const existing = await txGet<WornOutfitRecord>(HISTORY_STORE, recordId);
  if (!existing) return;
  if (existing.userId !== targetUserId) {
    throw new Error('صلاحية مرفوضة.');
  }
  await txDelete(HISTORY_STORE, recordId);
}

export async function getUserCooldownLocks(
  session: SignedSession | null,
  targetUserId: string
): Promise<CooldownLockRecord[]> {
  await assertTenantAccess(session, targetUserId);
  return txGetAllByIndex<CooldownLockRecord>(COOLDOWN_STORE, 'userId', targetUserId);
}

export async function setUserCooldownUnlock(
  session: SignedSession | null,
  targetUserId: string,
  itemIds: string[],
  dateStr: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(COOLDOWN_STORE, 'readwrite');
    const store = tx.objectStore(COOLDOWN_STORE);
    const now = Date.now();
    for (const itemId of itemIds) {
      const rec: CooldownLockRecord = {
        id: `${targetUserId}::${itemId}::${dateStr}`,
        userId: targetUserId,
        itemId,
        dateStr,
        unlockedManually: true,
        updatedAt: now,
      };
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* ============================================================================
   SUPER ADMIN EXCLUSIVE OPERATIONS
   ============================================================================ */

export async function adminListUsersWithStats(
  session: SignedSession | null
): Promise<UserWithStats[]> {
  await assertSuperAdmin(session);
  const hmacKey = await getOrCreateMasterHmacKey();
  const [users, allItems, allHistory] = await Promise.all([
    txGetAll<UserAccount>(USERS_STORE),
    txGetAll<ClothingItem>(ITEMS_STORE),
    txGetAll<WornOutfitRecord>(HISTORY_STORE),
  ]);

  const itemCounts = new Map<string, number>();
  for (const item of allItems) {
    itemCounts.set(item.userId, (itemCounts.get(item.userId) || 0) + 1);
  }
  const outfitCounts = new Map<string, number>();
  for (const rec of allHistory) {
    outfitCounts.set(rec.userId, (outfitCounts.get(rec.userId) || 0) + 1);
  }

  const results: UserWithStats[] = [];
  for (const user of users) {
    const integrityValid = await verifyUserAccountIntegrity(hmacKey, user);
    results.push({
      user,
      itemsCount: itemCounts.get(user.id) || 0,
      outfitsCount: outfitCounts.get(user.id) || 0,
      integrityValid,
    });
  }

  return results.sort((a, b) => {
    if (a.user.role === 'SUPER_ADMIN') return -1;
    if (b.user.role === 'SUPER_ADMIN') return 1;
    return b.user.createdAt - a.user.createdAt;
  });
}

export async function adminUpdateUserStatus(
  session: SignedSession | null,
  targetUserId: string,
  nextStatus: AccountStatus
): Promise<UserAccount> {
  const admin = await assertSuperAdmin(session);
  if (admin.id === targetUserId) {
    throw new Error('لا يمكن تعطيل أو قفل حساب المدير العام.');
  }

  const target = await txGet<UserAccount>(USERS_STORE, targetUserId);
  if (!target) throw new Error('المستخدم غير موجود.');
  if (target.role === 'SUPER_ADMIN') {
    throw new Error('لا يمكن تعديل حالة حساب المدير العام.');
  }

  const hmacKey = await getOrCreateMasterHmacKey();
  const { hmacSignature: _oldSig, ...base } = target;
  const resigned = await signUserAccount(hmacKey, {
    ...base,
    accountStatus: nextStatus,
  });
  await txPut(USERS_STORE, resigned);
  return resigned;
}

export async function adminResetUserPassword(
  session: SignedSession | null,
  targetUserId: string,
  newPassword: string,
  masterPin: string
): Promise<void> {
  const admin = await assertSuperAdmin(session);
  if (!admin.pinHash || !admin.pinSalt) {
    throw new Error('رمز الأمان الرئيسي غير مضبوط.');
  }

  const pinValid = await verifySecretPBKDF2(masterPin.trim(), admin.pinHash, admin.pinSalt);
  if (!pinValid) {
    throw new Error('رمز الأمان الرئيسي (Master PIN) غير صحيح.');
  }

  if (newPassword.length < 6) {
    throw new Error('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.');
  }

  const target = await txGet<UserAccount>(USERS_STORE, targetUserId);
  if (!target) throw new Error('المستخدم غير موجود.');

  const hmacKey = await getOrCreateMasterHmacKey();
  const pwd = await hashSecretPBKDF2(newPassword);
  const { hmacSignature: _oldSig, ...base } = target;
  const resigned = await signUserAccount(hmacKey, {
    ...base,
    passwordHash: pwd.hash,
    passwordSalt: pwd.salt,
  });
  await txPut(USERS_STORE, resigned);
}

export async function adminDeleteUserAndAllData(
  session: SignedSession | null,
  targetUserId: string,
  masterPin: string
): Promise<void> {
  const admin = await assertSuperAdmin(session);
  if (admin.id === targetUserId) {
    throw new Error('لا يمكن حذف حساب المدير العام.');
  }
  if (!admin.pinHash || !admin.pinSalt) {
    throw new Error('رمز الأمان الرئيسي غير مضبوط.');
  }

  const pinValid = await verifySecretPBKDF2(masterPin.trim(), admin.pinHash, admin.pinSalt);
  if (!pinValid) {
    throw new Error('رمز الأمان الرئيسي (Master PIN) غير صحيح.');
  }

  const target = await txGet<UserAccount>(USERS_STORE, targetUserId);
  if (!target || target.role === 'SUPER_ADMIN') {
    throw new Error('لا يمكن حذف هذا الحساب.');
  }

  const [userItems, userHistory, userLocks] = await Promise.all([
    txGetAllByIndex<ClothingItem>(ITEMS_STORE, 'userId', targetUserId),
    txGetAllByIndex<WornOutfitRecord>(HISTORY_STORE, 'userId', targetUserId),
    txGetAllByIndex<CooldownLockRecord>(COOLDOWN_STORE, 'userId', targetUserId),
  ]);

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(
      [USERS_STORE, ITEMS_STORE, HISTORY_STORE, COOLDOWN_STORE],
      'readwrite'
    );
    tx.objectStore(USERS_STORE).delete(targetUserId);
    const itemsStore = tx.objectStore(ITEMS_STORE);
    for (const i of userItems) itemsStore.delete(i.id);
    const histStore = tx.objectStore(HISTORY_STORE);
    for (const h of userHistory) histStore.delete(h.id);
    const lockStore = tx.objectStore(COOLDOWN_STORE);
    for (const l of userLocks) lockStore.delete(l.id);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
