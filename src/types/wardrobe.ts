export type CategoryId = 'shirts' | 'tshirts' | 'pants' | 'shoes' | 'jackets';

export type FormalityLevel = 'daily_casual' | 'smart_casual' | 'classic_formal' | 'sporty';

export type SeasonTag = 'summer' | 'winter' | 'transitional';

export type ColorTemperature = 'warm' | 'cool' | 'neutral';

export type PatternComplexity = 'solid' | 'patterned';

export type VibeMode = 'auto' | 'summer' | 'winter' | 'casual' | 'formal';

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
  /** Only set on SUPER_ADMIN account (hashed with PBKDF2 + unique salt) */
  pinHash?: string;
  pinSalt?: string;
  createdAt: number;
  lastLoginAt: number | null;
  /** HMAC-SHA256 signature over core identity, role, status, and hashes */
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
  /** Color family key used by the Menswear Color Matrix */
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
  formality: FormalityLevel;
  season: SeasonTag;
  pattern: PatternComplexity;
  /** Luminance variance metric (0-100) computed on foreground garment pixels */
  textureVariance: number;
  isBasic: boolean;
  color: ExtractedColor;
  createdAt: number;
}

export interface CooldownLockRecord {
  /** Composite key: `${userId}::${itemId}::${dateStr}` */
  id: string;
  userId: string;
  itemId: string;
  /** The calendar date YYYY-MM-DD for which this override/lock applies */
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

export interface ScoreBreakdown {
  colorMatrix: number; // max 30
  proportion603010: number; // max 25
  formalityAlignment: number; // max 20
  lightnessContrast: number; // max 15
  patternBalance: number; // max 10
}

export interface RankedOutfit {
  rank: number;
  totalCandidates: number;
  slots: OutfitSlots;
  signature: string;
  score: number; // 0 - 100
  breakdown: ScoreBreakdown;
  directorAnalysis: string;
  vibe: VibeMode;
}

export interface WornOutfitRecord {
  id: string;
  userId: string;
  /** YYYY-MM-DD local calendar date */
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
    id: 'shirts',
    label: 'قميص',
    singular: 'قميص',
    description: 'قمصان أوكسفورد، كتان، كلاسيك، أو قمصان مفتوحة',
  },
  {
    id: 'tshirts',
    label: 'تيشرت',
    singular: 'تيشرت',
    description: 'تيشرتات سادة، بولو، أو قطع يومية أساسية',
  },
  {
    id: 'pants',
    label: 'بناطيل',
    singular: 'بنطلون',
    description: 'جينز، تشينو، جبردين، أو بنطلون كلاسيك',
  },
  {
    id: 'shoes',
    label: 'كوتشي',
    singular: 'كوتشي',
    description: 'سنيكرز جلد، كوتشي كاجوال، أو حذاء رسمي/لوفر',
  },
  {
    id: 'jackets',
    label: 'جواكت',
    singular: 'جاكيت',
    description: 'بليزر، جاكيت جينز، بومبر، أو أوفرشيرت',
  },
];

export const CATEGORY_MAP: Record<CategoryId, CategoryMeta> = {
  shirts: CATEGORIES[0],
  tshirts: CATEGORIES[1],
  pants: CATEGORIES[2],
  shoes: CATEGORIES[3],
  jackets: CATEGORIES[4],
};

export const FORMALITY_LABELS: Record<FormalityLevel, string> = {
  daily_casual: 'كاجوال يومي',
  smart_casual: 'سمارت كاجوال',
  classic_formal: 'كلاسيك رسمي',
  sporty: 'رياضي',
};

export const SEASON_LABELS: Record<SeasonTag, string> = {
  summer: 'صيفي',
  winter: 'شتوي',
  transitional: 'خريفي / معتدل',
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

export const VIBE_OPTIONS: { id: VibeMode; label: string; shortDesc: string }[] = [
  { id: 'auto', label: 'تلقائي (الأعلى تقييماً)', shortDesc: 'أفضل تنسيق وفق معايير مدير الأزياء' },
  { id: 'summer', label: 'صيفي خفيف', shortDesc: 'قطع صيفية وخريفية مريحة بدون جاكيت' },
  { id: 'winter', label: 'خريفي / شتوي', shortDesc: 'تنسيق طبقات دافئة مع جاكيت' },
  { id: 'casual', label: 'كاجوال يومي', shortDesc: 'إطلالة كاجوال وسمارت كاجوال متوازنة' },
  { id: 'formal', label: 'رسمي / سمارت', shortDesc: 'قميص وتنسيق مرتب للشغل والمناسبات' },
];
