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
  Layers,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Unlock,
} from 'lucide-react';
import {
  CATEGORY_MAP,
  CategoryId,
  ClothingItem,
  FORMALITY_LABELS,
  OutfitSlotKey,
  PATTERN_LABELS,
  RankedOutfit,
  VIBE_OPTIONS,
  VibeMode,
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
  vibe: VibeMode;
  onChangeVibe: (vibe: VibeMode) => void;
  includeJacket: boolean;
  onToggleJacket: (next: boolean) => void;
  layeredMode: boolean;
  onToggleLayered: (next: boolean) => void;
  currentOutfit: RankedOutfit | null;
  rankingResult: RankOutfitsResult | null;
  activeRankIndex: number;
  lockedSlots: Partial<Record<OutfitSlotKey, string>>;
  onToggleLockSlot: (slot: OutfitSlotKey, itemId: string) => void;
  onNextRankedOutfit: () => void;
  onResetToTopRanked: () => void;
  onSwapSlot: (slot: OutfitSlotKey) => void;
  onWearOutfit: (outfit: RankedOutfit) => Promise<void>;
  onOpenCategory: (category: CategoryId) => void;
  onUnlockAllRestingForDate: () => Promise<void>;
  restingIds: Set<string>;
}

const SLOT_TITLES: Record<OutfitSlotKey, string> = {
  jacket: 'الجاكيت',
  outerShirt: 'قميص مفتوح',
  top: 'القطعة العلوية',
  pants: 'البنطلون',
  shoes: 'الكوتشي',
};

export function OutfitStudio({
  items,
  history,
  activeDateStr,
  vibe,
  onChangeVibe,
  includeJacket,
  onToggleJacket,
  layeredMode,
  onToggleLayered,
  currentOutfit,
  rankingResult,
  activeRankIndex,
  lockedSlots,
  onToggleLockSlot,
  onNextRankedOutfit,
  onResetToTopRanked,
  onSwapSlot,
  onWearOutfit,
  onOpenCategory,
  onUnlockAllRestingForDate,
  restingIds,
}: OutfitStudioProps) {
  const [showBreakdown, setShowBreakdown] = useState(false);

  const todayRecord = history.find((h) => h.dateStr === activeDateStr);

  const countReady = (cats: CategoryId[]) =>
    items.filter((i) => cats.includes(i.category) && !restingIds.has(i.id)).length;
  const countTotal = (cats: CategoryId[]) =>
    items.filter((i) => cats.includes(i.category)).length;

  const readyTops = countReady(['shirts', 'tshirts']);
  const readyShirts = countReady(['shirts']);
  const readyTshirts = countReady(['tshirts']);
  const readyPants = countReady(['pants']);
  const readyShoes = countReady(['shoes']);
  const readyJackets = countReady(['jackets']);

  const totalTops = countTotal(['shirts', 'tshirts']);
  const totalPants = countTotal(['pants']);
  const totalShoes = countTotal(['shoes']);
  const totalJackets = countTotal(['jackets']);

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
        ...(currentOutfit.slots.jacket
          ? [{ key: 'jacket' as OutfitSlotKey, item: currentOutfit.slots.jacket }]
          : []),
        ...(currentOutfit.slots.outerShirt
          ? [{ key: 'outerShirt' as OutfitSlotKey, item: currentOutfit.slots.outerShirt }]
          : []),
        { key: 'top' as OutfitSlotKey, item: currentOutfit.slots.top },
        { key: 'pants' as OutfitSlotKey, item: currentOutfit.slots.pants },
        { key: 'shoes' as OutfitSlotKey, item: currentOutfit.slots.shoes },
      ]
    : [];

  const gridClassForCount = (count: number) => {
    if (count === 3) return 'grid-cols-1 sm:grid-cols-3';
    if (count === 4) return 'grid-cols-2';
    return 'grid-cols-2 sm:grid-cols-3';
  };

  const scoreAccentClass =
    (currentOutfit?.score ?? 0) >= 85
      ? 'text-[#1D7A4C]'
      : (currentOutfit?.score ?? 0) >= 70
        ? 'text-[#0066CC]'
        : 'text-[#9A6700]';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
      {/* Primary Stage: Flat-Lay Lookbook Card */}
      <section className="lg:col-span-8 bg-white rounded-[28px] border border-black/[0.06] p-5 sm:p-7">
        {/* Stage Header with Deterministic Compatibility Score */}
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
                    الترشيح #{currentOutfit.rank} من أصل {currentOutfit.totalCandidates} طقم محسوب
                  </span>
                </>
              ) : null}
            </p>
          </div>

          {currentOutfit && (
            <div className="flex items-center gap-3 bg-[#F7F7F5] border border-black/[0.06] rounded-2xl px-4 py-2.5 shrink-0">
              <Award className={`w-5 h-5 ${scoreAccentClass}`} />
              <div>
                <div className="text-[11px] text-[#6E6E73] leading-none">دقة التناسق</div>
                <div
                  className={`font-display text-xl font-extrabold leading-tight tabular-nums ${scoreAccentClass}`}
                >
                  {currentOutfit.score}%
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Lookbook Content */}
        {currentOutfit ? (
          <div className="space-y-5">
            {/* Fashion Director Note & 5-Rule Deterministic Breakdown */}
            <div className="rounded-2xl bg-[#F7F7F5] border border-black/[0.05] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-xs font-extrabold text-[#111113]">
                      تحليل مدير الأزياء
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
                  <span>تفاصيل التقييم</span>
                  {showBreakdown ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {showBreakdown && (
                <div className="pt-3 border-t border-black/[0.06] grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
                  {[
                    {
                      label: 'مصفوفة الألوان',
                      val: currentOutfit.breakdown.colorMatrix,
                      max: 30,
                    },
                    {
                      label: 'توازن 60-30-10',
                      val: currentOutfit.breakdown.proportion603010,
                      max: 25,
                    },
                    {
                      label: 'الرسمية والقصّة',
                      val: currentOutfit.breakdown.formalityAlignment,
                      max: 20,
                    },
                    {
                      label: 'تباين الإضاءة',
                      val: currentOutfit.breakdown.lightnessContrast,
                      max: 15,
                    },
                    {
                      label: 'توازن النقوش',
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

            {/* Flat-Lay Grid */}
            <AnimatePresence mode="popLayout">
              <motion.div
                key={currentOutfit.signature}
                initial={{ opacity: 0.45, scale: 0.985 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className={`grid gap-4 ${gridClassForCount(activePieces.length)}`}
              >
                {activePieces.map(({ key, item }) => {
                  const isLocked = lockedSlots[key] === item.id;
                  const slotTitle =
                    key === 'top'
                      ? currentOutfit.slots.outerShirt
                        ? 'تيشرت داخلي'
                        : CATEGORY_MAP[item.category].singular
                      : SLOT_TITLES[key];

                  return (
                    <div
                      key={`${key}-${item.id}`}
                      className="group relative flex flex-col rounded-2xl bg-[#F7F7F5] overflow-hidden border border-black/[0.05]"
                    >
                      <div className="relative aspect-[4/5] bg-[#EFEFED] overflow-hidden">
                        <img
                          src={item.imageDataUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />

                        {/* Slot Controls: Lock & Deterministic Single-Piece Swap */}
                        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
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
                            title="تبديل القطعة دي بالبديل الأعلى تقييماً"
                            aria-label={`تبديل ${slotTitle} فقط`}
                            className="w-9 h-9 rounded-full bg-white/88 hover:bg-white text-[#111113] backdrop-blur-md flex items-center justify-center shadow-xs transition-all active:scale-95"
                          >
                            <RefreshCw className="w-4 h-4" />
                          </button>
                        </div>

                        {isLocked && (
                          <div className="absolute bottom-2.5 right-2.5 bg-[#111113]/82 backdrop-blur-md text-white text-[11px] font-medium px-2.5 py-1 rounded-lg">
                            مثبتة
                          </div>
                        )}
                      </div>

                      <div className="p-3.5">
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="text-[11px] font-medium text-[#6E6E73]">
                            {slotTitle}
                          </span>
                          <span
                            className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                            style={{ backgroundColor: item.color.hex }}
                          />
                        </div>
                        <h3 className="font-display text-sm font-bold text-[#111113] truncate">
                          {item.name}
                        </h3>
                        <p className="text-xs text-[#6E6E73] mt-0.5 truncate">
                          {item.color.name} · {PATTERN_LABELS[item.pattern]} ·{' '}
                          {FORMALITY_LABELS[item.formality]}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            </AnimatePresence>

            {/* Primary Lookbook Actions — Deterministic Ranking Navigation */}
            <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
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

              <button
                type="button"
                onClick={onNextRankedOutfit}
                disabled={totalRankedCount <= 1}
                className="h-12 px-5 rounded-2xl bg-[#F4F4F2] hover:bg-[#EAEAE6] disabled:opacity-45 text-[#111113] font-display text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.985] whitespace-nowrap"
              >
                <span>الترشيح الاحترافي التالي</span>
                <ArrowLeft className="w-4 h-4" />
              </button>

              {activeRankIndex > 0 && (
                <button
                  type="button"
                  onClick={onResetToTopRanked}
                  title="العودة للترشيح #1 الأعلى تقييماً"
                  className="h-12 px-3.5 rounded-2xl bg-white border border-black/[0.08] hover:bg-[#F4F4F2] text-[#111113] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>#1</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          /* Empty State OR Cooldown-Blocked State */
          <div className="py-4 space-y-6">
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
                      قاعدة منع التكرار تحجب القطع التي اتلبست امبارح تلقائياً لمدة 24 ساعة. يمكنك
                      إضافة قطعة أخرى، فك الراحة يدوياً، أو تجربة «اليوم التالي» بالأعلى لتعود
                      متاحة تلقائياً.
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
                    <span>إتاحة القطع المتوقفة للبس من تاني</span>
                  </button>
                  {rankingResult.cooldownBlockedCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => onOpenCategory(cat)}
                      className="h-11 px-4 rounded-xl bg-white border border-black/[0.08] text-[#111113] font-display text-xs font-bold flex items-center gap-2 hover:bg-[#F4F4F2] transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>إضافة {CATEGORY_MAP[cat].singular} جديد</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="max-w-lg">
                  <h2 className="font-display text-lg font-bold text-[#111113] mb-1">
                    ابدأ برفع ملابسك الأساسية ليبدأ محرك مدير الأزياء
                  </h2>
                  <p className="text-sm text-[#6E6E73] leading-relaxed">
                    أضف على الأقل قطعة علوية واحدة (قميص أو تيشرت)، بنطلون واحد، وكوتشي واحد
                    ليقوم المحرك بحساب أدق تنسيق بدون أي عشوائية.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  {[
                    {
                      title: 'قطعة علوية',
                      subtitle: 'قميص أو تيشرت',
                      category: 'shirts' as CategoryId,
                      secondaryCategory: 'tshirts' as CategoryId,
                      ready: readyTops,
                      total: totalTops,
                    },
                    {
                      title: 'بناطيل',
                      subtitle: 'جينز أو تشينو أو كلاسيك',
                      category: 'pants' as CategoryId,
                      ready: readyPants,
                      total: totalPants,
                    },
                    {
                      title: 'كوتشي',
                      subtitle: 'سنيكرز أو حذاء يومي',
                      category: 'shoes' as CategoryId,
                      ready: readyShoes,
                      total: totalShoes,
                    },
                  ].map((req) => {
                    const isReady = req.ready > 0;
                    const isBlocked = !isReady && req.total > 0;

                    return (
                      <div
                        key={req.title}
                        className={`rounded-2xl p-4 border flex flex-col justify-between gap-4 transition-colors ${
                          isReady
                            ? 'bg-[#F7F9F8] border-[#1D7A4C]/25'
                            : 'bg-[#F8F8F6] border-dashed border-black/[0.15]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span
                            className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                              isReady
                                ? 'bg-[#1D7A4C] text-white'
                                : 'bg-white text-[#111113] border border-black/[0.06]'
                            }`}
                          >
                            {isReady ? (
                              <Check className="w-5 h-5" />
                            ) : (
                              <CategoryIcon category={req.category} className="w-5 h-5" />
                            )}
                          </span>
                          <span className="text-xs font-medium text-[#6E6E73] tabular-nums">
                            {isReady
                              ? `${req.ready} متاح`
                              : isBlocked
                                ? 'في فترة راحة'
                                : 'غير مضاف'}
                          </span>
                        </div>

                        <div>
                          <h3 className="font-display text-sm font-bold text-[#111113]">
                            {req.title}
                          </h3>
                          <p className="text-xs text-[#6E6E73] mt-0.5">{req.subtitle}</p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenCategory(req.category)}
                            className="flex-1 h-10 px-3 rounded-xl bg-white hover:bg-[#111113] hover:text-white border border-black/[0.08] text-[#111113] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>
                              {req.secondaryCategory
                                ? 'رفع قميص'
                                : `رفع ${CATEGORY_MAP[req.category].singular}`}
                            </span>
                          </button>
                          {req.secondaryCategory && (
                            <button
                              type="button"
                              onClick={() => onOpenCategory(req.secondaryCategory!)}
                              className="h-10 px-3 rounded-xl bg-white hover:bg-[#111113] hover:text-white border border-black/[0.08] text-[#111113] text-xs font-bold transition-colors whitespace-nowrap"
                            >
                              تيشرت
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-black/[0.06]">
                  <div className="flex items-center gap-2.5 text-xs text-[#6E6E73]">
                    <CategoryIcon category="jackets" className="w-4 h-4 text-[#111113]" />
                    <span>
                      الجواكت اختيارية ({totalJackets} مضاف) · تُفعّل تلقائياً في الطقس الخريفي
                      والشتوي
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenCategory('jackets')}
                    className="text-xs font-bold text-[#0066CC] hover:underline whitespace-nowrap"
                  >
                    إضافة جاكيت
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Secondary Control Rail */}
      <aside className="lg:col-span-4 space-y-5">
        <div className="bg-white rounded-[28px] border border-black/[0.06] p-5 space-y-5">
          <div>
            <h2 className="font-display text-base font-bold text-[#111113]">
              معايير مدير الأزياء
            </h2>
            <p className="text-xs text-[#6E6E73] mt-0.5">
              يُعاد حساب وتصنيف جميع الأطقم الصالحة فوراً بأعلى دقة
            </p>
          </div>

          {/* Vibe Selector */}
          <div className="grid grid-cols-2 gap-2">
            {VIBE_OPTIONS.map((option, idx) => {
              const active = vibe === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onChangeVibe(option.id)}
                  className={`p-3 rounded-2xl text-right transition-all min-h-[54px] border ${
                    idx === 0 ? 'col-span-2' : ''
                  } ${
                    active
                      ? 'bg-[#111113] text-white border-[#111113]'
                      : 'bg-[#F7F7F5] text-[#111113] border-transparent hover:bg-[#EFEFED]'
                  }`}
                >
                  <div className="font-display text-xs font-bold leading-snug">
                    {option.label}
                  </div>
                  <div
                    className={`text-[11px] mt-0.5 truncate ${
                      active ? 'text-white/75' : 'text-[#6E6E73]'
                    }`}
                  >
                    {option.shortDesc}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Toggles: Jacket & Layered Mode */}
          <div className="space-y-2.5 pt-2 border-t border-black/[0.06]">
            <button
              type="button"
              onClick={() => onToggleJacket(!includeJacket)}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-2xl bg-[#F7F7F5] hover:bg-[#EFEFED] transition-colors min-h-[56px] text-right"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-white border border-black/[0.06] flex items-center justify-center text-[#111113] shrink-0">
                  <CategoryIcon category="jackets" className="w-[18px] h-[18px]" />
                </span>
                <div className="min-w-0">
                  <div className="font-display text-xs font-bold text-[#111113]">
                    إضافة جاكيت للطقم
                  </div>
                  <div className="text-[11px] text-[#6E6E73] tabular-nums">
                    {readyJackets > 0
                      ? `${readyJackets} جاكيت متاح اليوم`
                      : totalJackets > 0
                        ? 'الجواكت في فترة راحة'
                        : 'لم تضف جواكت بعد'}
                  </div>
                </div>
              </div>
              <span
                className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                  includeJacket ? 'bg-[#111113] justify-start' : 'bg-black/15 justify-end'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => onToggleLayered(!layeredMode)}
              className="w-full flex items-center justify-between gap-3 p-3 rounded-2xl bg-[#F7F7F5] hover:bg-[#EFEFED] transition-colors min-h-[56px] text-right"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-white border border-black/[0.06] flex items-center justify-center text-[#111113] shrink-0">
                  <Layers className="w-[18px] h-[18px]" />
                </span>
                <div className="min-w-0">
                  <div className="font-display text-xs font-bold text-[#111113]">
                    تنسيق طبقتين
                  </div>
                  <div className="text-[11px] text-[#6E6E73] truncate">
                    {readyTshirts > 0 && readyShirts > 0
                      ? 'تيشرت داخلي + قميص مفتوح'
                      : 'يتطلب تيشرت وقميص متاحين'}
                  </div>
                </div>
              </div>
              <span
                className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                  layeredMode ? 'bg-[#111113] justify-start' : 'bg-black/15 justify-end'
                }`}
              >
                <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
              </span>
            </button>
          </div>

          {/* Primary Top-Ranked Action */}
          <button
            type="button"
            onClick={activeRankIndex > 0 ? onResetToTopRanked : onNextRankedOutfit}
            disabled={totalRankedCount === 0}
            className="w-full h-12 px-5 rounded-2xl bg-[#0066CC] hover:bg-[#0055B3] disabled:bg-black/10 disabled:text-black/35 text-white font-display text-sm font-bold flex items-center justify-center gap-2 transition-all active:scale-[0.985] whitespace-nowrap"
          >
            <Award className="w-4 h-4" />
            <span>
              {activeRankIndex > 0
                ? 'عرض أعلى ترشيح (#1)'
                : totalRankedCount > 1
                  ? 'الترشيح الاحترافي التالي'
                  : 'تم عرض أفضل طقم متاح (#1)'}
            </span>
          </button>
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
