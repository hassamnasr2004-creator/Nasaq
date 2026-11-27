import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ImagePlus,
  Lock,
  RefreshCw,
  RotateCcw,
  Unlock,
} from 'lucide-react';
import {
  CATEGORY_MAP,
  CategoryId,
  ClothingItem,
  OutfitSlotKey,
  PATTERN_LABELS,
  RankedOutfit,
  TOP_PREFERENCE_OPTIONS,
  TopPreference,
  WornOutfitRecord,
} from '../types/wardrobe';
import {
  RankOutfitsResult,
  formatArabicDate,
  getOutfitSignature,
} from '../lib/outfitEngine';
import { CategoryIcon } from './CategoryIcons';

interface OutfitStudioProps {
  items: ClothingItem[];
  history: WornOutfitRecord[];
  activeDateStr: string;
  topPreference: TopPreference;
  onChangeTopPreference: (pref: TopPreference) => void;
  currentOutfit: RankedOutfit | null;
  rankingResult: RankOutfitsResult | null;
  activeRankIndex: number;
  lockedSlots: Partial<Record<OutfitSlotKey, string>>;
  onToggleLockSlot: (slot: OutfitSlotKey, itemId: string) => void;
  onNextRankedOutfit: () => void;
  onResetToTopRanked: () => void;
  onSwapSlot: (slot: OutfitSlotKey) => void;
  onWearOutfit: (outfit: RankedOutfit) => Promise<void>;
  onOpenBulkUpload: () => void;
  onUnlockAllRestingForDate: () => Promise<void>;
  restingIds: Set<string>;
}

const SLOT_TITLES: Record<OutfitSlotKey, string> = {
  jacket: 'جاكيت',
  outerShirt: 'قميص',
  top: 'القطعة العلوية',
  pants: 'البنطلون',
  shoes: 'الكوتشي / الجزمة',
};

export function OutfitStudio({
  items,
  history,
  activeDateStr,
  topPreference,
  onChangeTopPreference,
  currentOutfit,
  rankingResult,
  activeRankIndex,
  lockedSlots,
  onToggleLockSlot,
  onNextRankedOutfit,
  onResetToTopRanked,
  onSwapSlot,
  onWearOutfit,
  onOpenBulkUpload,
  onUnlockAllRestingForDate,
  restingIds,
}: OutfitStudioProps) {
  const [showBreakdown, setShowBreakdown] = useState(false);

  const todayRecord = history.find((h) => h.dateStr === activeDateStr);

  const countReady = (cats: CategoryId[]) =>
    items.filter((i) => cats.includes(i.category) && !restingIds.has(i.id)).length;

  const readyTops = countReady(['tshirts', 'shirts', 'jackets']);
  const readyTshirts = countReady(['tshirts']);
  const readyShirts = countReady(['shirts']);
  const readyJackets = countReady(['jackets']);
  const readyPants = countReady(['pants']);
  const readyShoes = countReady(['shoes']);

  const totalRankedCount = rankingResult?.rankedOutfits.length ?? 0;

  const isCurrentWornToday = Boolean(
    currentOutfit &&
      todayRecord &&
      getOutfitSignature(currentOutfit.slots) ===
        [
          todayRecord.slotIds.jacketId || '-',
          todayRecord.slotIds.outerShirtId || '-',
          todayRecord.slotIds.topId || '-',
          todayRecord.slotIds.pantsId || '-',
          todayRecord.slotIds.shoesId || '-',
        ].join('|')
  );

  const activePieces: { key: OutfitSlotKey; item: ClothingItem }[] = currentOutfit
    ? [
        { key: 'top', item: currentOutfit.slots.top },
        { key: 'pants', item: currentOutfit.slots.pants },
        { key: 'shoes', item: currentOutfit.slots.shoes },
      ]
    : [];

  const gridClassForCount = () => 'grid-cols-3';

  const scoreAccentClass =
    (currentOutfit?.score ?? 0) >= 85
      ? 'text-[#1D7A4C]'
      : (currentOutfit?.score ?? 0) >= 70
        ? 'text-[#0066CC]'
        : 'text-[#9A6700]';

  const availabilityForPref = (pref: TopPreference): string => {
    if (pref === 'tshirt') return `${readyTshirts} متاح`;
    if (pref === 'shirt') return `${readyShirts} متاح`;
    if (pref === 'jacket') return `${readyJackets} متاح`;
    return `${items.length - restingIds.size} قطعة متاحة`;
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
      {/* Primary Stage: Flat-Lay Lookbook Card */}
      <section className="lg:col-span-8 bg-white rounded-[28px] border border-black/[0.06] p-3.5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 mb-5 border-b border-black/[0.06]">
          <div className="space-y-1">
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#111113] tracking-tight">
              منسق الطقم اليومي
            </h1>
            <p className="text-sm text-[#6E6E73]">
              {formatArabicDate(activeDateStr)}
              {currentOutfit && totalRankedCount > 0 ? (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="tabular-nums font-medium text-[#111113]">
                    الترشيح #{currentOutfit.rank} من أصل {currentOutfit.totalCandidates} طقم
                  </span>
                </>
              ) : null}
            </p>
          </div>

          {currentOutfit && (
            <div className="flex items-center gap-3 bg-[#F7F7F5] border border-black/[0.06] rounded-2xl px-4 py-2.5 shrink-0">
              <Award className={`w-5 h-5 ${scoreAccentClass}`} />
              <div>
                <div className="text-[11px] text-[#6E6E73] leading-none">تناسق الألوان</div>
                <div
                  className={`font-display text-xl font-extrabold leading-tight tabular-nums ${scoreAccentClass}`}
                >
                  {currentOutfit.score}%
                </div>
              </div>
            </div>
          )}
        </div>

        {currentOutfit ? (
          <div className="space-y-5">
            {/* Pure Color Harmony Director Note & 4-Rule Breakdown */}
            <div className="rounded-2xl bg-[#F7F7F5] border border-black/[0.05] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-xs font-extrabold text-[#111113]">
                      تحليل تناسق الألوان
                    </span>
                    <span className="flex items-center gap-1">
                      {activePieces.map(({ key, item }) => (
                        <span
                          key={`dot-${key}`}
                          className="w-3 h-3 rounded-full border border-black/15"
                          style={{ backgroundColor: item.color.hex }}
                          title={item.color.name}
                        />
                      ))}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#3A3A3F] leading-relaxed">
                    {currentOutfit.directorAnalysis}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowBreakdown((v) => !v)}
                  className="h-8 px-2.5 rounded-lg bg-white border border-black/[0.07] text-[11px] font-bold text-[#111113] flex items-center gap-1 shrink-0 hover:bg-[#EFEFED] transition-colors whitespace-nowrap"
                >
                  <span>تفاصيل التناسق</span>
                  {showBreakdown ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showBreakdown && (
                <div className="pt-3 border-t border-black/[0.06] grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                  {[
                    {
                      label: 'مصفوفة الألوان',
                      val: currentOutfit.breakdown.colorMatrix,
                      max: 45,
                    },
                    {
                      label: 'توازن 60-30-10',
                      val: currentOutfit.breakdown.proportion603010,
                      max: 25,
                    },
                    {
                      label: 'تباين الإضاءة',
                      val: currentOutfit.breakdown.lightnessContrast,
                      max: 20,
                    },
                    {
                      label: 'السادة والمنقوش',
                      val: currentOutfit.breakdown.patternBalance,
                      max: 10,
                    },
                  ].map((axis) => (
                    <div
                      key={axis.label}
                      className="rounded-xl bg-white border border-black/[0.05] p-2.5"
                    >
                      <div className="text-[10px] text-[#6E6E73] mb-0.5">{axis.label}</div>
                      <div className="font-display text-sm font-extrabold text-[#111113] tabular-nums">
                        {axis.val}
                        <span className="text-[11px] font-medium text-[#8E8E93]">/{axis.max}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Side-by-Side 3-Piece Outfit Grid (Mobile & Desktop) */}
            <AnimatePresence mode="popLayout">
              <motion.div
                key={currentOutfit.signature}
                initial={{ opacity: 0.45, scale: 0.985 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className={`grid gap-2 sm:gap-4 ${gridClassForCount()}`}
              >
                {activePieces.map(({ key, item }) => {
                  const isLocked = lockedSlots[key] === item.id;
                  const slotTitle =
                    key === 'top'
                      ? CATEGORY_MAP[item.category].singular
                      : SLOT_TITLES[key];

                  return (
                    <div
                      key={`${key}-${item.id}`}
                      className="group relative flex flex-col rounded-xl sm:rounded-2xl bg-[#F7F7F5] overflow-hidden border border-black/[0.05]"
                    >
                      <div className="relative aspect-[3/4] sm:aspect-[4/5] bg-[#EFEFED] overflow-hidden">
                        <img
                          src={item.imageDataUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />

                        {/* Desktop/Tablet Overlay Controls */}
                        <div className="hidden sm:flex absolute top-2.5 left-2.5 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onToggleLockSlot(key, item.id)}
                            title={isLocked ? 'إلغاء تثبيت القطعة' : 'تثبيت القطعة دي'}
                            aria-label={isLocked ? 'إلغاء تثبيت القطعة' : 'تثبيت القطعة دي'}
                            className={`w-9 h-9 rounded-full backdrop-blur-md flex items-center justify-center transition-all active:scale-95 ${
                              isLocked
                                ? 'bg-[#111113] text-white shadow-sm'
                                : 'bg-white/88 text-[#111113] hover:bg-white shadow-xs'
                            }`}
                          >
                            {isLocked ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Unlock className="w-4 h-4" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => onSwapSlot(key)}
                            title="تبديل القطعة دي بالبديل الأنسب لونياً"
                            aria-label={`تبديل ${slotTitle} فقط`}
                            className="w-9 h-9 rounded-full bg-white/88 hover:bg-white text-[#111113] backdrop-blur-md flex items-center justify-center shadow-xs transition-all active:scale-95"
                          >
                            <RefreshCw className="w-4 h-4" />
                          </button>
                        </div>

                        {isLocked && (
                          <div className="absolute bottom-1.5 right-1.5 sm:bottom-2.5 sm:right-2.5 bg-[#111113]/82 backdrop-blur-md text-white text-[10px] sm:text-[11px] font-medium px-1.5 py-0.5 sm:px-2.5 sm:py-1 rounded-md sm:rounded-lg">
                            مثبتة
                          </div>
                        )}
                      </div>

                      <div className="p-2 sm:p-3.5 flex-1">
                        <div className="flex items-center justify-between gap-1 sm:gap-2 mb-0.5">
                          <span className="text-[10px] sm:text-[11px] font-medium text-[#6E6E73] truncate">
                            {slotTitle}
                          </span>
                          <span
                            className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border border-black/15 shrink-0"
                            style={{ backgroundColor: item.color.hex }}
                          />
                        </div>
                        <h3 className="font-display text-[11px] sm:text-sm font-bold text-[#111113] truncate">
                          {item.name}
                        </h3>
                        <p className="text-[10px] sm:text-xs text-[#6E6E73] mt-0.5 truncate">
                          {item.color.name}
                          <span className="hidden sm:inline">
                            {' '}
                            · {PATTERN_LABELS[item.pattern]}
                          </span>
                        </p>
                      </div>

                      {/* Mobile Touch-Friendly Controls Bar (keeps clothing photo 100% unobstructed) */}
                      <div className="grid grid-cols-2 sm:hidden border-t border-black/[0.06] bg-white divide-x divide-x-reverse divide-black/[0.06]">
                        <button
                          type="button"
                          onClick={() => onToggleLockSlot(key, item.id)}
                          aria-label={isLocked ? 'إلغاء تثبيت القطعة' : 'تثبيت القطعة دي'}
                          className={`h-10 flex items-center justify-center transition-colors active:bg-black/5 ${
                            isLocked
                              ? 'bg-[#111113] text-white'
                              : 'text-[#111113]'
                          }`}
                        >
                          {isLocked ? (
                            <Lock className="w-3.5 h-3.5" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onSwapSlot(key)}
                          aria-label={`تبديل ${slotTitle} فقط`}
                          className="h-10 flex items-center justify-center text-[#111113] active:bg-black/5 transition-colors"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            </AnimatePresence>

            {/* Primary Actions */}
            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => onWearOutfit(currentOutfit)}
                className={`flex-1 h-12 px-5 rounded-2xl font-display text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.985] whitespace-nowrap ${
                  isCurrentWornToday
                    ? 'bg-[#1D7A4C] text-white hover:bg-[#186840]'
                    : 'bg-[#111113] text-white hover:bg-[#242429]'
                }`}
              >
                {isCurrentWornToday ? (
                  <>
                    <CheckCircle2 className="w-[18px] h-[18px]" />
                    <span>تم اعتماد ولبس الطقم النهاردة</span>
                  </>
                ) : (
                  <>
                    <Check className="w-[18px] h-[18px]" />
                    <span>اعتماد ولبس الطقم النهاردة</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onNextRankedOutfit}
                  disabled={totalRankedCount <= 1}
                  className="flex-1 sm:flex-initial h-12 px-5 rounded-2xl bg-[#F4F4F2] hover:bg-[#EAEAE6] disabled:opacity-45 text-[#111113] font-display text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.985] whitespace-nowrap"
                >
                  <span>عرض تناسق مختلف</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>

                {activeRankIndex > 0 && (
                  <button
                    type="button"
                    onClick={onResetToTopRanked}
                    title="العودة لأعلى تناسق ألوان (#1)"
                    className="h-12 px-3.5 rounded-2xl bg-white border border-black/[0.08] hover:bg-[#F4F4F2] text-[#111113] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>#1</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* Clean Single-Action Empty / Cooldown / Missing-Preference State */
          <div className="py-4 space-y-5">
            {rankingResult?.errorReason === 'cooldown_blocked' ? (
              <div className="rounded-2xl bg-[#FAF8F2] border border-[#E5DEC9] p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white border border-black/[0.06] flex items-center justify-center text-[#9A6700] shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-bold text-[#111113]">
                      بعض القطع الأساسية في فترة راحة اليوم
                    </h2>
                    <p className="text-sm text-[#55555A] leading-relaxed">
                      قطع طقم امبارح مقفولة تلقائياً لمنع التكرار. تقدر ترفع قطع إضافية، تفك
                      الراحة يدوياً، أو تضغط «تجربة اليوم التالي» بالأعلى لتعود متاحة تلقائياً.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={onUnlockAllRestingForDate}
                    className="h-11 px-4 rounded-xl bg-[#111113] text-white font-display text-xs font-bold flex items-center gap-2 hover:bg-[#242429] transition-colors"
                  >
                    <Unlock className="w-4 h-4" />
                    <span>إتاحة القطع للبس من تاني</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenBulkUpload}
                    className="h-11 px-4 rounded-xl bg-white border border-black/[0.08] text-[#111113] font-display text-xs font-bold flex items-center gap-2 hover:bg-[#F4F4F2] transition-colors"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>رفع ملابس إضافية</span>
                  </button>
                </div>
              </div>
            ) : rankingResult?.errorReason === 'missing_preference' ? (
              <div className="rounded-2xl bg-[#F7F7F5] border border-black/[0.06] p-6 text-center space-y-4">
                <p className="font-display text-base font-bold text-[#111113]">
                  لا توجد قطع متاحة من اختيار «
                  {TOP_PREFERENCE_OPTIONS.find((o) => o.id === topPreference)?.label}» اليوم
                </p>
                <p className="text-sm text-[#6E6E73]">
                  يمكنك الرجوع لاختيار «تلقائي (براحته)» أو رفع قطع جديدة الآن.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => onChangeTopPreference('any')}
                    className="h-11 px-5 rounded-xl bg-[#111113] text-white font-display text-xs font-bold hover:bg-[#232327] transition-colors"
                  >
                    اختيار تلقائي (براحته)
                  </button>
                  <button
                    type="button"
                    onClick={onOpenBulkUpload}
                    className="h-11 px-5 rounded-xl bg-white border border-black/[0.08] text-[#111113] font-display text-xs font-bold flex items-center gap-2 hover:bg-[#EFEFED] transition-colors"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>رفع ملابس جديدة</span>
                  </button>
                </div>
              </div>
            ) : (
              /* Single Unified One-Shot Upload Empty State (NO separate category forms!) */
              <div className="rounded-3xl bg-[#F8F8F6] border border-dashed border-black/[0.15] p-6 sm:p-10 text-center space-y-5">
                <div className="w-14 h-14 rounded-2xl bg-white border border-black/[0.06] flex items-center justify-center text-[#111113] mx-auto shadow-xs">
                  <ImagePlus className="w-7 h-7" />
                </div>

                <div className="max-w-md mx-auto space-y-1.5">
                  <h2 className="font-display text-xl font-extrabold text-[#111113]">
                    ارفع لبسك كله مرة واحدة
                  </h2>
                  <p className="text-sm text-[#6E6E73] leading-relaxed">
                    اختار كل صور تيشرتاتك، قمصانك، جواكتك، بناطيلك، وكوتشياتك دفعة واحدة — والمحرك
                    هيحلل ألوانها وينسقلك أفضل طقم بنسبة 100% تناسق ألوان.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onOpenBulkUpload}
                  className="h-12 px-7 rounded-2xl bg-[#111113] hover:bg-[#232327] text-white font-display text-sm font-bold inline-flex items-center gap-2.5 shadow-[0_10px_28px_rgba(17,17,19,0.16)] transition-all active:scale-[0.98]"
                >
                  <ImagePlus className="w-5 h-5" />
                  <span>اختيار كل صور اللبس مرة واحدة</span>
                </button>

                {/* Quiet inline readiness summary (zero pill boxes) */}
                <div className="pt-3 border-t border-black/[0.06] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-[#6E6E73] tabular-nums">
                  <span className={readyTops > 0 ? 'text-[#1D7A4C] font-bold' : ''}>
                    من فوق (تيشرت/قميص/جاكيت): {readyTops}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={readyPants > 0 ? 'text-[#1D7A4C] font-bold' : ''}>
                    بناطيل: {readyPants}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={readyShoes > 0 ? 'text-[#1D7A4C] font-bold' : ''}>
                    كوتشي / جزمة: {readyShoes}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Secondary Simple Control Rail: ONLY "تيشرت ولا قميص ولا جاكيت؟" */}
      <aside className="lg:col-span-4 space-y-5">
        <div className="bg-white rounded-[28px] border border-black/[0.06] p-5 space-y-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#111113]">
              عايز تلبس إيه النهاردة؟
            </h2>
            <p className="text-xs text-[#6E6E73] mt-0.5">
              سيبه يختارلك براحته أو حدد تيشرت، قميص، أو جاكيت بس
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {TOP_PREFERENCE_OPTIONS.map((option, idx) => {
              const active = topPreference === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onChangeTopPreference(option.id)}
                  className={`p-3.5 rounded-2xl text-right transition-all min-h-[60px] border flex flex-col justify-between ${
                    idx === 0 ? 'col-span-2' : ''
                  } ${
                    active
                      ? 'bg-[#111113] text-white border-[#111113]'
                      : 'bg-[#F7F7F5] text-[#111113] border-transparent hover:bg-[#EFEFED]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold">{option.label}</span>
                    {option.id !== 'any' && (
                      <CategoryIcon
                        category={
                          option.id === 'tshirt'
                            ? 'tshirts'
                            : option.id === 'shirt'
                              ? 'shirts'
                              : 'jackets'
                        }
                        className="w-4 h-4 opacity-80"
                      />
                    )}
                  </div>
                  <div
                    className={`text-[11px] mt-1 tabular-nums truncate ${
                      active ? 'text-white/75' : 'text-[#6E6E73]'
                    }`}
                  >
                    {idx === 0 ? option.shortDesc : availabilityForPref(option.id)}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-black/[0.06] space-y-2.5">
            <button
              type="button"
              onClick={onNextRankedOutfit}
              disabled={totalRankedCount <= 1}
              className="w-full h-12 px-5 rounded-2xl bg-[#0066CC] hover:bg-[#0055B3] disabled:bg-black/10 disabled:text-black/35 text-white font-display text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.985] whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              <span>
                {totalRankedCount > 1 ? 'عرض تناسق مختلف' : 'أفضل تناسق ألوان متاح (#1)'}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenBulkUpload}
              className="w-full h-11 px-4 rounded-2xl bg-[#F7F7F5] hover:bg-[#EFEFED] text-[#111113] font-display text-xs font-bold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <ImagePlus className="w-4 h-4" />
              <span>رفع ملابس جديدة مرة واحدة</span>
            </button>
          </div>
        </div>

        {/* Today's Confirmed Look Summary */}
        {todayRecord && (
          <div className="bg-white rounded-[24px] border border-black/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#1D7A4C]" />
                <span className="font-display text-xs font-bold text-[#111113]">
                  طقم اليوم المعتمد
                </span>
              </div>
              <span className="text-[11px] text-[#6E6E73]">سيُحجب غداً تلقائياً</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              {todayRecord.itemIds.map((id) => {
                const found = items.find((i) => i.id === id);
                if (!found) return null;
                return (
                  <img
                    key={id}
                    src={found.imageDataUrl}
                    alt={found.name}
                    referrerPolicy="no-referrer"
                    className="w-12 h-14 rounded-xl object-cover bg-[#F2F2F0] border border-black/[0.06] shrink-0"
                  />
                );
              })}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
