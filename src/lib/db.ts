import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AccountStatus,
  ClothingItem,
  CooldownLockRecord,
  ExtractedColor,
  SignedSession,
  UserAccount,
  WornOutfitRecord,
} from '../types/wardrobe';
import {
  createSignedSession,
  deriveNameKeyHex,
  deriveVaultIdHex,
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
import { OperationType, db as firestoreDb, handleFirestoreError } from './firebase';
import { ensureCloudSafeImageDataUrl } from './imageProcessor';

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
export const CLOUD_MIGRATION_NOTICE_AR =
  'تمت ترقية التطبيق للمزامنة السحابية بين جميع الأجهزة — سجّل الدخول بالاسم وكلمة المرور مرة واحدة لمزامنة ملابسك تلقائياً مع هاتفك.';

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

interface MigrationFlagRecord {
  id: string;
  migratedAt: number;
  vaultId: string;
}

interface CloudVaultProfileDoc {
  vaultId: string;
  nameKey: string;
  fullName: string;
  role: 'USER';
  accountStatus: AccountStatus;
  createdAt?: Timestamp | number;
  lastLoginAt?: Timestamp | number;
}

export interface SessionVerificationResult {
  valid: boolean;
  reason?: 'INVALID_SESSION' | 'TAMPERED' | 'ACCOUNT_BLOCKED' | 'NEEDS_CLOUD_MIGRATION';
  user?: UserAccount;
}

export interface UserWithStats {
  user: UserAccount;
  itemsCount: number;
  outfitsCount: number;
  integrityValid: boolean;
}

export function isCloudVaultId(id: string): boolean {
  return /^[a-f0-9]{64}$/.test(id);
}

function sanitizeDocId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (cleaned.length >= 3) return cleaned;
  return `${prefix}_${generateRandomHex(8)}`;
}

function timestampToMs(val: Timestamp | number | undefined, fallback = Date.now()): number {
  if (typeof val === 'number') return val;
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  return fallback;
}

/* ============================================================================
   LOCAL INDEXEDDB ENGINE (DEVICE SESSION + LEGACY MIGRATION SOURCE)
   ============================================================================ */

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
   FIRESTORE PAYLOAD SANITIZERS (SYNCHRONIZED WITH firebase-blueprint.json)
   ============================================================================ */

function sanitizeColor(color: ExtractedColor): ExtractedColor {
  const hex = /^#[0-9a-fA-F]{6}$/.test(color.hex) ? color.hex : '#888888';
  const temp =
    color.temperature === 'warm' || color.temperature === 'cool' || color.temperature === 'neutral'
      ? color.temperature
      : 'neutral';
  return {
    r: Math.max(0, Math.min(255, Math.round(Number(color.r) || 0))),
    g: Math.max(0, Math.min(255, Math.round(Number(color.g) || 0))),
    b: Math.max(0, Math.min(255, Math.round(Number(color.b) || 0))),
    hex,
    h: Math.max(0, Math.min(360, Math.round(Number(color.h) || 0))),
    s: Math.max(0, Math.min(100, Math.round(Number(color.s) || 0))),
    l: Math.max(0, Math.min(100, Math.round(Number(color.l) || 0))),
    name: (color.name || 'محايد').trim().slice(0, 40) || 'محايد',
    isNeutral: Boolean(color.isNeutral),
    temperature: temp,
    family: color.family || 'grey',
  };
}

async function buildCloudItemPayload(vaultId: string, item: ClothingItem) {
  const safeId = sanitizeDocId(item.id, 'item');
  const safeImageUrl = await ensureCloudSafeImageDataUrl(item.imageDataUrl);
  const safeName = (item.name || 'قطعة ملابس').trim().slice(0, 120) || 'قطعة ملابس';
  const safePattern = item.pattern === 'patterned' ? 'patterned' : 'solid';
  const safeVariance = Math.max(0, Math.min(1000, Number(item.textureVariance) || 10));
  const safeCreatedAt = typeof item.createdAt === 'number' && item.createdAt > 0 ? item.createdAt : Date.now();

  return {
    id: safeId,
    vaultId,
    category: item.category,
    name: safeName,
    imageDataUrl: safeImageUrl,
    pattern: safePattern,
    textureVariance: safeVariance,
    color: sanitizeColor(item.color),
    createdAt: safeCreatedAt,
    updatedAt: serverTimestamp(),
  };
}

function buildCloudHistoryPayload(vaultId: string, record: Omit<WornOutfitRecord, 'userId'>) {
  const safeId = sanitizeDocId(record.id, 'worn');
  const safeItemIds = record.itemIds
    .map((id) => sanitizeDocId(id, 'item'))
    .filter((id) => id.length >= 3)
    .slice(0, 5);

  const safeSlotIds: Record<string, string> = {};
  if (record.slotIds?.topId) safeSlotIds.topId = sanitizeDocId(record.slotIds.topId, 'item');
  if (record.slotIds?.outerShirtId) {
    safeSlotIds.outerShirtId = sanitizeDocId(record.slotIds.outerShirtId, 'item');
  }
  if (record.slotIds?.jacketId) safeSlotIds.jacketId = sanitizeDocId(record.slotIds.jacketId, 'item');
  if (record.slotIds?.pantsId) safeSlotIds.pantsId = sanitizeDocId(record.slotIds.pantsId, 'item');
  if (record.slotIds?.shoesId) safeSlotIds.shoesId = sanitizeDocId(record.slotIds.shoesId, 'item');

  const payload: Record<string, unknown> = {
    id: safeId,
    vaultId,
    dateStr: record.dateStr,
    wornAt: typeof record.wornAt === 'number' && record.wornAt > 0 ? record.wornAt : Date.now(),
    vibe: String(record.vibe || 'any').slice(0, 32),
    itemIds: safeItemIds.length > 0 ? safeItemIds : ['item_ref'],
    slotIds: safeSlotIds,
    updatedAt: serverTimestamp(),
  };

  if (typeof record.score === 'number' && Number.isFinite(record.score)) {
    payload.score = Math.max(0, Math.min(100, Math.round(record.score)));
  }
  if (typeof record.directorAnalysis === 'string' && record.directorAnalysis.trim().length > 0) {
    payload.directorAnalysis = record.directorAnalysis.trim().slice(0, 500);
  }

  return { safeId, payload };
}

function mapCloudItemToLocal(data: Record<string, unknown>, vaultId: string): ClothingItem {
  return {
    id: String(data.id),
    userId: vaultId,
    category: data.category as ClothingItem['category'],
    name: String(data.name || ''),
    imageDataUrl: String(data.imageDataUrl || ''),
    pattern: data.pattern === 'patterned' ? 'patterned' : 'solid',
    textureVariance: Number(data.textureVariance) || 10,
    color: data.color as ExtractedColor,
    createdAt: Number(data.createdAt) || Date.now(),
  };
}

function mapCloudHistoryToLocal(data: Record<string, unknown>, vaultId: string): WornOutfitRecord {
  return {
    id: String(data.id),
    userId: vaultId,
    dateStr: String(data.dateStr || ''),
    wornAt: Number(data.wornAt) || Date.now(),
    vibe: (data.vibe as WornOutfitRecord['vibe']) || 'any',
    itemIds: Array.isArray(data.itemIds) ? data.itemIds.map(String) : [],
    slotIds: (data.slotIds as WornOutfitRecord['slotIds']) || {},
    score: typeof data.score === 'number' ? data.score : undefined,
    directorAnalysis: typeof data.directorAnalysis === 'string' ? data.directorAnalysis : undefined,
  };
}

function mapCloudCooldownToLocal(data: Record<string, unknown>, vaultId: string): CooldownLockRecord {
  return {
    id: String(data.id),
    userId: vaultId,
    itemId: String(data.itemId || ''),
    dateStr: String(data.dateStr || ''),
    unlockedManually: Boolean(data.unlockedManually),
    updatedAt: Number(data.updatedAt) || Date.now(),
  };
}

async function buildSignedLocalUserFromCloud(profile: CloudVaultProfileDoc): Promise<UserAccount> {
  const hmacKey = await getOrCreateMasterHmacKey();
  const unsignedUser: Omit<UserAccount, 'hmacSignature'> = {
    id: profile.vaultId,
    fullName: profile.fullName,
    username: normalizeUsername(profile.fullName),
    role: 'USER',
    accountStatus: profile.accountStatus,
    passwordHash: 'cloud_vault_v1',
    passwordSalt: profile.nameKey,
    createdAt: timestampToMs(profile.createdAt),
    lastLoginAt: timestampToMs(profile.lastLoginAt),
  };
  const signed = await signUserAccount(hmacKey, unsignedUser);
  // Keep a local cached copy in IndexedDB (by vaultId) for fast offline-resilient session restore
  await txPut(USERS_STORE, signed);
  return signed;
}

/**
 * Automatically uploads any pre-existing local IndexedDB wardrobe items/history/cooldowns
 * from a user's laptop into their new cloud Firestore vault so nothing is ever lost.
 */
async function migrateLegacyLocalDataToCloud(
  legacyUserId: string,
  vaultId: string
): Promise<number> {
  const flagKey = `migrated_legacy_${legacyUserId}_to_${vaultId}`;
  const alreadyMigrated = await txGet<MigrationFlagRecord>(META_STORE, flagKey);
  if (alreadyMigrated) return 0;

  const [localItems, localHistory, localCooldowns] = await Promise.all([
    txGetAllByIndex<ClothingItem>(ITEMS_STORE, 'userId', legacyUserId),
    txGetAllByIndex<WornOutfitRecord>(HISTORY_STORE, 'userId', legacyUserId),
    txGetAllByIndex<CooldownLockRecord>(COOLDOWN_STORE, 'userId', legacyUserId),
  ]);

  if (localItems.length === 0 && localHistory.length === 0 && localCooldowns.length === 0) {
    await txPut<MigrationFlagRecord>(META_STORE, {
      id: flagKey,
      migratedAt: Date.now(),
      vaultId,
    });
    return 0;
  }

  let uploadedCount = 0;

  // Upload items in safe chunks of 10 so each batch stays well under Firestore payload limits
  const CHUNK_SIZE = 10;
  for (let i = 0; i < localItems.length; i += CHUNK_SIZE) {
    const slice = localItems.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(firestoreDb);
    for (const item of slice) {
      try {
        const cloudItem = await buildCloudItemPayload(vaultId, item);
        batch.set(doc(firestoreDb, 'vaults', vaultId, 'items', cloudItem.id), cloudItem);
        uploadedCount++;
      } catch {
        // Skip corrupt local image without blocking remaining items
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `vaults/${vaultId}/items`);
    }
  }

  // Upload history entries
  if (localHistory.length > 0) {
    const batch = writeBatch(firestoreDb);
    for (const rec of localHistory.slice(0, 60)) {
      const { safeId, payload } = buildCloudHistoryPayload(vaultId, rec);
      batch.set(doc(firestoreDb, 'vaults', vaultId, 'history', safeId), payload);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `vaults/${vaultId}/history`);
    }
  }

  // Upload cooldown unlock records
  if (localCooldowns.length > 0) {
    const batch = writeBatch(firestoreDb);
    const now = Date.now();
    for (const lock of localCooldowns.slice(0, 100)) {
      const safeItemId = sanitizeDocId(lock.itemId, 'item');
      const lockId = sanitizeDocId(`lock_${safeItemId.slice(0, 70)}_${lock.dateStr}`, 'lock');
      batch.set(doc(firestoreDb, 'vaults', vaultId, 'cooldowns', lockId), {
        id: lockId,
        vaultId,
        itemId: safeItemId,
        dateStr: lock.dateStr,
        unlockedManually: Boolean(lock.unlockedManually),
        updatedAt: lock.updatedAt || now,
        serverUpdatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `vaults/${vaultId}/cooldowns`);
    }
  }

  await txPut<MigrationFlagRecord>(META_STORE, {
    id: flagKey,
    migratedAt: Date.now(),
    vaultId,
  });

  return uploadedCount;
}

async function findLegacyLocalUser(normalizedName: string): Promise<UserAccount | undefined> {
  const allUsers = await txGetAll<UserAccount>(USERS_STORE);
  return allUsers.find(
    (u) =>
      !isCloudVaultId(u.id) &&
      (normalizeUsername(u.username) === normalizedName ||
        normalizeUsername(u.fullName) === normalizedName)
  );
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
   CLOUD CROSS-DEVICE REGISTRATION & AUTHENTICATION (NAME + PASSWORD)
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
  if (username.length < 3) throw new Error('اسم المستخدم يجب أن يكون 3 أحرف على الأقل.');
  if (params.password.length < 8) throw new Error('كلمة مرور المدير العام يجب ألا تقل عن 8 أحرف.');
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
  const normalizedName = normalizeUsername(fullName);

  if (fullName.length < 2) {
    throw new AuthError('VALIDATION', 'يرجى إدخال اسم لا يقل عن حرفين.');
  }
  if (fullName.length > 60) {
    throw new AuthError('VALIDATION', 'الاسم طويل جداً، يرجى اختصاره إلى 60 حرفاً كحد أقصى.');
  }
  if (params.password.length < 6) {
    throw new AuthError('VALIDATION', 'كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.');
  }

  const [nameKey, vaultId] = await Promise.all([
    deriveNameKeyHex(normalizedName),
    deriveVaultIdHex(normalizedName, params.password),
  ]);

  const nameRef = doc(firestoreDb, 'nameRegistry', nameKey);
  const vaultRef = doc(firestoreDb, 'vaults', vaultId);

  let existingNameSnap;
  try {
    existingNameSnap = await getDoc(nameRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `nameRegistry/${nameKey}`);
  }

  if (existingNameSnap.exists()) {
    throw new AuthError('USER_EXISTS', 'هذا الاسم مسجل بالفعل، يمكنك تسجيل الدخول مباشرة.');
  }

  const batch = writeBatch(firestoreDb);
  batch.set(nameRef, {
    nameKey,
    claimed: true,
    createdAt: serverTimestamp(),
  });
  batch.set(vaultRef, {
    vaultId,
    nameKey,
    fullName,
    role: 'USER',
    accountStatus: 'ACTIVE',
    createdAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `vaults/${vaultId}`);
  }

  // If this device had legacy local clothes under the same name, migrate them automatically
  const legacyUser = await findLegacyLocalUser(normalizedName);
  if (legacyUser) {
    await migrateLegacyLocalDataToCloud(legacyUser.id, vaultId);
  }

  const profile: CloudVaultProfileDoc = {
    vaultId,
    nameKey,
    fullName,
    role: 'USER',
    accountStatus: 'ACTIVE',
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
  };

  const hmacKey = await getOrCreateMasterHmacKey();
  const signedUser = await buildSignedLocalUserFromCloud(profile);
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

  const normalizedName = normalizeUsername(params.username);
  if (normalizedName.length < 2) {
    throw new AuthError('VALIDATION', 'يرجى إدخال الاسم.');
  }

  const [nameKey, vaultId] = await Promise.all([
    deriveNameKeyHex(normalizedName),
    deriveVaultIdHex(normalizedName, params.password),
  ]);

  const vaultRef = doc(firestoreDb, 'vaults', vaultId);
  const nameRef = doc(firestoreDb, 'nameRegistry', nameKey);

  let vaultSnap;
  try {
    vaultSnap = await getDoc(vaultRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `vaults/${vaultId}`);
  }

  // CASE 1: Cloud vault exists -> exact (Name + Password) match across ANY device!
  if (vaultSnap.exists()) {
    const profile = vaultSnap.data() as CloudVaultProfileDoc;

    if (profile.accountStatus === 'DISABLED' || profile.accountStatus === 'LOCKED') {
      throw new AuthError('ACCOUNT_BLOCKED', BLOCKED_ACCOUNT_ERROR_AR);
    }

    try {
      await updateDoc(vaultRef, { lastLoginAt: serverTimestamp() });
    } catch {
      // Non-fatal if timestamp update fails momentarily
    }

    // Auto-migrate any local-only legacy laptop clothes into this cloud vault
    const legacyUser = await findLegacyLocalUser(normalizedName);
    if (legacyUser) {
      await migrateLegacyLocalDataToCloud(legacyUser.id, vaultId);
    }

    await saveBruteForceState(0, 0);
    const hmacKey = await getOrCreateMasterHmacKey();
    const signedUser = await buildSignedLocalUserFromCloud({
      ...profile,
      lastLoginAt: Date.now(),
    });
    const session = await createSignedSession(hmacKey, signedUser);
    await saveActiveDeviceSession(session);
    return { user: signedUser, session };
  }

  // CASE 2: Vault not found -> check if the Name is already registered in Cloud
  let nameSnap;
  try {
    nameSnap = await getDoc(nameRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `nameRegistry/${nameKey}`);
  }

  if (nameSnap.exists()) {
    // Name exists in cloud, so the password was wrong!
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

  // CASE 3: Not in Cloud yet -> check if user registered earlier on THIS laptop (legacy IndexedDB)
  const legacyUser = await findLegacyLocalUser(normalizedName);
  if (legacyUser) {
    const hmacKey = await getOrCreateMasterHmacKey();
    const integrityOk = await verifyUserAccountIntegrity(hmacKey, legacyUser);
    if (!integrityOk) {
      throw new AuthError('TAMPERED', TAMPER_DETECTED_ERROR_AR);
    }

    const pwdValid = await verifySecretPBKDF2(
      params.password,
      legacyUser.passwordHash,
      legacyUser.passwordSalt
    );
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

    if (legacyUser.accountStatus === 'DISABLED' || legacyUser.accountStatus === 'LOCKED') {
      throw new AuthError('ACCOUNT_BLOCKED', BLOCKED_ACCOUNT_ERROR_AR);
    }

    // Automatically promote this laptop user + all their clothes/history to Cloud Firestore!
    const displayName = legacyUser.fullName.trim().slice(0, 60) || params.username.trim().slice(0, 60);
    const batch = writeBatch(firestoreDb);
    batch.set(nameRef, {
      nameKey,
      claimed: true,
      createdAt: serverTimestamp(),
    });
    batch.set(vaultRef, {
      vaultId,
      nameKey,
      fullName: displayName,
      role: 'USER',
      accountStatus: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    });

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `vaults/${vaultId}`);
    }

    await migrateLegacyLocalDataToCloud(legacyUser.id, vaultId);

    await saveBruteForceState(0, 0);
    const signedUser = await buildSignedLocalUserFromCloud({
      vaultId,
      nameKey,
      fullName: displayName,
      role: 'USER',
      accountStatus: 'ACTIVE',
      createdAt: legacyUser.createdAt,
      lastLoginAt: Date.now(),
    });
    const session = await createSignedSession(hmacKey, signedUser);
    await saveActiveDeviceSession(session);
    return { user: signedUser, session };
  }

  // CASE 4: Brand new user not in cloud or local storage
  throw new AuthError(
    'USER_NOT_FOUND',
    'هذا الاسم غير مسجل بعد. إذا كنت مستخدماً جديداً، يمكنك إنشاء حساب جديد الآن.'
  );
}

/* ============================================================================
   PERSISTENT DEVICE SESSION (HMAC-SIGNED IN INDEXEDDB)
   ============================================================================ */

export async function saveActiveDeviceSession(session: SignedSession): Promise<void> {
  await txPut<PersistedSessionRecord>(META_STORE, {
    id: ACTIVE_SESSION_ID,
    session,
  });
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
  reason?: 'NO_SESSION' | 'INVALID_SESSION' | 'TAMPERED' | 'ACCOUNT_BLOCKED' | 'NEEDS_CLOUD_MIGRATION';
  user?: UserAccount;
  session?: SignedSession;
}> {
  const record = await txGet<PersistedSessionRecord>(META_STORE, ACTIVE_SESSION_ID);
  if (!record?.session) {
    return { valid: false, reason: 'NO_SESSION' };
  }

  // Legacy pre-cloud local session detected on laptop -> prompt one-time re-login to sync clothes to cloud
  if (!isCloudVaultId(record.session.userId) && record.session.role !== 'SUPER_ADMIN') {
    await clearActiveDeviceSession();
    return { valid: false, reason: 'NEEDS_CLOUD_MIGRATION' };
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
 * Cryptographically verifies active session token + cloud/local user record +
 * HMAC integrity + accountStatus.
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

  // Cloud vault verification
  if (isCloudVaultId(session.userId)) {
    const cachedUser = await txGet<UserAccount>(USERS_STORE, session.userId);
    try {
      const snap = await getDoc(doc(firestoreDb, 'vaults', session.userId));
      if (!snap.exists()) {
        return { valid: false, reason: 'INVALID_SESSION' };
      }
      const profile = snap.data() as CloudVaultProfileDoc;
      if (profile.accountStatus !== 'ACTIVE') {
        return { valid: false, reason: 'ACCOUNT_BLOCKED' };
      }
      const syncedUser = await buildSignedLocalUserFromCloud(profile);
      return { valid: true, user: syncedUser };
    } catch {
      // Transient offline state on mobile: allow verified local cached profile without kicking user out
      if (cachedUser) {
        const sigOk = await verifyUserAccountIntegrity(hmacKey, cachedUser);
        if (sigOk && cachedUser.accountStatus === 'ACTIVE') {
          return { valid: true, user: cachedUser };
        }
      }
      return { valid: false, reason: 'INVALID_SESSION' };
    }
  }

  // Legacy local SUPER_ADMIN verification
  const user = await txGet<UserAccount>(USERS_STORE, session.userId);
  if (!user) {
    return { valid: false, reason: 'INVALID_SESSION' };
  }

  const userSigOk = await verifyUserAccountIntegrity(hmacKey, user);
  if (!userSigOk) {
    return { valid: false, reason: 'TAMPERED' };
  }

  if (user.role !== session.role) {
    return { valid: false, reason: 'TAMPERED' };
  }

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
   REAL-TIME CLOUD FIRESTORE SYNC SUBSCRIPTION (LAPTOP <-> PHONE LIVE SYNC)
   ============================================================================ */

export function subscribeUserCloudWardrobe(
  vaultId: string,
  callbacks: {
    onItems: (items: ClothingItem[]) => void;
    onHistory: (history: WornOutfitRecord[]) => void;
    onCooldowns: (locks: CooldownLockRecord[]) => void;
    onReady?: () => void;
    onError?: (err: Error) => void;
  }
): () => void {
  let itemsReady = false;
  let historyReady = false;
  let cooldownsReady = false;

  const checkReady = () => {
    if (itemsReady && historyReady && cooldownsReady) {
      callbacks.onReady?.();
    }
  };

  const itemsPath = `vaults/${vaultId}/items`;
  const historyPath = `vaults/${vaultId}/history`;
  const cooldownsPath = `vaults/${vaultId}/cooldowns`;

  const unsubItems = onSnapshot(
    query(collection(firestoreDb, 'vaults', vaultId, 'items'), where('vaultId', '==', vaultId)),
    (snapshot) => {
      const loaded = snapshot.docs
        .map((d) => mapCloudItemToLocal(d.data() as Record<string, unknown>, vaultId))
        .sort((a, b) => b.createdAt - a.createdAt);
      callbacks.onItems(loaded);
      itemsReady = true;
      checkReady();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, itemsPath);
      } catch (wrapped) {
        callbacks.onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  const unsubHistory = onSnapshot(
    query(collection(firestoreDb, 'vaults', vaultId, 'history'), where('vaultId', '==', vaultId)),
    (snapshot) => {
      const loaded = snapshot.docs
        .map((d) => mapCloudHistoryToLocal(d.data() as Record<string, unknown>, vaultId))
        .sort((a, b) => {
          if (a.dateStr !== b.dateStr) return b.dateStr.localeCompare(a.dateStr);
          return b.wornAt - a.wornAt;
        });
      callbacks.onHistory(loaded);
      historyReady = true;
      checkReady();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, historyPath);
      } catch (wrapped) {
        callbacks.onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  const unsubCooldowns = onSnapshot(
    query(collection(firestoreDb, 'vaults', vaultId, 'cooldowns'), where('vaultId', '==', vaultId)),
    (snapshot) => {
      const loaded = snapshot.docs.map((d) =>
        mapCloudCooldownToLocal(d.data() as Record<string, unknown>, vaultId)
      );
      callbacks.onCooldowns(loaded);
      cooldownsReady = true;
      checkReady();
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, cooldownsPath);
      } catch (wrapped) {
        callbacks.onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  return () => {
    unsubItems();
    unsubHistory();
    unsubCooldowns();
  };
}

/* ============================================================================
   CLOUD-FIRST MULTI-TENANT WARDROBE, HISTORY & COOLDOWN OPERATIONS
   ============================================================================ */

export async function getUserWardrobeItems(
  session: SignedSession | null,
  targetUserId: string
): Promise<ClothingItem[]> {
  await assertTenantAccess(session, targetUserId);
  if (isCloudVaultId(targetUserId)) {
    const path = `vaults/${targetUserId}/items`;
    try {
      const snap = await getDocs(
        query(collection(firestoreDb, 'vaults', targetUserId, 'items'), where('vaultId', '==', targetUserId))
      );
      return snap.docs
        .map((d) => mapCloudItemToLocal(d.data() as Record<string, unknown>, targetUserId))
        .sort((a, b) => b.createdAt - a.createdAt);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
  const items = await txGetAllByIndex<ClothingItem>(ITEMS_STORE, 'userId', targetUserId);
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveUserWardrobeItemsBatch(
  session: SignedSession | null,
  targetUserId: string,
  items: ClothingItem[]
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  if (isCloudVaultId(targetUserId)) {
    const path = `vaults/${targetUserId}/items`;
    const CHUNK_SIZE = 10;
    for (let i = 0; i < items.length; i += CHUNK_SIZE) {
      const slice = items.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(firestoreDb);
      for (const item of slice) {
        const cloudItem = await buildCloudItemPayload(targetUserId, item);
        batch.set(doc(firestoreDb, 'vaults', targetUserId, 'items', cloudItem.id), cloudItem);
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    }
    return;
  }

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(ITEMS_STORE, 'readwrite');
    const store = tx.objectStore(ITEMS_STORE);
    for (const item of items) {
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
  if (isCloudVaultId(targetUserId)) {
    const safeId = sanitizeDocId(item.id, 'item');
    const path = `vaults/${targetUserId}/items/${safeId}`;
    try {
      await updateDoc(doc(firestoreDb, 'vaults', targetUserId, 'items', safeId), {
        category: item.category,
        name: (item.name || 'قطعة ملابس').trim().slice(0, 120) || 'قطعة ملابس',
        pattern: item.pattern === 'patterned' ? 'patterned' : 'solid',
        color: sanitizeColor(item.color),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
    return;
  }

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
  if (isCloudVaultId(targetUserId)) {
    const safeId = sanitizeDocId(itemId, 'item');
    const path = `vaults/${targetUserId}/items/${safeId}`;
    try {
      await deleteDoc(doc(firestoreDb, 'vaults', targetUserId, 'items', safeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    return;
  }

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
  if (isCloudVaultId(targetUserId)) {
    const path = `vaults/${targetUserId}/history`;
    try {
      const snap = await getDocs(
        query(collection(firestoreDb, 'vaults', targetUserId, 'history'), where('vaultId', '==', targetUserId))
      );
      return snap.docs
        .map((d) => mapCloudHistoryToLocal(d.data() as Record<string, unknown>, targetUserId))
        .sort((a, b) => {
          if (a.dateStr !== b.dateStr) return b.dateStr.localeCompare(a.dateStr);
          return b.wornAt - a.wornAt;
        });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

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
  if (isCloudVaultId(targetUserId)) {
    const path = `vaults/${targetUserId}/history`;
    try {
      const existingSnap = await getDocs(
        query(collection(firestoreDb, 'vaults', targetUserId, 'history'), where('vaultId', '==', targetUserId))
      );
      const batch = writeBatch(firestoreDb);
      for (const docSnap of existingSnap.docs) {
        if (docSnap.data().dateStr === record.dateStr) {
          batch.delete(docSnap.ref);
        }
      }
      const { safeId, payload } = buildCloudHistoryPayload(targetUserId, record);
      batch.set(doc(firestoreDb, 'vaults', targetUserId, 'history', safeId), payload);
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
    return;
  }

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
  if (isCloudVaultId(targetUserId)) {
    const safeId = sanitizeDocId(recordId, 'worn');
    const path = `vaults/${targetUserId}/history/${safeId}`;
    try {
      await deleteDoc(doc(firestoreDb, 'vaults', targetUserId, 'history', safeId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
    return;
  }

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
  if (isCloudVaultId(targetUserId)) {
    const path = `vaults/${targetUserId}/cooldowns`;
    try {
      const snap = await getDocs(
        query(collection(firestoreDb, 'vaults', targetUserId, 'cooldowns'), where('vaultId', '==', targetUserId))
      );
      return snap.docs.map((d) =>
        mapCloudCooldownToLocal(d.data() as Record<string, unknown>, targetUserId)
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }
  return txGetAllByIndex<CooldownLockRecord>(COOLDOWN_STORE, 'userId', targetUserId);
}

export async function setUserCooldownUnlock(
  session: SignedSession | null,
  targetUserId: string,
  itemIds: string[],
  dateStr: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  if (isCloudVaultId(targetUserId)) {
    const path = `vaults/${targetUserId}/cooldowns`;
    const batch = writeBatch(firestoreDb);
    const now = Date.now();
    for (const itemId of itemIds) {
      const safeItemId = sanitizeDocId(itemId, 'item');
      const lockId = sanitizeDocId(`lock_${safeItemId.slice(0, 70)}_${dateStr}`, 'lock');
      batch.set(doc(firestoreDb, 'vaults', targetUserId, 'cooldowns', lockId), {
        id: lockId,
        vaultId: targetUserId,
        itemId: safeItemId,
        dateStr,
        unlockedManually: true,
        updatedAt: now,
        serverUpdatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
    return;
  }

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
   SUPER ADMIN EXCLUSIVE OPERATIONS (LOCAL LEGACY SUPPORT)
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
  if (!target) throw new Error('المستخدم غير موجود.');
  if (target.role === 'SUPER_ADMIN') {
    throw new Error('لا يمكن حذف حساب المدير العام.');
  }

  const [items, history, locks] = await Promise.all([
    txGetAllByIndex<ClothingItem>(ITEMS_STORE, 'userId', targetUserId),
    txGetAllByIndex<WornOutfitRecord>(HISTORY_STORE, 'userId', targetUserId),
    txGetAllByIndex<CooldownLockRecord>(COOLDOWN_STORE, 'userId', targetUserId),
  ]);

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([USERS_STORE, ITEMS_STORE, HISTORY_STORE, COOLDOWN_STORE], 'readwrite');
    tx.objectStore(USERS_STORE).delete(targetUserId);
    for (const i of items) tx.objectStore(ITEMS_STORE).delete(i.id);
    for (const h of history) tx.objectStore(HISTORY_STORE).delete(h.id);
    for (const l of locks) tx.objectStore(COOLDOWN_STORE).delete(l.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Keep unused setDoc export reference tidy if needed in future cloud migrations
export { setDoc };
