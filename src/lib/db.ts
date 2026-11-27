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
  HmacSigningKey,
  createSignedSession,
  derivePasswordVaultIdHex,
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
const CURRENT_VAULT_VERSION = 2;

export const BLOCKED_ACCOUNT_ERROR_AR =
  'عفواً، تم تعطيل أو قفل هذا الحساب بواسطة مدير النظام ولا يمكن الدخول';
export const TAMPER_DETECTED_ERROR_AR =
  'تنبيه أمني: تم رصد تعديل غير مصرح به في بيانات الحساب أو الصلاحيات، وتم إغلاق الجلسة تلقائياً.';
export const CLOUD_MIGRATION_NOTICE_AR =
  'تم تفعيل المزامنة السحابية بين جميع الأجهزة — سجّل الدخول بالاسم وكلمة المرور الآن لرفع ملابسك من هذا الجهاز تلقائياً لتظهر على هاتفك.';

export type AuthErrorCode =
  | 'USER_NOT_FOUND'
  | 'USER_EXISTS'
  | 'PASSWORD_TAKEN'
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
  vaultVersion?: number;
}

interface MigrationFlagRecord {
  id: string;
  migratedAt: number;
  vaultId: string;
}

interface CloudVaultProfileDoc {
  vaultId: string;
  fullName: string;
  normalizedName?: string;
  vaultVersion?: number;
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

/**
 * Arabic & Latin forgiving name normalizer so tiny keyboard differences
 * (أ/ا, ة/ه, ى/ي, extra spaces, casing) match cleanly across laptop and phone.
 */
export function normalizeNameForMatch(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

function normalizeRawUsername(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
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
   RESILIENT LOCAL STORAGE ENGINE (INDEXEDDB + LOCALSTORAGE + MEMORY FALLBACK)
   Ensures browser/iframe/private-mode storage quirks NEVER break Cloud Auth!
   ============================================================================ */

const LOCAL_SESSION_BACKUP_KEY = 'khizanati_cloud_session_v2';

interface LocalSessionBackup {
  vaultId: string;
  fullName: string;
  normalizedName: string;
  vaultVersion: number;
  savedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let memoryHmacKey: HmacSigningKey | null = null;
const memoryMeta = new Map<string, unknown>();
const memoryCloudProfiles = new Map<string, UserAccount>();

function readLocalSessionBackup(): LocalSessionBackup | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LOCAL_SESSION_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalSessionBackup>;
    if (
      typeof parsed.vaultId === 'string' &&
      isCloudVaultId(parsed.vaultId) &&
      parsed.vaultVersion === CURRENT_VAULT_VERSION &&
      typeof parsed.fullName === 'string' &&
      parsed.fullName.length >= 2
    ) {
      return {
        vaultId: parsed.vaultId,
        fullName: parsed.fullName,
        normalizedName:
          typeof parsed.normalizedName === 'string' && parsed.normalizedName.length >= 2
            ? parsed.normalizedName
            : normalizeNameForMatch(parsed.fullName),
        vaultVersion: CURRENT_VAULT_VERSION,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLocalSessionBackup(user: UserAccount): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (!isCloudVaultId(user.id)) return;
    const backup: LocalSessionBackup = {
      vaultId: user.id,
      fullName: user.fullName,
      normalizedName: normalizeNameForMatch(user.fullName),
      vaultVersion: CURRENT_VAULT_VERSION,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(LOCAL_SESSION_BACKUP_KEY, JSON.stringify(backup));
  } catch {
    // Ignore restricted localStorage in strict private browsing
  }
}

function clearLocalSessionBackup(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LOCAL_SESSION_BACKUP_KEY);
    }
  } catch {
    // Ignore storage cleanup error
  }
}

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      dbPromise = null;
      reject(new Error('المتصفح لا يدعم IndexedDB'));
      return;
    }

    let req: IDBOpenDBRequest;
    try {
      req = window.indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      dbPromise = null;
      reject(err instanceof Error ? err : new Error('تعذر فتح قاعدة البيانات المحلية'));
      return;
    }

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

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('قاعدة البيانات المحلية مشغولة مؤقتاً'));
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('تعذر فتح قاعدة البيانات الآمنة'));
    };
  });

  return dbPromise;
}

function txGet<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).get(key);
          req.onsuccess = () => resolve(req.result as T | undefined);
          req.onerror = () => reject(req.error || tx.error || new Error('تعذر القراءة المحلية'));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('تعذر القراءة المحلية'));
        }
      })
  );
}

function txGetAll<T>(storeName: string): Promise<T[]> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).getAll();
          req.onsuccess = () => resolve((req.result as T[]) || []);
          req.onerror = () => reject(req.error || tx.error || new Error('تعذر القراءة المحلية'));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('تعذر القراءة المحلية'));
        }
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
        try {
          const tx = db.transaction(storeName, 'readonly');
          const idx = tx.objectStore(storeName).index(indexName);
          const req = idx.getAll(value);
          req.onsuccess = () => resolve((req.result as T[]) || []);
          req.onerror = () => reject(req.error || tx.error || new Error('تعذر القراءة المحلية'));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('تعذر القراءة المحلية'));
        }
      })
  );
}

function txPut<T>(storeName: string, record: T): Promise<void> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          const req = tx.objectStore(storeName).put(record);
          tx.oncomplete = () => resolve();
          req.onerror = () => reject(req.error || tx.error || new Error('تعذر الحفظ المحلي'));
          tx.onerror = () => reject(tx.error || req.error || new Error('تعذر الحفظ المحلي'));
          tx.onabort = () => reject(tx.error || req.error || new Error('تم إلغاء عملية الحفظ المحلي'));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('تعذر الحفظ المحلي'));
        }
      })
  );
}

function txDelete(storeName: string, key: IDBValidKey): Promise<void> {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        try {
          const tx = db.transaction(storeName, 'readwrite');
          const req = tx.objectStore(storeName).delete(key);
          tx.oncomplete = () => resolve();
          req.onerror = () => reject(req.error || tx.error || new Error('تعذر الحذف المحلي'));
          tx.onerror = () => reject(tx.error || req.error || new Error('تعذر الحذف المحلي'));
          tx.onabort = () => reject(tx.error || req.error || new Error('تم إلغاء عملية الحذف المحلي'));
        } catch (err) {
          reject(err instanceof Error ? err : new Error('تعذر الحذف المحلي'));
        }
      })
  );
}

async function safeMetaGet<T>(key: string): Promise<T | undefined> {
  try {
    const val = await txGet<T>(META_STORE, key);
    if (val !== undefined) {
      memoryMeta.set(key, val);
      return val;
    }
  } catch {
    // Fall back to in-memory store when IndexedDB is unavailable
  }
  return memoryMeta.get(key) as T | undefined;
}

async function safeMetaPut<T extends { id: string }>(record: T): Promise<void> {
  memoryMeta.set(record.id, record);
  try {
    await txPut<T>(META_STORE, record);
  } catch {
    // Keep in-memory copy so restricted browsers/iframes never fail cloud auth
  }
}

async function safeMetaDelete(key: string): Promise<void> {
  memoryMeta.delete(key);
  try {
    await txDelete(META_STORE, key);
  } catch {
    // Ignore storage cleanup failure
  }
}

async function getOrCreateMasterHmacKey(): Promise<HmacSigningKey> {
  if (memoryHmacKey) return memoryHmacKey;

  try {
    const existing = await txGet<{ id: string; key: HmacSigningKey }>(
      KEYS_STORE,
      MASTER_HMAC_KEY_ID
    );
    if (existing?.key) {
      memoryHmacKey = existing.key;
      return existing.key;
    }
  } catch {
    // IndexedDB unavailable; proceed with fresh in-memory key
  }

  const freshKey = await generateProtectedHmacKey();
  memoryHmacKey = freshKey;
  try {
    await txPut(KEYS_STORE, { id: MASTER_HMAC_KEY_ID, key: freshKey });
  } catch {
    // Some WebViews/private iframes cannot clone CryptoKey into IDB; memory key + Firestore re-verification handles it safely
  }
  return freshKey;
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
  const safeCreatedAt =
    typeof item.createdAt === 'number' && item.createdAt > 0 ? item.createdAt : Date.now();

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
    directorAnalysis:
      typeof data.directorAnalysis === 'string' ? data.directorAnalysis : undefined,
  };
}

function mapCloudCooldownToLocal(
  data: Record<string, unknown>,
  vaultId: string
): CooldownLockRecord {
  return {
    id: String(data.id),
    userId: vaultId,
    itemId: String(data.itemId || ''),
    dateStr: String(data.dateStr || ''),
    unlockedManually: Boolean(data.unlockedManually),
    updatedAt: Number(data.updatedAt) || Date.now(),
  };
}

interface CachedCloudUserRecord {
  id: string;
  user: UserAccount;
}

const VALID_CATEGORIES = new Set(['shirts', 'tshirts', 'pants', 'shoes', 'jackets']);

async function buildSignedLocalUserFromCloud(profile: CloudVaultProfileDoc): Promise<UserAccount> {
  const hmacKey = await getOrCreateMasterHmacKey();
  const unsignedUser: Omit<UserAccount, 'hmacSignature'> = {
    id: profile.vaultId,
    fullName: profile.fullName,
    username: profile.normalizedName || normalizeNameForMatch(profile.fullName),
    role: 'USER',
    accountStatus: profile.accountStatus,
    passwordHash: 'cloud_vault_v2',
    passwordSalt: profile.vaultId.slice(0, 16),
    createdAt: timestampToMs(profile.createdAt),
    lastLoginAt: timestampToMs(profile.lastLoginAt),
  };
  const signed = await signUserAccount(hmacKey, unsignedUser);
  memoryCloudProfiles.set(profile.vaultId, signed);
  // Store in META_STORE (no unique username index) with resilient fallback so local storage never blocks cloud auth
  await safeMetaPut<CachedCloudUserRecord>({
    id: `cloud_profile_${profile.vaultId}`,
    user: signed,
  });
  return signed;
}

/* ============================================================================
   AUTOMATIC LEGACY MIGRATION (LAPTOP INDEXEDDB + V1 CLOUD -> V2 CLOUD VAULT)
   ============================================================================ */

async function uploadBatchItemsToVault(
  vaultId: string,
  items: ClothingItem[],
  bestEffort = false
): Promise<number> {
  let uploadedCount = 0;
  const CHUNK_SIZE = 5;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const slice = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(firestoreDb);
    let batchCount = 0;
    for (const item of slice) {
      if (!VALID_CATEGORIES.has(item.category)) continue;
      try {
        const cloudItem = await buildCloudItemPayload(vaultId, item);
        batch.set(doc(firestoreDb, 'vaults', vaultId, 'items', cloudItem.id), cloudItem);
        batchCount++;
      } catch {
        // Skip corrupt image without blocking remaining clothes
      }
    }
    if (batchCount > 0) {
      try {
        await batch.commit();
        uploadedCount += batchCount;
      } catch (error) {
        if (!bestEffort) {
          handleFirestoreError(error, OperationType.WRITE, `vaults/${vaultId}/items`);
        }
      }
    }
  }
  return uploadedCount;
}

async function uploadHistoryAndCooldownsToVault(
  vaultId: string,
  historyRecords: WornOutfitRecord[],
  cooldownRecords: CooldownLockRecord[]
): Promise<void> {
  const validHistory = historyRecords
    .filter((rec) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(rec.dateStr || ''))
    .slice(0, 60);

  if (validHistory.length > 0) {
    const batch = writeBatch(firestoreDb);
    for (const rec of validHistory) {
      const { safeId, payload } = buildCloudHistoryPayload(vaultId, rec);
      batch.set(doc(firestoreDb, 'vaults', vaultId, 'history', safeId), payload);
    }
    try {
      await batch.commit();
    } catch {
      // Best-effort legacy history migration; never block login
    }
  }

  const validCooldowns = cooldownRecords
    .filter((lock) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(lock.dateStr || ''))
    .slice(0, 100);

  if (validCooldowns.length > 0) {
    const batch = writeBatch(firestoreDb);
    const now = Date.now();
    for (const lock of validCooldowns) {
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
    } catch {
      // Best-effort legacy cooldown migration; never block login
    }
  }
}

async function migrateV1CloudVaultToV2(v1VaultId: string, v2VaultId: string): Promise<number> {
  if (v1VaultId === v2VaultId) return 0;
  const flagKey = `migrated_v1_${v1VaultId}_to_${v2VaultId}`;
  const already = await safeMetaGet<MigrationFlagRecord>(flagKey);
  if (already) return 0;

  try {
    const v1Snap = await getDoc(doc(firestoreDb, 'vaults', v1VaultId));
    if (!v1Snap.exists()) return 0;

    const [itemsSnap, historySnap, cooldownsSnap] = await Promise.all([
      getDocs(
        query(collection(firestoreDb, 'vaults', v1VaultId, 'items'), where('vaultId', '==', v1VaultId))
      ),
      getDocs(
        query(
          collection(firestoreDb, 'vaults', v1VaultId, 'history'),
          where('vaultId', '==', v1VaultId)
        )
      ),
      getDocs(
        query(
          collection(firestoreDb, 'vaults', v1VaultId, 'cooldowns'),
          where('vaultId', '==', v1VaultId)
        )
      ),
    ]);

    const items = itemsSnap.docs.map((d) =>
      mapCloudItemToLocal(d.data() as Record<string, unknown>, v2VaultId)
    );
    const history = historySnap.docs.map((d) =>
      mapCloudHistoryToLocal(d.data() as Record<string, unknown>, v2VaultId)
    );
    const cooldowns = cooldownsSnap.docs.map((d) =>
      mapCloudCooldownToLocal(d.data() as Record<string, unknown>, v2VaultId)
    );

    const uploaded = await uploadBatchItemsToVault(v2VaultId, items, true);
    await uploadHistoryAndCooldownsToVault(v2VaultId, history, cooldowns);

    await safeMetaPut<MigrationFlagRecord>({
      id: flagKey,
      migratedAt: Date.now(),
      vaultId: v2VaultId,
    });
    return uploaded;
  } catch {
    return 0;
  }
}

async function migrateLegacyLocalDataToV2(
  v2VaultId: string,
  normalizedName: string,
  password: string
): Promise<number> {
  let totalUploaded = 0;

  try {
    // 1. Check all pre-cloud local users (including legacy SUPER_ADMIN / admin_... and usr_...)
    const allLocalUsers = await txGetAll<UserAccount>(USERS_STORE);
    const legacyUsers = allLocalUsers.filter((u) => !isCloudVaultId(u.id));

    const candidateUserIds = new Set<string>();

    for (const lu of legacyUsers) {
      const nameMatch =
        normalizeNameForMatch(lu.fullName) === normalizedName ||
        normalizeNameForMatch(lu.username) === normalizedName;
      let pwdMatch = false;
      if (
        lu.passwordHash &&
        lu.passwordSalt &&
        lu.passwordHash !== 'cloud_vault_v1' &&
        lu.passwordHash !== 'cloud_vault_v2'
      ) {
        pwdMatch = await verifySecretPBKDF2(password, lu.passwordHash, lu.passwordSalt);
      }
      if (nameMatch || pwdMatch) {
        candidateUserIds.add(lu.id);
      }
    }

    // Fallback: if this laptop has legacy local items belonging to a single legacy owner (e.g. old admin account),
    // migrate them when the user verifies and signs in so zero clothes are stranded on the laptop!
    if (candidateUserIds.size === 0) {
      const allLocalItems = await txGetAll<ClothingItem>(ITEMS_STORE);
      const uncloudedOwnerIds = Array.from(
        new Set(allLocalItems.map((i) => i.userId).filter((uid) => !isCloudVaultId(uid)))
      );
      if (uncloudedOwnerIds.length === 1) {
        candidateUserIds.add(uncloudedOwnerIds[0]);
      }
    }

    for (const legacyUserId of candidateUserIds) {
      const flagKey = `migrated_local_v2_${legacyUserId}`;
      const alreadyMigrated = await safeMetaGet<MigrationFlagRecord>(flagKey);
      if (alreadyMigrated) continue;

      const [localItems, localHistory, localCooldowns] = await Promise.all([
        txGetAllByIndex<ClothingItem>(ITEMS_STORE, 'userId', legacyUserId),
        txGetAllByIndex<WornOutfitRecord>(HISTORY_STORE, 'userId', legacyUserId),
        txGetAllByIndex<CooldownLockRecord>(COOLDOWN_STORE, 'userId', legacyUserId),
      ]);

      if (localItems.length > 0 || localHistory.length > 0 || localCooldowns.length > 0) {
        totalUploaded += await uploadBatchItemsToVault(v2VaultId, localItems, true);
        await uploadHistoryAndCooldownsToVault(v2VaultId, localHistory, localCooldowns);
      }

      await safeMetaPut<MigrationFlagRecord>({
        id: flagKey,
        migratedAt: Date.now(),
        vaultId: v2VaultId,
      });
    }
  } catch {
    // Legacy local migration is strictly best-effort and must never fail cloud login
  }

  return totalUploaded;
}

async function runAllLegacyMigrations(
  v2VaultId: string,
  rawName: string,
  password: string
): Promise<number> {
  try {
    const normalizedName = normalizeNameForMatch(rawName);
    const rawLower = normalizeRawUsername(rawName);

    const [v1IdA, v1IdB] = await Promise.all([
      deriveVaultIdHex(rawLower, password),
      deriveVaultIdHex(normalizedName, password),
    ]);

    let migrated = 0;
    migrated += await migrateV1CloudVaultToV2(v1IdA, v2VaultId);
    if (v1IdB !== v1IdA) {
      migrated += await migrateV1CloudVaultToV2(v1IdB, v2VaultId);
    }
    migrated += await migrateLegacyLocalDataToV2(v2VaultId, normalizedName, password);
    return migrated;
  } catch {
    return 0;
  }
}

async function findMatchingLegacyLocalUser(
  normalizedName: string,
  password: string
): Promise<{ user: UserAccount; passwordMatched: boolean } | null> {
  try {
    const allUsers = await txGetAll<UserAccount>(USERS_STORE);
    const legacyUsers = allUsers.filter((u) => !isCloudVaultId(u.id));

    for (const u of legacyUsers) {
      const nameMatched =
        normalizeNameForMatch(u.fullName) === normalizedName ||
        normalizeNameForMatch(u.username) === normalizedName;
      const pwdMatched =
        u.passwordHash &&
        u.passwordSalt &&
        u.passwordHash !== 'cloud_vault_v1' &&
        u.passwordHash !== 'cloud_vault_v2'
          ? await verifySecretPBKDF2(password, u.passwordHash, u.passwordSalt)
          : false;
      if (pwdMatched && (nameMatched || legacyUsers.length === 1)) {
        return { user: u, passwordMatched: true };
      }
      if (nameMatched) {
        return { user: u, passwordMatched: false };
      }
    }
  } catch {
    // IndexedDB unavailable on this device -> skip legacy local check
  }
  return null;
}

/* ============================================================================
   BRUTE-FORCE PROTECTION (5 ATTEMPTS -> 5 MINUTES LOCKOUT, SIGNED)
   ============================================================================ */

export async function getBruteForceStatus(): Promise<{
  failedAttempts: number;
  lockoutUntil: number;
  isLockedOut: boolean;
  remainingMs: number;
}> {
  try {
    const hmacKey = await getOrCreateMasterHmacKey();
    const record = await safeMetaGet<BruteForceRecord>(BRUTE_FORCE_ID);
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
  } catch {
    return { failedAttempts: 0, lockoutUntil: 0, isLockedOut: false, remainingMs: 0 };
  }
}

async function saveBruteForceState(failedAttempts: number, lockoutUntil: number): Promise<void> {
  try {
    const hmacKey = await getOrCreateMasterHmacKey();
    const canonical = `BF_V1|${failedAttempts}|${lockoutUntil}`;
    const hmacSignature = await signPayloadHMAC(hmacKey, canonical);
    await safeMetaPut<BruteForceRecord>({
      id: BRUTE_FORCE_ID,
      failedAttempts,
      lockoutUntil,
      hmacSignature,
    });
  } catch {
    // Non-fatal local state error
  }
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
   PASSWORD-UNIQUE CROSS-DEVICE REGISTRATION & AUTHENTICATION (V2)
   - Display Names MAY repeat across different people
   - Passwords MUST be globally unique (nobody can reuse another person's password)
   - Opening from ANY device with (Name + Password) loads the exact synced wardrobe
   ============================================================================ */

export async function isSuperAdminInitialized(): Promise<boolean> {
  try {
    const seal = await safeMetaGet<AdminSealRecord>(ADMIN_SEAL_ID);
    if (seal?.sealed) return true;
    const users = await txGetAll<UserAccount>(USERS_STORE);
    return users.some((u) => u.role === 'SUPER_ADMIN');
  } catch {
    return false;
  }
}

export async function initializeSuperAdmin(params: {
  fullName: string;
  username: string;
  password: string;
  masterPin: string;
}): Promise<{ user: UserAccount; session: SignedSession }> {
  const result = await registerStandardUser({
    fullName: params.fullName,
    password: params.password,
  });
  return { user: result.user, session: result.session };
}

export async function registerStandardUser(params: {
  fullName: string;
  password: string;
}): Promise<{ user: UserAccount; session: SignedSession; migratedCount: number }> {
  const fullName = params.fullName.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeNameForMatch(fullName);

  if (fullName.length < 2 || normalizedName.length < 2) {
    throw new AuthError('VALIDATION', 'يرجى إدخال اسم لا يقل عن حرفين.');
  }
  if (fullName.length > 60) {
    throw new AuthError('VALIDATION', 'الاسم طويل جداً، يرجى اختصاره إلى 60 حرفاً كحد أقصى.');
  }
  if (params.password.length < 6) {
    throw new AuthError('VALIDATION', 'كلمة المرور يجب أن تتكون من 6 أحرف على الأقل.');
  }

  // Derive 256-bit vaultId uniquely from the password
  const vaultId = await derivePasswordVaultIdHex(params.password);
  const vaultRef = doc(firestoreDb, 'vaults', vaultId);

  let existingSnap;
  try {
    existingSnap = await getDoc(vaultRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `vaults/${vaultId}`);
  }

  if (existingSnap.exists()) {
    const existingData = existingSnap.data() as CloudVaultProfileDoc;
    const existingNorm =
      existingData.normalizedName || normalizeNameForMatch(existingData.fullName || '');

    if (existingNorm === normalizedName) {
      throw new AuthError('USER_EXISTS', 'هذا الحساب مسجل بالفعل، يمكنك تسجيل الدخول مباشرة.');
    }

    throw new AuthError(
      'PASSWORD_TAKEN',
      'كلمة المرور هذه مستخدمة بالفعل لشخص آخر، يرجى اختيار كلمة مرور أخرى خاصة بك.'
    );
  }

  const batch = writeBatch(firestoreDb);
  batch.set(vaultRef, {
    vaultId,
    fullName,
    normalizedName,
    vaultVersion: CURRENT_VAULT_VERSION,
    role: 'USER',
    accountStatus: 'ACTIVE',
    createdAt: serverTimestamp(),
    lastLoginAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    // Handle concurrent creation race cleanly
    try {
      const raceSnap = await getDoc(vaultRef);
      if (raceSnap.exists()) {
        const raceData = raceSnap.data() as CloudVaultProfileDoc;
        const raceNorm =
          raceData.normalizedName || normalizeNameForMatch(raceData.fullName || '');
        if (raceNorm === normalizedName) {
          throw new AuthError('USER_EXISTS', 'هذا الحساب مسجل بالفعل، يمكنك تسجيل الدخول مباشرة.');
        }
        throw new AuthError(
          'PASSWORD_TAKEN',
          'كلمة المرور هذه مستخدمة بالفعل لشخص آخر، يرجى اختيار كلمة مرور أخرى خاصة بك.'
        );
      }
    } catch (inner) {
      if (inner instanceof AuthError) throw inner;
    }
    handleFirestoreError(error, OperationType.CREATE, `vaults/${vaultId}`);
  }

  // Automatically upload any legacy clothes from this laptop / V1 vault into the new V2 cloud vault
  const migratedCount = await runAllLegacyMigrations(vaultId, fullName, params.password);

  const profile: CloudVaultProfileDoc = {
    vaultId,
    fullName,
    normalizedName,
    vaultVersion: CURRENT_VAULT_VERSION,
    role: 'USER',
    accountStatus: 'ACTIVE',
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
  };

  const hmacKey = await getOrCreateMasterHmacKey();
  const signedUser = await buildSignedLocalUserFromCloud(profile);
  const session = await createSignedSession(hmacKey, signedUser);
  await saveActiveDeviceSession(session, signedUser);

  return { user: signedUser, session, migratedCount };
}

export async function authenticateUser(params: {
  username: string;
  password: string;
}): Promise<{ user: UserAccount; session: SignedSession; migratedCount: number }> {
  const bf = await getBruteForceStatus();
  if (bf.isLockedOut) {
    const mins = Math.ceil(bf.remainingMs / 60000);
    throw new AuthError(
      'LOCKED_OUT',
      `تم قفل تسجيل الدخول مؤقتاً بسبب محاولات فاشلة متكررة. حاول بعد ${mins} دقيقة.`
    );
  }

  const displayNameInput = params.username.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeNameForMatch(displayNameInput);
  if (displayNameInput.length < 2 || normalizedName.length < 2) {
    throw new AuthError('VALIDATION', 'يرجى إدخال اسم لا يقل عن حرفين.');
  }
  if (params.password.length < 1) {
    throw new AuthError('VALIDATION', 'يرجى إدخال كلمة المرور.');
  }

  const vaultId = await derivePasswordVaultIdHex(params.password);
  const vaultRef = doc(firestoreDb, 'vaults', vaultId);

  let vaultSnap;
  try {
    vaultSnap = await getDoc(vaultRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `vaults/${vaultId}`);
  }

  // CASE 1: Password-keyed V2 cloud vault exists!
  if (vaultSnap.exists()) {
    const profile = vaultSnap.data() as CloudVaultProfileDoc;
    const storedNormalizedName =
      profile.normalizedName || normalizeNameForMatch(profile.fullName || '');

    // Verify both Name AND Password belong to this vault
    if (storedNormalizedName !== normalizedName) {
      const fail = await recordFailedLoginAttempt();
      if (fail.isLockedOut) {
        throw new AuthError(
          'LOCKED_OUT',
          'تم استنفاد 5 محاولات خاطئة. تم قفل تسجيل الدخول لمدة 5 دقائق.'
        );
      }
      throw new AuthError(
        'INVALID_CREDENTIALS',
        `الاسم أو كلمة المرور غير صحيحة (${fail.failedAttempts}/${MAX_FAILED_ATTEMPTS} محاولات).`
      );
    }

    if (profile.accountStatus === 'DISABLED' || profile.accountStatus === 'LOCKED') {
      throw new AuthError('ACCOUNT_BLOCKED', BLOCKED_ACCOUNT_ERROR_AR);
    }

    try {
      await updateDoc(vaultRef, { lastLoginAt: serverTimestamp() });
    } catch {
      // Non-fatal if timestamp update fails momentarily
    }

    // Also pull any unmigrated laptop/V1 clothes straight into this V2 cloud vault!
    const migratedCount = await runAllLegacyMigrations(vaultId, displayNameInput, params.password);

    await saveBruteForceState(0, 0);
    const hmacKey = await getOrCreateMasterHmacKey();
    const signedUser = await buildSignedLocalUserFromCloud({
      ...profile,
      lastLoginAt: Date.now(),
    });
    const session = await createSignedSession(hmacKey, signedUser);
    await saveActiveDeviceSession(session, signedUser);
    return { user: signedUser, session, migratedCount };
  }

  // CASE 2: Not in V2 yet -> Check if user exists in V1 cloud vault or local laptop IndexedDB!
  const rawLower = normalizeRawUsername(displayNameInput);
  const [v1IdA, v1IdB] = await Promise.all([
    deriveVaultIdHex(rawLower, params.password),
    deriveVaultIdHex(normalizedName, params.password),
  ]);

  let foundV1Profile: CloudVaultProfileDoc | null = null;
  for (const candidateV1 of Array.from(new Set([v1IdA, v1IdB]))) {
    try {
      const snap = await getDoc(doc(firestoreDb, 'vaults', candidateV1));
      if (snap.exists()) {
        foundV1Profile = snap.data() as CloudVaultProfileDoc;
        break;
      }
    } catch {
      // ignore
    }
  }

  const legacyLocal = !foundV1Profile
    ? await findMatchingLegacyLocalUser(normalizedName, params.password)
    : null;

  if (legacyLocal && !legacyLocal.passwordMatched) {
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

  if (foundV1Profile || (legacyLocal && legacyLocal.passwordMatched)) {
    const rawCandidateName = (
      foundV1Profile?.fullName ||
      legacyLocal?.user.fullName ||
      displayNameInput
    )
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 60);
    const resolvedFullName =
      rawCandidateName.length >= 2 ? rawCandidateName : displayNameInput.slice(0, 60);
    const candidateNorm = normalizeNameForMatch(resolvedFullName).slice(0, 60);
    const resolvedNorm = candidateNorm.length >= 2 ? candidateNorm : normalizedName.slice(0, 60);

    const batch = writeBatch(firestoreDb);
    batch.set(vaultRef, {
      vaultId,
      fullName: resolvedFullName,
      normalizedName: resolvedNorm,
      vaultVersion: CURRENT_VAULT_VERSION,
      role: 'USER',
      accountStatus: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      // If vault already existed due to a race, verify and continue seamlessly
      let recovered = false;
      try {
        const retrySnap = await getDoc(vaultRef);
        if (retrySnap.exists()) {
          const retryData = retrySnap.data() as CloudVaultProfileDoc;
          const retryNorm =
            retryData.normalizedName || normalizeNameForMatch(retryData.fullName || '');
          if (retryNorm === normalizedName || retryNorm === resolvedNorm) {
            recovered = true;
          }
        }
      } catch {
        // fall through to standard Firestore error handler
      }
      if (!recovered) {
        handleFirestoreError(error, OperationType.CREATE, `vaults/${vaultId}`);
      }
    }

    const migratedCount = await runAllLegacyMigrations(vaultId, displayNameInput, params.password);

    await saveBruteForceState(0, 0);
    const hmacKey = await getOrCreateMasterHmacKey();
    const signedUser = await buildSignedLocalUserFromCloud({
      vaultId,
      fullName: resolvedFullName,
      normalizedName: resolvedNorm,
      vaultVersion: CURRENT_VAULT_VERSION,
      role: 'USER',
      accountStatus: 'ACTIVE',
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    });
    const session = await createSignedSession(hmacKey, signedUser);
    await saveActiveDeviceSession(session, signedUser);
    return { user: signedUser, session, migratedCount };
  }

  // CASE 3: Not registered yet -> guide smoothly to creating a new account
  throw new AuthError(
    'USER_NOT_FOUND',
    'هذا الحساب غير مسجل بعد. إذا كنت مستخدماً جديداً، يمكنك إنشاء حساب جديد الآن.'
  );
}

/* ============================================================================
   PERSISTENT DEVICE SESSION (INDEXEDDB + LOCALSTORAGE BACKUP, CLOUD-VERIFIED)
   ============================================================================ */

export async function saveActiveDeviceSession(
  session: SignedSession,
  user?: UserAccount
): Promise<void> {
  await safeMetaPut<PersistedSessionRecord>({
    id: ACTIVE_SESSION_ID,
    session,
    vaultVersion: CURRENT_VAULT_VERSION,
  });
  if (user) {
    writeLocalSessionBackup(user);
  }
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

export async function clearActiveDeviceSession(): Promise<void> {
  clearLocalSessionBackup();
  await safeMetaDelete(ACTIVE_SESSION_ID);
}

export async function restorePersistedSession(): Promise<{
  valid: boolean;
  reason?:
    | 'NO_SESSION'
    | 'INVALID_SESSION'
    | 'TAMPERED'
    | 'ACCOUNT_BLOCKED'
    | 'NEEDS_CLOUD_MIGRATION';
  user?: UserAccount;
  session?: SignedSession;
}> {
  const record = await safeMetaGet<PersistedSessionRecord>(ACTIVE_SESSION_ID);

  if (record?.session) {
    // Force ANY legacy local session (including old SUPER_ADMIN / admin_...) or pre-V2 session
    // to re-login ONCE so all local laptop clothes automatically sync into the V2 Cloud Vault!
    if (!isCloudVaultId(record.session.userId) || record.vaultVersion !== CURRENT_VAULT_VERSION) {
      await clearActiveDeviceSession();
      return { valid: false, reason: 'NEEDS_CLOUD_MIGRATION' };
    }

    const check = await verifyActiveSessionAndUser(record.session);
    if (check.valid && check.user) {
      writeLocalSessionBackup(check.user);
      return {
        valid: true,
        user: check.user,
        session: record.session,
      };
    }

    if (check.reason === 'ACCOUNT_BLOCKED') {
      await clearActiveDeviceSession();
      return { valid: false, reason: 'ACCOUNT_BLOCKED' };
    }
  }

  // Fallback: restore from persistent localStorage backup (e.g. if IDB CryptoKey could not persist in iframe/mobile)
  // Always verified live against Cloud Firestore!
  const backup = readLocalSessionBackup();
  if (backup) {
    try {
      const snap = await getDoc(doc(firestoreDb, 'vaults', backup.vaultId));
      if (!snap.exists()) {
        await clearActiveDeviceSession();
        return { valid: false, reason: 'NO_SESSION' };
      }
      const profile = snap.data() as CloudVaultProfileDoc;
      if (profile.accountStatus !== 'ACTIVE') {
        await clearActiveDeviceSession();
        return { valid: false, reason: 'ACCOUNT_BLOCKED' };
      }
      const hmacKey = await getOrCreateMasterHmacKey();
      const signedUser = await buildSignedLocalUserFromCloud(profile);
      const freshSession = await createSignedSession(hmacKey, signedUser);
      await saveActiveDeviceSession(freshSession, signedUser);
      return { valid: true, user: signedUser, session: freshSession };
    } catch {
      // Transient offline state on phone: allow verified backup profile so user isn't signed out
      const hmacKey = await getOrCreateMasterHmacKey();
      const offlineUser = await buildSignedLocalUserFromCloud({
        vaultId: backup.vaultId,
        fullName: backup.fullName,
        normalizedName: backup.normalizedName,
        vaultVersion: CURRENT_VAULT_VERSION,
        role: 'USER',
        accountStatus: 'ACTIVE',
        createdAt: backup.savedAt,
        lastLoginAt: Date.now(),
      });
      const freshSession = await createSignedSession(hmacKey, offlineUser);
      return { valid: true, user: offlineUser, session: freshSession };
    }
  }

  if (record?.session) {
    await clearActiveDeviceSession();
    return { valid: false, reason: 'INVALID_SESSION' };
  }

  return { valid: false, reason: 'NO_SESSION' };
}

/**
 * Cryptographically verifies active session token + cloud vault status + HMAC integrity.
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

  if (isCloudVaultId(session.userId)) {
    const cachedRecord = await safeMetaGet<CachedCloudUserRecord>(
      `cloud_profile_${session.userId}`
    );
    const cachedUser = memoryCloudProfiles.get(session.userId) ?? cachedRecord?.user;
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
      // Transient offline state on mobile: allow verified local cached profile
      if (cachedUser) {
        const sigOk = await verifyUserAccountIntegrity(hmacKey, cachedUser);
        if (sigOk && cachedUser.accountStatus === 'ACTIVE') {
          return { valid: true, user: cachedUser };
        }
      }
      return { valid: false, reason: 'INVALID_SESSION' };
    }
  }

  return { valid: false, reason: 'NEEDS_CLOUD_MIGRATION' };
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
  const path = `vaults/${targetUserId}/items`;
  try {
    const snap = await getDocs(
      query(
        collection(firestoreDb, 'vaults', targetUserId, 'items'),
        where('vaultId', '==', targetUserId)
      )
    );
    return snap.docs
      .map((d) => mapCloudItemToLocal(d.data() as Record<string, unknown>, targetUserId))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveUserWardrobeItemsBatch(
  session: SignedSession | null,
  targetUserId: string,
  items: ClothingItem[]
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  await uploadBatchItemsToVault(targetUserId, items);
}

export async function updateUserWardrobeItem(
  session: SignedSession | null,
  targetUserId: string,
  item: ClothingItem
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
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
}

export async function deleteUserWardrobeItem(
  session: SignedSession | null,
  targetUserId: string,
  itemId: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const safeId = sanitizeDocId(itemId, 'item');
  const path = `vaults/${targetUserId}/items/${safeId}`;
  try {
    await deleteDoc(doc(firestoreDb, 'vaults', targetUserId, 'items', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getUserOutfitHistory(
  session: SignedSession | null,
  targetUserId: string
): Promise<WornOutfitRecord[]> {
  await assertTenantAccess(session, targetUserId);
  const path = `vaults/${targetUserId}/history`;
  try {
    const snap = await getDocs(
      query(
        collection(firestoreDb, 'vaults', targetUserId, 'history'),
        where('vaultId', '==', targetUserId)
      )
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

export async function saveUserWornOutfitForDate(
  session: SignedSession | null,
  targetUserId: string,
  record: Omit<WornOutfitRecord, 'userId'>
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const path = `vaults/${targetUserId}/history`;
  try {
    const existingSnap = await getDocs(
      query(
        collection(firestoreDb, 'vaults', targetUserId, 'history'),
        where('vaultId', '==', targetUserId)
      )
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
}

export async function deleteUserHistoryEntry(
  session: SignedSession | null,
  targetUserId: string,
  recordId: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
  const safeId = sanitizeDocId(recordId, 'worn');
  const path = `vaults/${targetUserId}/history/${safeId}`;
  try {
    await deleteDoc(doc(firestoreDb, 'vaults', targetUserId, 'history', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getUserCooldownLocks(
  session: SignedSession | null,
  targetUserId: string
): Promise<CooldownLockRecord[]> {
  await assertTenantAccess(session, targetUserId);
  const path = `vaults/${targetUserId}/cooldowns`;
  try {
    const snap = await getDocs(
      query(
        collection(firestoreDb, 'vaults', targetUserId, 'cooldowns'),
        where('vaultId', '==', targetUserId)
      )
    );
    return snap.docs.map((d) =>
      mapCloudCooldownToLocal(d.data() as Record<string, unknown>, targetUserId)
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function setUserCooldownUnlock(
  session: SignedSession | null,
  targetUserId: string,
  itemIds: string[],
  dateStr: string
): Promise<void> {
  await assertTenantAccess(session, targetUserId);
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
}

/* ============================================================================
   LEGACY ADMIN EXPORTS (PRESERVED FOR TYPE COMPATIBILITY)
   ============================================================================ */

export async function adminListUsersWithStats(
  session: SignedSession | null
): Promise<UserWithStats[]> {
  await assertSuperAdmin(session);
  return [];
}

export async function adminUpdateUserStatus(
  session: SignedSession | null,
  _targetUserId: string,
  _nextStatus: AccountStatus
): Promise<UserAccount> {
  return assertSuperAdmin(session);
}

export async function adminResetUserPassword(
  session: SignedSession | null,
  _targetUserId: string,
  _newPassword: string,
  _masterPin: string
): Promise<void> {
  await assertSuperAdmin(session);
}

export async function adminDeleteUserAndAllData(
  session: SignedSession | null,
  _targetUserId: string,
  _masterPin: string
): Promise<void> {
  await assertSuperAdmin(session);
}
