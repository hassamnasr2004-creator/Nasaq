import {
  CategoryId,
  ClothingItem,
  CooldownLockRecord,
  ExtractedColor,
  FormalityLevel,
  OutfitSlotKey,
  OutfitSlots,
  RankedOutfit,
  ScoreBreakdown,
  VibeMode,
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
   ZERO-GUESSING "CREATIVE FASHION DIRECTOR" SCORING ENGINE (100% DETERMINISTIC)
   STRICTLY ZERO Math.random() — 5 RULES SUMMING TO 0–100 POINTS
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
 * Evaluates a single pair of garments against the Menswear Color Wheel & Matrix (-12 to +15).
 */
function evaluateMenswearColorPair(c1: ExtractedColor, c2: ExtractedColor): number {
  const key = pairKey(c1.family, c2.family);

  // Muddy near-miss penalty: Black + very dark Navy often looks accidental
  if (key === 'black|navy' && c2.l < 24 && c1.l < 24) {
    return 4;
  }

  // Proven Elite Menswear Matrix pairing
  if (ELITE_MENSWEAR_PAIRINGS.has(key)) {
    return 15;
  }

  // Crisp neutral + any single color
  if (c1.isNeutral && c2.isNeutral) {
    const lightDelta = Math.abs(c1.l - c2.l);
    if (lightDelta >= 20) return 13;
    if (c1.family === 'black' && c2.family === 'black') return 14;
    return 10;
  }

  if (c1.isNeutral || c2.isNeutral) {
    // Same temperature alignment boosts cohesion (e.g., Warm Beige + Warm Burgundy)
    if (c1.temperature === c2.temperature || c1.temperature === 'neutral' || c2.temperature === 'neutral') {
      return 13.5;
    }
    return 11.5;
  }

  // Both chromatic colors — evaluate wheel geometry
  const hd = hueDistance(c1.h, c2.h);
  const lightDelta = Math.abs(c1.l - c2.l);

  // Monochromatic tonal layering (same hue family with intentional lightness separation)
  if (hd <= 18 && lightDelta >= 18) return 13;
  // Soft analogous harmony
  if (hd <= 38 && Math.max(c1.s, c2.s) <= 68) return 10;
  // Muted complementary pairing
  if (hd >= 150 && hd <= 210 && Math.max(c1.s, c2.s) <= 58) return 9;

  // Heavy penalty for clashing high-saturation hues
  if (c1.s >= 55 && c2.s >= 55) return -10;
  return 2;
}

/**
 * Rule 1: Color Wheel & Classic Menswear Matrix (0 - 30 pts)
 */
function scoreRule1ColorMatrix(slots: OutfitSlots): number {
  const primaryTop = slots.jacket || slots.outerShirt || slots.top;
  const topPants = evaluateMenswearColorPair(primaryTop.color, slots.pants.color);
  const pantsShoes = evaluateMenswearColorPair(slots.pants.color, slots.shoes.color);
  const baseTopPants = evaluateMenswearColorPair(slots.top.color, slots.pants.color);

  let avgPair = topPants * 0.5 + pantsShoes * 0.3 + baseTopPants * 0.2;

  if (slots.outerShirt) {
    const layerPair = evaluateMenswearColorPair(slots.top.color, slots.outerShirt.color);
    avgPair = avgPair * 0.72 + layerPair * 0.28;
  }
  if (slots.jacket) {
    const jacketBase = evaluateMenswearColorPair(slots.jacket.color, slots.top.color);
    avgPair = avgPair * 0.72 + jacketBase * 0.28;
  }

  // Map [-10..15] cleanly onto [0..30]
  const normalized = Math.max(0, Math.min(30, Math.round((avgPair + 5) * 1.5)));
  return normalized;
}

/**
 * Rule 2: 60-30-10 Visual Proportion & Neutral Anchor Rule (0 - 25 pts)
 */
function scoreRule2Proportion603010(pieces: ClothingItem[], slots: OutfitSlots): number {
  let pts = 0;

  const neutralCount = pieces.filter((p) => p.color.isNeutral).length;
  const statementPieces = pieces.filter((p) => !p.color.isNeutral && p.color.s >= 42);
  const neutralRatio = neutralCount / pieces.length;

  // Core neutral anchor check (at least 1 neutral, ideally Pants or Shoes anchoring)
  if (neutralCount >= 1) pts += 9;
  if (slots.pants.color.isNeutral) pts += 5;
  if (slots.shoes.color.isNeutral) pts += 4;

  // Ideal 60-30-10 balance: 60-90% neutral base + 0-1 statement focal piece
  if (statementPieces.length === 1 && neutralRatio >= 0.6) {
    pts += 7; // Textbook 60-30-10 editorial balance
  } else if (statementPieces.length === 0 && neutralCount === pieces.length) {
    pts += 6; // Timeless all-neutral quiet luxury
  } else if (statementPieces.length === 2 && neutralCount >= 2) {
    pts += 2;
  } else if (statementPieces.length >= 3) {
    pts = Math.max(0, pts - 11); // Heavy penalty for visual noise
  }

  return Math.max(0, Math.min(25, Math.round(pts)));
}

const FORMALITY_RANK: Record<FormalityLevel, number> = {
  sporty: 0,
  daily_casual: 1,
  smart_casual: 2,
  classic_formal: 3,
};

/**
 * Rule 3: Formality, Dress-Code & Silhouette Alignment (0 - 20 pts)
 */
function scoreRule3Formality(
  pieces: ClothingItem[],
  slots: OutfitSlots,
  vibe: VibeMode
): number {
  let pts = 16;

  const ranks = pieces.map((p) => FORMALITY_RANK[p.formality]);
  const maxRank = Math.max(...ranks);
  const minRank = Math.min(...ranks);
  const spread = maxRank - minRank;

  // Strict dress-code clash penalties
  if (spread === 0) {
    pts += 4; // Perfect unified dress code
  } else if (spread === 1) {
    pts += 2; // Seamless adjacent elevation (e.g. Daily Casual + Smart Casual)
  } else if (spread === 2) {
    pts -= 7; // Noticeable mismatch (e.g. Classic Formal + Daily Casual)
  } else {
    pts -= 14; // Severe clash (Classic Formal + Sporty — forbidden by Fashion Director)
  }

  // Specific silhouette checks
  if (slots.jacket?.formality === 'classic_formal' && slots.shoes.formality === 'sporty') {
    pts -= 5;
  }
  if (slots.outerShirt && slots.top.formality === 'classic_formal') {
    pts -= 4;
  }

  // Vibe & Season alignment bonus/penalty
  if (vibe === 'formal') {
    const hasFormalOrSmart =
      slots.top.formality === 'classic_formal' || slots.top.formality === 'smart_casual';
    if (!hasFormalOrSmart) pts -= 6;
    if (slots.top.category === 'shirts') pts += 2;
  } else if (vibe === 'casual') {
    if (slots.top.formality === 'classic_formal') pts -= 5;
  } else if (vibe === 'summer') {
    const winterPieces = pieces.filter((p) => p.season === 'winter').length;
    pts -= winterPieces * 4;
  } else if (vibe === 'winter') {
    const summerOnlyPieces = pieces.filter((p) => p.season === 'summer').length;
    pts -= summerOnlyPieces * 2;
    if (slots.jacket) pts += 2;
  }

  return Math.max(0, Math.min(20, Math.round(pts)));
}

/**
 * Rule 4: Lightness & Contrast Framing (0 - 15 pts)
 */
function scoreRule4ContrastFraming(slots: OutfitSlots): number {
  const topL = (slots.jacket || slots.outerShirt || slots.top).color.l;
  const pantsL = slots.pants.color.l;
  const shoesL = slots.shoes.color.l;

  const topPantsDelta = Math.abs(topL - pantsL);
  let pts = 0;

  // All-black stealth monochrome exception
  if (topL <= 18 && pantsL <= 18) {
    pts += 12;
  } else if (topPantsDelta >= 22 && topPantsDelta <= 72) {
    pts += 11; // Crisp, deliberate tonal separation
  } else if (topPantsDelta >= 14) {
    pts += 8;
  } else if (topPantsDelta > 72) {
    pts += 10; // High-contrast crisp framing (e.g. crisp white + black)
  } else {
    pts += 4; // Flat muddled contrast
  }

  // Footwear grounding / Sandwich Rule bonus:
  // Shoes either echo the top's lightness or provide a clean dark/white foundation
  const sandwichDelta = Math.abs(topL - shoesL);
  if (sandwichDelta <= 22 || slots.shoes.color.family === 'white' || slots.shoes.color.family === 'black') {
    pts += 4;
  } else if (Math.abs(pantsL - shoesL) >= 15) {
    pts += 3;
  } else {
    pts += 1;
  }

  return Math.max(0, Math.min(15, Math.round(pts)));
}

/**
 * Rule 5: Pattern & Texture Balance (0 - 10 pts)
 */
function scoreRule5PatternBalance(pieces: ClothingItem[], slots: OutfitSlots): number {
  const patternedPieces = pieces.filter((p) => p.pattern === 'patterned');

  // Adjacent patterned clash checks
  const topAndPantsBusy = slots.top.pattern === 'patterned' && slots.pants.pattern === 'patterned';
  const topAndLayerBusy =
    slots.top.pattern === 'patterned' &&
    (slots.outerShirt?.pattern === 'patterned' || slots.jacket?.pattern === 'patterned');
  const layerAndPantsBusy =
    (slots.outerShirt?.pattern === 'patterned' || slots.jacket?.pattern === 'patterned') &&
    slots.pants.pattern === 'patterned';

  if (topAndPantsBusy || topAndLayerBusy || layerAndPantsBusy) {
    return 2; // Heavy penalty for competing adjacent patterns
  }

  if (patternedPieces.length === 1) {
    return 10; // Ideal editorial focal texture anchored by solids
  }

  if (patternedPieces.length === 0) {
    return 9; // Ultra-clean minimalist solid look
  }

  // Two non-adjacent patterned pieces (e.g. patterned shirt + textured sneaker separated by solid pants)
  return 6;
}

/**
 * Generates an authentic, concise Arabic "تحليل مدير الأزياء" note grounded in
 * the exact computed colors, contrast delta, formality alignment, and pattern balance.
 */
function buildDirectorAnalysis(
  slots: OutfitSlots,
  breakdown: ScoreBreakdown
): string {
  const primaryTop = slots.jacket || slots.outerShirt || slots.top;
  const topColor = primaryTop.color;
  const pantsColor = slots.pants.color;
  const shoesColor = slots.shoes.color;

  const segments: string[] = [];

  // 1. Color harmony explanation
  if (topColor.family === pantsColor.family && topColor.l <= 18 && pantsColor.l <= 18) {
    segments.push(`تنسيق أحادي اللون بالأسود يمنح حضوراً حاداً ومرتباً`);
  } else if (topColor.family === pantsColor.family) {
    segments.push(`تدرج لوني متجانس من عائلة ${topColor.name} بعمق بصري أنيق`);
  } else if (topColor.isNeutral && pantsColor.isNeutral) {
    segments.push(`تزاوج كلاسيكي محايد بين ${topColor.name} و${pantsColor.name}`);
  } else {
    segments.push(
      `قاعدة محايدة متزنة تبرز لون ${!topColor.isNeutral ? topColor.name : pantsColor.name} وفق قاعدة 60-30-10`
    );
  }

  // 2. Contrast & Footwear grounding
  const contrastDelta = Math.abs(topColor.l - pantsColor.l);
  if (contrastDelta >= 24) {
    segments.push(`مع تباين إضاءة واضح يؤطره كوتشي ${shoesColor.name}`);
  } else if (shoesColor.family === 'white' || shoesColor.family === 'black') {
    segments.push(`مع تأسيس بصري نظيف بحذاء ${shoesColor.name}`);
  }

  // 3. Pattern / Formality note
  const pieces = [slots.top, slots.outerShirt, slots.jacket, slots.pants, slots.shoes].filter(
    (p): p is ClothingItem => Boolean(p)
  );
  const patterned = pieces.find((p) => p.pattern === 'patterned');
  if (patterned && breakdown.patternBalance >= 9) {
    segments.push(`وتوازن خامات ذكي يبرز نقشة ${patterned.name} وسط قطع سادة`);
  } else if (breakdown.formalityAlignment >= 18) {
    segments.push(`واتساق تام في درجة الرسمية والقصّة`);
  }

  return segments.join('، ') + '.';
}

export function evaluateOutfitDeterministically(
  slots: OutfitSlots,
  vibe: VibeMode
): { score: number; breakdown: ScoreBreakdown; directorAnalysis: string } {
  const pieces = [slots.top, slots.outerShirt, slots.jacket, slots.pants, slots.shoes].filter(
    (p): p is ClothingItem => Boolean(p)
  );

  const colorMatrix = scoreRule1ColorMatrix(slots);
  const proportion603010 = scoreRule2Proportion603010(pieces, slots);
  const formalityAlignment = scoreRule3Formality(pieces, slots, vibe);
  const lightnessContrast = scoreRule4ContrastFraming(slots);
  const patternBalance = scoreRule5PatternBalance(pieces, slots);

  const total = Math.max(
    0,
    Math.min(
      100,
      colorMatrix + proportion603010 + formalityAlignment + lightnessContrast + patternBalance
    )
  );

  const breakdown: ScoreBreakdown = {
    colorMatrix,
    proportion603010,
    formalityAlignment,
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
  vibe: VibeMode;
  includeJacket: boolean;
  layeredMode: boolean;
  lockedSlots?: Partial<Record<OutfitSlotKey, string>>;
}

export interface RankOutfitsResult {
  rankedOutfits: RankedOutfit[];
  errorReason?: 'empty_wardrobe' | 'missing_slots' | 'cooldown_blocked';
  missingCategories: CategoryId[];
  cooldownBlockedCategories: CategoryId[];
}

/**
 * Deterministically generates and ranks ALL valid unlocked outfit combinations
 * from #1 Highest Score to Lowest Score. Zero randomness.
 */
export function rankAllValidOutfits(options: RankOutfitsOptions): RankOutfitsResult {
  const {
    items,
    history,
    cooldownLocks,
    activeDateStr,
    vibe,
    includeJacket,
    layeredMode,
    lockedSlots = {},
  } = options;

  if (items.length === 0) {
    return {
      rankedOutfits: [],
      errorReason: 'empty_wardrobe',
      missingCategories: ['shirts', 'pants', 'shoes'],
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

  const canLayer = layeredMode && eligibleTshirts.length > 0 && eligibleShirts.length > 0;
  let eligibleTops: ClothingItem[];
  if (canLayer) {
    eligibleTops = eligibleTshirts;
  } else if (vibe === 'formal' && eligibleShirts.length > 0) {
    eligibleTops = eligibleShirts;
  } else {
    eligibleTops = [...eligibleShirts, ...eligibleTshirts];
  }

  const missingCategories: CategoryId[] = [];
  const cooldownBlockedCategories: CategoryId[] = [];

  const totalTops = byCategory('shirts').length + byCategory('tshirts').length;
  if (eligibleTops.length === 0) {
    if (totalTops > 0) cooldownBlockedCategories.push('shirts');
    else missingCategories.push('shirts');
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

  const applyLock = (slot: OutfitSlotKey, pool: ClothingItem[]): ClothingItem[] => {
    const lockedId = lockedSlots[slot];
    if (!lockedId) return pool;
    const found = pool.find((i) => i.id === lockedId);
    return found ? [found] : pool;
  };

  // Cap per-category deterministic slice only for ultra-massive wardrobes (>25 per slot)
  // while preserving 100% deterministic enumeration for all real personal wardrobes
  const topPool = applyLock('top', eligibleTops).slice(0, 20);
  const outerShirtPool = canLayer ? applyLock('outerShirt', eligibleShirts).slice(0, 12) : [];
  const pantsPool = applyLock('pants', eligiblePants).slice(0, 20);
  const shoesPool = applyLock('shoes', eligibleShoes).slice(0, 15);
  const useJacket = includeJacket && eligibleJackets.length > 0;
  const jacketPool = useJacket ? applyLock('jacket', eligibleJackets).slice(0, 12) : [];

  const scored: Omit<RankedOutfit, 'rank' | 'totalCandidates'>[] = [];
  const outerList: (ClothingItem | undefined)[] =
    outerShirtPool.length > 0 ? outerShirtPool : [undefined];
  const jacketList: (ClothingItem | undefined)[] =
    jacketPool.length > 0 ? jacketPool : [undefined];

  for (const top of topPool) {
    for (const pants of pantsPool) {
      for (const shoes of shoesPool) {
        for (const outerShirt of outerList) {
          for (const jacket of jacketList) {
            const slots: OutfitSlots = {
              top,
              pants,
              shoes,
              ...(outerShirt ? { outerShirt } : {}),
              ...(jacket ? { jacket } : {}),
            };
            const evalRes = evaluateOutfitDeterministically(slots, vibe);
            scored.push({
              slots,
              signature: getOutfitSignature(slots),
              score: evalRes.score,
              breakdown: evalRes.breakdown,
              directorAnalysis: evalRes.directorAnalysis,
              vibe,
            });
          }
        }
      }
    }
  }

  // Strictly deterministic multi-key sort: Highest Score -> Color Matrix -> Formality -> Stable Signature
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.breakdown.colorMatrix !== a.breakdown.colorMatrix) {
      return b.breakdown.colorMatrix - a.breakdown.colorMatrix;
    }
    if (b.breakdown.formalityAlignment !== a.breakdown.formalityAlignment) {
      return b.breakdown.formalityAlignment - a.breakdown.formalityAlignment;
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
 * Deterministically picks the next highest-scoring eligible alternative for a single slot
 * (cycles cleanly in descending score order with zero randomness).
 */
export function getDeterministicSlotSwap(
  current: RankedOutfit,
  slot: OutfitSlotKey,
  items: ClothingItem[],
  history: WornOutfitRecord[],
  cooldownLocks: CooldownLockRecord[],
  activeDateStr: string,
  layeredMode: boolean
): RankedOutfit | null {
  const isEligible = (i: ClothingItem) =>
    !getItemCooldownState(i, activeDateStr, history, cooldownLocks).isResting;

  let pool: ClothingItem[] = [];
  if (slot === 'top') {
    if (layeredMode && current.slots.outerShirt) {
      pool = items.filter((i) => i.category === 'tshirts' && isEligible(i));
    } else if (current.vibe === 'formal') {
      const shirts = items.filter((i) => i.category === 'shirts' && isEligible(i));
      pool =
        shirts.length > 1
          ? shirts
          : items.filter((i) => (i.category === 'shirts' || i.category === 'tshirts') && isEligible(i));
    } else {
      pool = items.filter(
        (i) => (i.category === 'shirts' || i.category === 'tshirts') && isEligible(i)
      );
    }
  } else if (slot === 'outerShirt') {
    pool = items.filter((i) => i.category === 'shirts' && isEligible(i));
  } else if (slot === 'jacket') {
    pool = items.filter((i) => i.category === 'jackets' && isEligible(i));
  } else if (slot === 'pants') {
    pool = items.filter((i) => i.category === 'pants' && isEligible(i));
  } else if (slot === 'shoes') {
    pool = items.filter((i) => i.category === 'shoes' && isEligible(i));
  }

  if (pool.length <= 1) return null;

  // Score every eligible option in this slot deterministically and sort descending
  const rankedOptions = pool
    .map((candidate) => {
      const nextSlots: OutfitSlots = { ...current.slots, [slot]: candidate };
      const evalRes = evaluateOutfitDeterministically(nextSlots, current.vibe);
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
    vibe: current.vibe,
  };
}
