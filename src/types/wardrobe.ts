export type CategoryId = 'shirts' | 'tshirts' | 'pants' | 'shoes' | 'jackets';

export type FormalityLevel = 'daily_casual' | 'smart_casual' | 'classic_formal' | 'sporty';

export type SeasonTag = 'summer' | 'winter' | 'transitional';

export type ColorTemperature = 'warm' | 'cool' | 'neutral';

export type PatternComplexity = 'solid' | 'patterned';

/**
 * Simple, direct top choice — no summer/winter/formality clutter.
 * 'any' lets the engine freely coordinate T-shirts, Shirts, and Jackets for max color harmony.
 */
export type TopPreference = 'any' | 'tshirt' | 'shirt' | 'jacket';

/** Kept as union alias for backward compatibility with existing IndexedDB history records */
export type VibeMode = TopPreference | 'auto' | 'summer' | 'winter' | 'casual' | 'formal';

export type OutfitSlotKey = 'jacket' | 'outerShirt' | 'top' | 'pants' | 'shoes';

export type UserRole = 'SUPER_ADMIN' | 'USER';

export type AccountStatus = 'ACTIVE' | 'DISABLED' | 'LOCKED';

export interface UserAccount {
  id: string;
  fullName: string;
  username: string;
  role: UserRole;
  accountStatus: AccountStatus;
  passwordHash: string;
  passwordSalt: string;
  pinHash?: string;
  pinSalt?: string;
  createdAt: number;
  lastLoginAt: number | null;
  hmacSignature: string;
}

export interface SignedSession {
  sessionId: string;
  userId: string;
  role: UserRole;
  issuedAt: number;
  nonce: string;
  hmacSignature: string;
}

export interface ExtractedColor {
  r: number;
  g: number;
  b: number;
  hex: string;
  h: number;
  s: number;
  l: number;
  name: string;
  isNeutral: boolean;
  temperature: ColorTemperature;
  family:
    | 'white'
    | 'black'
    | 'charcoal'
    | 'grey'
    | 'beige'
    | 'brown'
    | 'navy'
    | 'denim'
    | 'light_blue'
    | 'blue'
    | 'olive'
    | 'green'
    | 'burgundy'
    | 'red'
    | 'yellow'
    | 'orange'
    | 'pink'
    | 'purple'
    | 'teal';
}

export interface ClothingItem {
  id: string;
  userId: string;
  category: CategoryId;
  name: string;
  imageDataUrl: string;
  /** Optional legacy fields preserved silently for backward compatibility */
  formality?: FormalityLevel;
  season?: SeasonTag;
  pattern: PatternComplexity;
  textureVariance: number;
  isBasic?: boolean;
  color: ExtractedColor;
  createdAt: number;
}

export interface CooldownLockRecord {
  id: string;
  userId: string;
  itemId: string;
  dateStr: string;
  unlockedManually: boolean;
  updatedAt: number;
}

export interface OutfitSlots {
  top: ClothingItem;
  outerShirt?: ClothingItem;
  jacket?: ClothingItem;
  pants: ClothingItem;
  shoes: ClothingItem;
}

/** 100% Pure Color & Visual Harmony Score Breakdown (Total = 100 pts) */
export interface ScoreBreakdown {
  colorMatrix: number; // max 45
  proportion603010: number; // max 25
  lightnessContrast: number; // max 20
  patternBalance: number; // max 10
}

export interface RankedOutfit {
  rank: number;
  totalCandidates: number;
  slots: OutfitSlots;
  signature: string;
  score: number; // 0 - 100 pure color & visual harmony
  breakdown: ScoreBreakdown;
  directorAnalysis: string;
  preference: TopPreference;
}

export interface WornOutfitRecord {
  id: string;
  userId: string;
  dateStr: string;
  wornAt: number;
  vibe: VibeMode;
  itemIds: string[];
  slotIds: {
    topId?: string;
    outerShirtId?: string;
    jacketId?: string;
    pantsId?: string;
    shoesId?: string;
  };
  score?: number;
  directorAnalysis?: string;
}

export interface CategoryMeta {
  id: CategoryId;
  label: string;
  singular: string;
  description: string;
}

export const CATEGORIES: CategoryMeta[] = [
  {
    id: 'tshirts',
    label: 'تيشرت',
    singular: 'تيشرت',
    description: 'تيشرتات وبولو',
  },
  {
    id: 'shirts',
    label: 'قميص',
    singular: 'قميص',
    description: 'قمصان بكل ألوانها',
  },
  {
    id: 'jackets',
    label: 'جواكت',
    singular: 'جاكيت',
    description: 'جواكت وبليزرات',
  },
  {
    id: 'pants',
    label: 'بناطيل',
    singular: 'بنطلون',
    description: 'جينز أو جبردين أو كلاسيك',
  },
  {
    id: 'shoes',
    label: 'كوتشي / جزمة',
    singular: 'كوتشي / جزمة',
    description: 'كوتشي أو جزمة',
  },
];

export const CATEGORY_MAP: Record<CategoryId, CategoryMeta> = {
  tshirts: CATEGORIES[0],
  shirts: CATEGORIES[1],
  jackets: CATEGORIES[2],
  pants: CATEGORIES[3],
  shoes: CATEGORIES[4],
};

export const TEMPERATURE_LABELS: Record<ColorTemperature, string> = {
  warm: 'دافئ',
  cool: 'بارد',
  neutral: 'محايد صريح',
};

export const PATTERN_LABELS: Record<PatternComplexity, string> = {
  solid: 'سادة',
  patterned: 'منقوش / مقلم',
};

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  ACTIVE: 'نشط',
  DISABLED: 'معطل مؤقتاً',
  LOCKED: 'مقفول نهائياً',
};

export const TOP_PREFERENCE_OPTIONS: {
  id: TopPreference;
  label: string;
  shortDesc: string;
}[] = [
  { id: 'any', label: 'تلقائي (براحته)', shortDesc: '3 قطع بأعلى تناسق ألوان (علوي + بنطلون + حذاء)' },
  { id: 'tshirt', label: 'تيشرت', shortDesc: 'تيشرت + بنطلون + كوتشي/جزمة' },
  { id: 'shirt', label: 'قميص', shortDesc: 'قميص + بنطلون + كوتشي/جزمة' },
  { id: 'jacket', label: 'جاكيت', shortDesc: 'جاكيت + بنطلون + كوتشي/جزمة' },
];

export function formatPreferenceLabel(pref: VibeMode): string {
  switch (pref) {
    case 'tshirt':
      return 'تيشرت';
    case 'shirt':
      return 'قميص';
    case 'jacket':
      return 'جاكيت';
    default:
      return 'تنسيق تلقائي';
  }
}
