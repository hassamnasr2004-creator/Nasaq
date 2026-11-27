import {
  CategoryId,
  ClothingItem,
  CooldownLockRecord,
  ExtractedColor,
  OutfitSlotKey,
  OutfitSlots,
  RankedOutfit,
  ScoreBreakdown,
  TopPreference,
  WornOutfitRecord,
} from '../types/wardrobe';

/* ============================================================================
   CALENDAR DATE & STRICT 24-HOUR / NEXT-DAY COOLDOWN UTILITIES
   ============================================================================ */

export function formatLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDateStrFromOffset(dayOffset: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + dayOffset);
  return formatLocalDateStr(date);
}

export function parseDateStr(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function getPreviousDateStr(dateStr: string): string {
  const d = parseDateStr(dateStr);
  d.setDate(d.getDate() - 1);
  return formatLocalDateStr(d);
}

export function formatArabicDate(dateStr: string): string {
  const date = parseDateStr(dateStr);
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(date);
  } catch {
    return dateStr;
  }
}

export function formatArabicDateTime(timestamp: number | null): string {
  if (!timestamp) return 'لم يدخل بعد';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

export interface ItemCooldownState {
  isResting: boolean;
  isManuallyUnlocked: boolean;
  isWornToday: boolean;
  lastWornDate?: string;
}

export function getItemCooldownState(
  item: ClothingItem,
  activeDateStr: string,
  history: WornOutfitRecord[],
  cooldownLocks: CooldownLockRecord[]
): ItemCooldownState {
  const yesterdayStr = getPreviousDateStr(activeDateStr);
  const yesterdayOutfit = history.find((h) => h.dateStr === yesterdayStr);
  const todayOutfit = history.find((h) => h.dateStr === activeDateStr);

  const wornYesterday = Boolean(yesterdayOutfit?.itemIds.includes(item.id));
  const manualOverride = cooldownLocks.some(
    (lock) =>
      lock.itemId === item.id && lock.dateStr === activeDateStr && lock.unlockedManually
  );

  const isManuallyUnlocked = wornYesterday && manualOverride;
  const isResting = wornYesterday && !isManuallyUnlocked;
  const isWornToday = Boolean(todayOutfit?.itemIds.includes(item.id));
  const latestRecord = history.find((h) => h.itemIds.includes(item.id));

  return {
    isResting,
    isManuallyUnlocked,
    isWornToday,
    lastWornDate: latestRecord?.dateStr,
  };
}

export function getOutfitSignature(slots: OutfitSlots): string {
  return [
    slots.jacket?.id || '-',
    slots.outerShirt?.id || '-',
    slots.top.id,
    slots.pants.id,
    slots.shoes.id,
  ].join('|');
}

/* ============================================================================
   100% PURE COLOR & VISUAL HARMONY ENGINE (ZERO RANDOMNESS, ZERO SEASON/FORMALITY)
   4 RULES SUMMING TO 0–100 POINTS:
     1. Color Wheel & Classic Menswear Matrix (45 pts)
     2. 60-30-10 Visual Proportion & Neutral Anchor (25 pts)
     3. Lightness & Contrast Framing (20 pts)
     4. Pattern & Texture Balance (10 pts)
   ============================================================================ */

type ColorFamily = ExtractedColor['family'];

const ELITE_MENSWEAR_PAIRINGS = new Set<string>([
  'navy|beige',
  'navy|white',
  'navy|grey',
  'navy|light_blue',
  'navy|brown',
  'navy|olive',
  'navy|burgundy',
  'navy|denim',
  'olive|black',
  'olive|white',
  'olive|beige',
  'olive|denim',
  'olive|charcoal',
  'olive|brown',
  'charcoal|white',
  'charcoal|light_blue',
  'charcoal|black',
  'charcoal|burgundy',
  'charcoal|pink',
  'charcoal|grey',
  'black|white',
  'black|grey',
  'black|beige',
  'black|denim',
  'black|charcoal',
  'black|burgundy',
  'black|black',
  'light_blue|beige',
  'light_blue|navy',
  'light_blue|grey',
  'light_blue|white',
  'light_blue|denim',
  'light_blue|brown',
  'beige|white',
  'beige|brown',
  'beige|denim',
  'beige|olive',
  'beige|burgundy',
  'beige|green',
  'denim|white',
  'denim|grey',
  'denim|brown',
  'denim|burgundy',
  'denim|beige',
  'white|green',
  'white|blue',
  'white|teal',
  'white|brown',
  'white|burgundy',
  'grey|burgundy',
  'grey|green',
  'grey|blue',
  'grey|pink',
]);

function pairKey(a: ColorFamily, b: ColorFamily): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`;
}

function hueDistance(h1: number, h2: number): number {
  const diff = Math.abs(h1 - h2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/**
 * Evaluates color harmony between two garments (-12 to +15).
 */
function evaluateMenswearColorPair(c1: ExtractedColor, c2: ExtractedColor): number {
  const key = pairKey(c1.family, c2.family);

  // Muddy near-miss penalty: Black + very dark Navy often looks accidental
  if (key === 'black|navy' && c1.l < 24 && c2.l < 24) {
    return 4;
  }

  // Proven Elite Menswear Color Pairing
  if (ELITE_MENSWEAR_PAIRINGS.has(key)) {
    return 15;
  }

  if (c1.isNeutral && c2.isNeutral) {
    const lightDelta = Math.abs(c1.l - c2.l);
    if (lightDelta >= 20) return 13.5;
    if (c1.family === 'black' && c2.family === 'black') return 14;
    return 10.5;
  }

  if (c1.isNeutral || c2.isNeutral) {
    if (
      c1.temperature === c2.temperature ||
      c1.temperature === 'neutral' ||
      c2.temperature === 'neutral'
    ) {
      return 13.5;
    }
    return 11.5;
  }

  const hd = hueDistance(c1.h, c2.h);
  const lightDelta = Math.abs(c1.l - c2.l);

  // Monochromatic tonal layering
  if (hd <= 18 && lightDelta >= 18) return 13;
  // Soft analogous harmony
  if (hd <= 38 && Math.max(c1.s, c2.s) <= 68) return 10;
  // Balanced complementary pairing
  if (hd >= 150 && hd <= 210 && Math.max(c1.s, c2.s) <= 58) return 9;

  // Heavy penalty for competing loud colors
  if (c1.s >= 55 && c2.s >= 55) return -10;
  return 2;
}

/**
 * Rule 1: Color Wheel & Classic Menswear Matrix (0 - 45 pts)
 */
function scoreRule1ColorMatrix(slots: OutfitSlots): number {
  const primaryTop = slots.jacket || slots.outerShirt || slots.top;
  const topPants = evaluateMenswearColorPair(primaryTop.color, slots.pants.color);
  const pantsShoes = evaluateMenswearColorPair(slots.pants.color, slots.shoes.color);
  const baseTopPants = evaluateMenswearColorPair(slots.top.color, slots.pants.color);

  let avgPair = topPants * 0.5 + pantsShoes * 0.3 + baseTopPants * 0.2;

  if (slots.outerShirt) {
    const layerPair = evaluateMenswearColorPair(slots.top.color, slots.outerShirt.color);
    avgPair = avgPair * 0.7 + layerPair * 0.3;
  }
  if (slots.jacket) {
    const jacketBase = evaluateMenswearColorPair(slots.jacket.color, slots.top.color);
    avgPair = avgPair * 0.7 + jacketBase * 0.3;
  }

  // Map [-10..15] smoothly onto [0..45]
  return Math.max(0, Math.min(45, Math.round((avgPair + 5) * 2.25)));
}

/**
 * Rule 2: 60-30-10 Visual Proportion & Neutral Anchor Rule (0 - 25 pts)
 */
function scoreRule2Proportion603010(pieces: ClothingItem[], slots: OutfitSlots): number {
  let pts = 0;

  const neutralCount = pieces.filter((p) => p.color.isNeutral).length;
  const statementPieces = pieces.filter((p) => !p.color.isNeutral && p.color.s >= 42);
  const neutralRatio = neutralCount / pieces.length;

  if (neutralCount >= 1) pts += 9;
  if (slots.pants.color.isNeutral) pts += 5;
  if (slots.shoes.color.isNeutral) pts += 4;

  if (statementPieces.length === 1 && neutralRatio >= 0.6) {
    pts += 7;
  } else if (statementPieces.length === 0 && neutralCount === pieces.length) {
    pts += 6.5;
  } else if (statementPieces.length === 2 && neutralCount >= 2) {
    pts += 2;
  } else if (statementPieces.length >= 3) {
    pts = Math.max(0, pts - 11);
  }

  return Math.max(0, Math.min(25, Math.round(pts)));
}

/**
 * Rule 3: Lightness & Contrast Framing (0 - 20 pts)
 */
function scoreRule3ContrastFraming(slots: OutfitSlots): number {
  const topL = (slots.jacket || slots.outerShirt || slots.top).color.l;
  const pantsL = slots.pants.color.l;
  const shoesL = slots.shoes.color.l;

  const topPantsDelta = Math.abs(topL - pantsL);
  let pts = 0;

  if (topL <= 18 && pantsL <= 18) {
    pts += 15; // Crisp stealth all-black monochrome
  } else if (topPantsDelta >= 22 && topPantsDelta <= 72) {
    pts += 14; // Clean deliberate tonal contrast
  } else if (topPantsDelta > 72) {
    pts += 13; // High-contrast crisp black/white framing
  } else if (topPantsDelta >= 14) {
    pts += 10;
  } else {
    pts += 5; // Low muddled contrast
  }

  // Footwear grounding / Sandwich Rule bonus
  const sandwichDelta = Math.abs(topL - shoesL);
  if (
    sandwichDelta <= 22 ||
    slots.shoes.color.family === 'white' ||
    slots.shoes.color.family === 'black'
  ) {
    pts += 6;
  } else if (Math.abs(pantsL - shoesL) >= 15) {
    pts += 4;
  } else {
    pts += 2;
  }

  return Math.max(0, Math.min(20, Math.round(pts)));
}

/**
 * Rule 4: Pattern & Texture Balance (0 - 10 pts)
 */
function scoreRule4PatternBalance(pieces: ClothingItem[], slots: OutfitSlots): number {
  const patternedPieces = pieces.filter((p) => p.pattern === 'patterned');

  const topAndPantsBusy = slots.top.pattern === 'patterned' && slots.pants.pattern === 'patterned';
  const topAndLayerBusy =
    slots.top.pattern === 'patterned' &&
    (slots.outerShirt?.pattern === 'patterned' || slots.jacket?.pattern === 'patterned');
  const layerAndPantsBusy =
    (slots.outerShirt?.pattern === 'patterned' || slots.jacket?.pattern === 'patterned') &&
    slots.pants.pattern === 'patterned';

  if (topAndPantsBusy || topAndLayerBusy || layerAndPantsBusy) {
    return 2;
  }

  if (patternedPieces.length === 1) return 10;
  if (patternedPieces.length === 0) return 9;
  return 6;
}

function buildDirectorAnalysis(slots: OutfitSlots, breakdown: ScoreBreakdown): string {
  const primaryTop = slots.jacket || slots.outerShirt || slots.top;
  const topColor = primaryTop.color;
  const pantsColor = slots.pants.color;
  const shoesColor = slots.shoes.color;

  const segments: string[] = [];

  if (topColor.family === pantsColor.family && topColor.l <= 18 && pantsColor.l <= 18) {
    segments.push('تنسيق أحادي اللون بالأسود يمنح تناسقاً حاداً ومرتباً');
  } else if (topColor.family === pantsColor.family) {
    segments.push(`تدرج لوني متجانس من عائلة ${topColor.name}`);
  } else if (topColor.isNeutral && pantsColor.isNeutral) {
    segments.push(`تناسق كلاسيكي متوازن بين ${topColor.name} و${pantsColor.name}`);
  } else {
    segments.push(
      `قاعدة محايدة تبرز لون ${!topColor.isNeutral ? topColor.name : pantsColor.name} بتوازن 60-30-10`
    );
  }

  if (slots.jacket) {
    segments.push(`مع تناسق ${slots.jacket.color.name} فوق ${slots.top.color.name}`);
  }

  const contrastDelta = Math.abs(topColor.l - pantsColor.l);
  if (contrastDelta >= 22) {
    segments.push(`وتباين إضاءة واضح يؤطره كوتشي ${shoesColor.name}`);
  } else if (shoesColor.family === 'white' || shoesColor.family === 'black') {
    segments.push(`مع تأسيس نظيف بحذاء ${shoesColor.name}`);
  }

  const pieces = [slots.top, slots.outerShirt, slots.jacket, slots.pants, slots.shoes].filter(
    (p): p is ClothingItem => Boolean(p)
  );
  const patterned = pieces.find((p) => p.pattern === 'patterned');
  if (patterned && breakdown.patternBalance >= 9) {
    segments.push(`وتوازن هادئ بين المنقوش والسادة`);
  }

  return segments.join('، ') + '.';
}

export function evaluateOutfitDeterministically(slots: OutfitSlots): {
  score: number;
  breakdown: ScoreBreakdown;
  directorAnalysis: string;
} {
  const pieces = [slots.top, slots.outerShirt, slots.jacket, slots.pants, slots.shoes].filter(
    (p): p is ClothingItem => Boolean(p)
  );

  const colorMatrix = scoreRule1ColorMatrix(slots);
  const proportion603010 = scoreRule2Proportion603010(pieces, slots);
  const lightnessContrast = scoreRule3ContrastFraming(slots);
  const patternBalance = scoreRule4PatternBalance(pieces, slots);

  const total = Math.max(
    0,
    Math.min(100, colorMatrix + proportion603010 + lightnessContrast + patternBalance)
  );

  const breakdown: ScoreBreakdown = {
    colorMatrix,
    proportion603010,
    lightnessContrast,
    patternBalance,
  };

  return {
    score: total,
    breakdown,
    directorAnalysis: buildDirectorAnalysis(slots, breakdown),
  };
}

export interface RankOutfitsOptions {
  items: ClothingItem[];
  history: WornOutfitRecord[];
  cooldownLocks: CooldownLockRecord[];
  activeDateStr: string;
  topPreference: TopPreference;
  lockedSlots?: Partial<Record<OutfitSlotKey, string>>;
}

export interface RankOutfitsResult {
  rankedOutfits: RankedOutfit[];
  errorReason?: 'empty_wardrobe' | 'missing_slots' | 'cooldown_blocked' | 'missing_preference';
  missingCategories: CategoryId[];
  cooldownBlockedCategories: CategoryId[];
}

/**
 * 100% Deterministic Pure Color Harmony Ranker.
 * Evaluates ALL valid unlocked combinations and ranks #1 -> #N by pure color harmony.
 * When topPreference === 'any', automatically compares looks with AND without jackets
 * so the user doesn't need to configure seasons or styles.
 */
export function rankAllValidOutfits(options: RankOutfitsOptions): RankOutfitsResult {
  const {
    items,
    history,
    cooldownLocks,
    activeDateStr,
    topPreference,
    lockedSlots = {},
  } = options;

  if (items.length === 0) {
    return {
      rankedOutfits: [],
      errorReason: 'empty_wardrobe',
      missingCategories: ['tshirts', 'pants', 'shoes'],
      cooldownBlockedCategories: [],
    };
  }

  const byCategory = (cat: CategoryId) => items.filter((i) => i.category === cat);
  const eligibleIn = (cat: CategoryId) =>
    byCategory(cat).filter(
      (i) => !getItemCooldownState(i, activeDateStr, history, cooldownLocks).isResting
    );

  const eligibleShirts = eligibleIn('shirts');
  const eligibleTshirts = eligibleIn('tshirts');
  const eligiblePants = eligibleIn('pants');
  const eligibleShoes = eligibleIn('shoes');
  const eligibleJackets = eligibleIn('jackets');

  const missingCategories: CategoryId[] = [];
  const cooldownBlockedCategories: CategoryId[] = [];

  const totalAllTops = byCategory('shirts').length + byCategory('tshirts').length;
  const eligibleAllTops = [...eligibleTshirts, ...eligibleShirts];

  if (eligibleAllTops.length === 0) {
    if (totalAllTops > 0) cooldownBlockedCategories.push('tshirts');
    else missingCategories.push('tshirts');
  }

  if (eligiblePants.length === 0) {
    if (byCategory('pants').length > 0) cooldownBlockedCategories.push('pants');
    else missingCategories.push('pants');
  }

  if (eligibleShoes.length === 0) {
    if (byCategory('shoes').length > 0) cooldownBlockedCategories.push('shoes');
    else missingCategories.push('shoes');
  }

  if (missingCategories.length > 0 || cooldownBlockedCategories.length > 0) {
    return {
      rankedOutfits: [],
      errorReason:
        cooldownBlockedCategories.length > 0 && missingCategories.length === 0
          ? 'cooldown_blocked'
          : 'missing_slots',
      missingCategories,
      cooldownBlockedCategories,
    };
  }

  // Determine pools based on simple top preference (تلقائي | تيشرت | قميص | جاكيت)
  let baseTopPool: ClothingItem[] = eligibleAllTops;
  let jacketOptions: (ClothingItem | undefined)[] = [undefined];

  if (topPreference === 'tshirt') {
    if (eligibleTshirts.length === 0) {
      return {
        rankedOutfits: [],
        errorReason: 'missing_preference',
        missingCategories: ['tshirts'],
        cooldownBlockedCategories: byCategory('tshirts').length > 0 ? ['tshirts'] : [],
      };
    }
    baseTopPool = eligibleTshirts;
    jacketOptions = [undefined];
  } else if (topPreference === 'shirt') {
    if (eligibleShirts.length === 0) {
      return {
        rankedOutfits: [],
        errorReason: 'missing_preference',
        missingCategories: ['shirts'],
        cooldownBlockedCategories: byCategory('shirts').length > 0 ? ['shirts'] : [],
      };
    }
    baseTopPool = eligibleShirts;
    jacketOptions = [undefined];
  } else if (topPreference === 'jacket') {
    if (eligibleJackets.length === 0) {
      return {
        rankedOutfits: [],
        errorReason: 'missing_preference',
        missingCategories: ['jackets'],
        cooldownBlockedCategories: byCategory('jackets').length > 0 ? ['jackets'] : [],
      };
    }
    baseTopPool = eligibleAllTops;
    jacketOptions = eligibleJackets.slice(0, 14);
  } else {
    // 'any': Free automatic coordination across ALL tops, both standalone & with jackets!
    baseTopPool = eligibleAllTops;
    jacketOptions =
      eligibleJackets.length > 0 ? [undefined, ...eligibleJackets.slice(0, 10)] : [undefined];
  }

  const applyLock = (slot: OutfitSlotKey, pool: ClothingItem[]): ClothingItem[] => {
    const lockedId = lockedSlots[slot];
    if (!lockedId) return pool;
    const found = pool.find((i) => i.id === lockedId);
    return found ? [found] : pool;
  };

  const finalTopPool = applyLock('top', baseTopPool).slice(0, 22);
  const finalPantsPool = applyLock('pants', eligiblePants).slice(0, 20);
  const finalShoesPool = applyLock('shoes', eligibleShoes).slice(0, 15);

  let finalJacketOptions = jacketOptions;
  if (lockedSlots.jacket) {
    const lockedJacket = eligibleJackets.find((j) => j.id === lockedSlots.jacket);
    if (lockedJacket) finalJacketOptions = [lockedJacket];
  }

  const scored: Omit<RankedOutfit, 'rank' | 'totalCandidates'>[] = [];

  for (const top of finalTopPool) {
    for (const pants of finalPantsPool) {
      for (const shoes of finalShoesPool) {
        for (const jacket of finalJacketOptions) {
          const slots: OutfitSlots = {
            top,
            pants,
            shoes,
            ...(jacket ? { jacket } : {}),
          };
          const evalRes = evaluateOutfitDeterministically(slots);
          scored.push({
            slots,
            signature: getOutfitSignature(slots),
            score: evalRes.score,
            breakdown: evalRes.breakdown,
            directorAnalysis: evalRes.directorAnalysis,
            preference: topPreference,
          });
        }
      }
    }
  }

  // Strictly deterministic multi-key sort (ZERO randomness)
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.breakdown.colorMatrix !== a.breakdown.colorMatrix) {
      return b.breakdown.colorMatrix - a.breakdown.colorMatrix;
    }
    if (b.breakdown.lightnessContrast !== a.breakdown.lightnessContrast) {
      return b.breakdown.lightnessContrast - a.breakdown.lightnessContrast;
    }
    return a.signature.localeCompare(b.signature);
  });

  const totalCandidates = scored.length;
  const rankedOutfits: RankedOutfit[] = scored.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
    totalCandidates,
  }));

  return {
    rankedOutfits,
    missingCategories: [],
    cooldownBlockedCategories: [],
  };
}

/**
 * Deterministically picks the next highest-scoring eligible alternative for a single slot.
 */
export function getDeterministicSlotSwap(
  current: RankedOutfit,
  slot: OutfitSlotKey,
  items: ClothingItem[],
  history: WornOutfitRecord[],
  cooldownLocks: CooldownLockRecord[],
  activeDateStr: string
): RankedOutfit | null {
  const isEligible = (i: ClothingItem) =>
    !getItemCooldownState(i, activeDateStr, history, cooldownLocks).isResting;

  let pool: ClothingItem[] = [];
  if (slot === 'top') {
    if (current.preference === 'tshirt') {
      pool = items.filter((i) => i.category === 'tshirts' && isEligible(i));
    } else if (current.preference === 'shirt') {
      pool = items.filter((i) => i.category === 'shirts' && isEligible(i));
    } else {
      pool = items.filter(
        (i) => (i.category === 'tshirts' || i.category === 'shirts') && isEligible(i)
      );
    }
  } else if (slot === 'jacket') {
    pool = items.filter((i) => i.category === 'jackets' && isEligible(i));
  } else if (slot === 'pants') {
    pool = items.filter((i) => i.category === 'pants' && isEligible(i));
  } else if (slot === 'shoes') {
    pool = items.filter((i) => i.category === 'shoes' && isEligible(i));
  } else if (slot === 'outerShirt') {
    pool = items.filter((i) => i.category === 'shirts' && isEligible(i));
  }

  if (pool.length <= 1) return null;

  const rankedOptions = pool
    .map((candidate) => {
      const nextSlots: OutfitSlots = { ...current.slots, [slot]: candidate };
      const evalRes = evaluateOutfitDeterministically(nextSlots);
      return {
        item: candidate,
        slots: nextSlots,
        signature: getOutfitSignature(nextSlots),
        ...evalRes,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.item.id.localeCompare(b.item.id);
    });

  const currentItemId = current.slots[slot]?.id;
  const currentIdx = rankedOptions.findIndex((o) => o.item.id === currentItemId);
  const nextOption = rankedOptions[(currentIdx + 1) % rankedOptions.length];

  return {
    rank: 1,
    totalCandidates: rankedOptions.length,
    slots: nextOption.slots,
    signature: nextOption.signature,
    score: nextOption.score,
    breakdown: nextOption.breakdown,
    directorAnalysis: nextOption.directorAnalysis,
    preference: current.preference,
  };
}
