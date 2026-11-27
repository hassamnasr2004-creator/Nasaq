import React, { useState } from 'react';
import { Clock, ImagePlus, Trash2, Unlock } from 'lucide-react';
import {
  CATEGORIES,
  CATEGORY_MAP,
  CategoryId,
  ClothingItem,
  CooldownLockRecord,
  PATTERN_LABELS,
  WornOutfitRecord,
} from '../types/wardrobe';
import { getItemCooldownState } from '../lib/outfitEngine';
import { CategoryIcon } from './CategoryIcons';

interface WardrobeGridViewProps {
  items: ClothingItem[];
  history: WornOutfitRecord[];
  cooldownLocks: CooldownLockRecord[];
  activeDateStr: string;
  onOpenBulkUpload: () => void;
  onDeleteItem: (id: string) => Promise<void>;
  onManualUnlock: (id: string) => Promise<void>;
  onChangeItemCategory: (id: string, category: CategoryId) => Promise<void>;
}

export function WardrobeGridView({
  items,
  history,
  cooldownLocks,
  activeDateStr,
  onOpenBulkUpload,
  onDeleteItem,
  onManualUnlock,
  onChangeItemCategory,
}: WardrobeGridViewProps) {
  const [filterCat, setFilterCat] = useState<CategoryId | 'all'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const visibleItems =
    filterCat === 'all' ? items : items.filter((i) => i.category === filterCat);

  return (
    <div className="space-y-6">
      {/* Top Unified Bulk Upload Bar & Clean Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-black/[0.04] rounded-xl overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setFilterCat('all')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
              filterCat === 'all'
                ? 'bg-white text-[#111113] shadow-xs font-bold'
                : 'text-[#6E6E73] hover:text-[#111113]'
            }`}
          >
            الكل ({items.length})
          </button>
          {CATEGORIES.map((cat) => {
            const count = items.filter((i) => i.category === cat.id).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCat(cat.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  filterCat === cat.id
                    ? 'bg-white text-[#111113] shadow-xs font-bold'
                    : 'text-[#6E6E73] hover:text-[#111113]'
                }`}
              >
                <CategoryIcon category={cat.id} className="w-3.5 h-3.5" />
                <span>
                  {cat.label} ({count})
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenBulkUpload}
          className="h-11 px-5 rounded-xl bg-[#111113] text-white font-display text-xs font-bold flex items-center gap-2 hover:bg-[#242429] transition-colors whitespace-nowrap"
        >
          <ImagePlus className="w-4 h-4" />
          <span>ارفع لبسك كله مرة واحدة</span>
        </button>
      </div>

      {/* Items Grid */}
      {visibleItems.length === 0 ? (
        <div className="bg-white rounded-[28px] border border-black/[0.06] py-16 px-6 text-center">
          <p className="font-display text-base font-bold text-[#111113] mb-1">
            لا توجد قطع محفوظة هنا بعد
          </p>
          <p className="text-sm text-[#6E6E73] mb-5">
            اضغط لرفع كل صور ملابسك مرة واحدة بدون أي خانات أو إعدادات.
          </p>
          <button
            type="button"
            onClick={onOpenBulkUpload}
            className="h-11 px-6 rounded-xl bg-[#111113] text-white font-display text-sm font-bold inline-flex items-center gap-2 hover:bg-[#242429] transition-colors"
          >
            <ImagePlus className="w-4 h-4" />
            <span>رفع كل ملابسك الآن</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {visibleItems.map((item) => {
            const cooldown = getItemCooldownState(item, activeDateStr, history, cooldownLocks);
            const isConfirming = confirmDeleteId === item.id;

            return (
              <article
                key={item.id}
                className="group bg-white rounded-2xl border border-black/[0.06] overflow-hidden flex flex-col"
              >
                <div className="relative aspect-[4/5] bg-[#F2F2F0] overflow-hidden">
                  <img
                    src={item.imageDataUrl}
                    alt={item.name}
                    referrerPolicy="no-referrer"
                    className={`w-full h-full object-cover transition-transform duration-300 ${
                      cooldown.isResting ? 'opacity-65 grayscale-[25%]' : 'group-hover:scale-[1.03]'
                    }`}
                  />

                  <div className="absolute top-2.5 left-2.5">
                    {isConfirming ? (
                      <div className="flex items-center gap-1 bg-[#111113]/90 backdrop-blur-md text-white rounded-xl px-2 py-1 text-[11px]">
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteItem(item.id);
                            setConfirmDeleteId(null);
                          }}
                          className="font-bold text-[#FF7B73] hover:text-white px-1"
                        >
                          حذف
                        </button>
                        <span className="opacity-30">|</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="opacity-80 hover:opacity-100 px-1"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="w-8 h-8 rounded-full bg-white/88 text-[#6E6E73] hover:text-[#C9342B] flex items-center justify-center shadow-xs transition-colors"
                        aria-label={`حذف ${item.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {cooldown.isResting && (
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/65 to-transparent p-3 pt-8 text-white">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium mb-2">
                        <Clock className="w-3.5 h-3.5 shrink-0 text-[#FFD166]" />
                        <span>اتلبس امبارح · في فترة راحة</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onManualUnlock(item.id)}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-white text-[#111113] text-[11px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#F2F2F0] transition-colors"
                      >
                        <Unlock className="w-3 h-3" />
                        <span>إتاحة للبس من تاني</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-[#111113] truncate">
                      {item.name}
                    </h3>
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                      style={{ backgroundColor: item.color.hex }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[#6E6E73]">
                    <span className="truncate">
                      {item.color.name} · {PATTERN_LABELS[item.pattern]}
                    </span>
                    <select
                      aria-label={`تغيير قسم ${CATEGORY_MAP[item.category].singular}`}
                      value={item.category}
                      onChange={(e) =>
                        onChangeItemCategory(item.id, e.target.value as CategoryId)
                      }
                      className="bg-[#F4F4F2] rounded-md px-1.5 py-0.5 text-[11px] text-[#111113] outline-none cursor-pointer"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.singular}
                        </option>
                      ))}
                    </select>
                  </div>
                  {cooldown.isWornToday && (
                    <p className="text-[11px] font-medium text-[#0066CC]">معتمد لطقم اليوم</p>
                  )}
                  {cooldown.isManuallyUnlocked && !cooldown.isWornToday && (
                    <p className="text-[11px] font-medium text-[#1D7A4C]">متاح يدوياً اليوم</p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
