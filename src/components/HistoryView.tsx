import React from 'react';
import { Calendar, Clock, Trash2 } from 'lucide-react';
import {
  CATEGORIES,
  CATEGORY_MAP,
  CategoryId,
  ClothingItem,
  VIBE_OPTIONS,
  WornOutfitRecord,
} from '../types/wardrobe';
import { formatArabicDate, getPreviousDateStr } from '../lib/outfitEngine';
import { CategoryIcon } from './CategoryIcons';

interface HistoryViewProps {
  items: ClothingItem[];
  history: WornOutfitRecord[];
  activeDateStr: string;
  onDeleteHistory: (id: string) => Promise<void>;
  onOpenCategory: (category: CategoryId) => void;
}

export function HistoryView({
  items,
  history,
  activeDateStr,
  onDeleteHistory,
  onOpenCategory,
}: HistoryViewProps) {
  const yesterdayStr = getPreviousDateStr(activeDateStr);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
      {/* Main Timeline: سجل الأطقم */}
      <section className="lg:col-span-8 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-xl font-extrabold text-[#111113]">
              سجل الأطقم
            </h1>
            <p className="text-sm text-[#6E6E73] mt-0.5 tabular-nums">
              {history.length === 0
                ? 'لا توجد أطقم معتمدة مسجلة بعد'
                : `${history.length} ${history.length === 1 ? 'طقم مسجل' : 'أطقم مسجلة'}`}
            </p>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="bg-white rounded-[28px] border border-black/[0.06] py-16 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#F4F4F2] flex items-center justify-center text-[#8E8E93] mx-auto mb-3">
              <Calendar className="w-6 h-6" />
            </div>
            <h2 className="font-display text-base font-bold text-[#111113] mb-1">
              السجل فارغ حالياً
            </h2>
            <p className="text-sm text-[#6E6E73] max-w-sm mx-auto">
              عندما تضغط على «اعتماد ولبس الطقم النهاردة» سيُحفظ الطقم هنا تلقائياً وتُفعّل فترة
              الراحة لليوم التالي.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {history.map((record) => {
              const isToday = record.dateStr === activeDateStr;
              const isYesterday = record.dateStr === yesterdayStr;
              const vibeLabel =
                VIBE_OPTIONS.find((v) => v.id === record.vibe)?.label || 'تلقائي';

              const outfitItems = record.itemIds
                .map((id) => items.find((i) => i.id === id))
                .filter((i): i is ClothingItem => Boolean(i));

              return (
                <article
                  key={record.id}
                  className="bg-white rounded-[24px] border border-black/[0.06] p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6E6E73]">
                        <span className="font-bold text-[#111113]">
                          {formatArabicDate(record.dateStr)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{vibeLabel}</span>
                        {typeof record.score === 'number' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-[#1D7A4C] tabular-nums">
                              دقة التناسق {record.score}%
                            </span>
                          </>
                        )}
                        {isToday && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-[#0066CC]">طقم اليوم</span>
                          </>
                        )}
                        {isYesterday && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 font-bold text-[#9A6700]">
                              <Clock className="w-3.5 h-3.5" />
                              <span>قطعه في فترة راحة اليوم</span>
                            </span>
                          </>
                        )}
                      </div>
                      {record.directorAnalysis && (
                        <p className="text-xs text-[#55555A] leading-relaxed">
                          {record.directorAnalysis}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteHistory(record.id)}
                      className="w-9 h-9 rounded-full flex items-center justify-center text-[#8E8E93] hover:text-[#C9342B] hover:bg-black/[0.04] transition-colors shrink-0"
                      aria-label="حذف السجل"
                      title="حذف من السجل"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {outfitItems.length > 0 ? (
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
                      {outfitItems.map((piece) => (
                        <div key={piece.id} className="space-y-1.5">
                          <div className="aspect-[4/5] rounded-xl overflow-hidden bg-[#F2F2F0] border border-black/[0.05]">
                            <img
                              src={piece.imageDataUrl}
                              alt={piece.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="text-[11px] font-medium text-[#111113] truncate">
                            {piece.name}
                          </div>
                          <div className="text-[10px] text-[#6E6E73] truncate">
                            {CATEGORY_MAP[piece.category].singular} · {piece.color.name}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#8E8E93]">
                      تم حذف بعض قطع هذا الطقم من الخزانة.
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Sidebar: Wardrobe Stats */}
      <aside className="lg:col-span-4 bg-white rounded-[28px] border border-black/[0.06] p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-bold text-[#111113]">
            إحصائيات الخزانة
          </h2>
          <p className="text-xs text-[#6E6E73] mt-0.5 tabular-nums">
            إجمالي القطع المحفوظة: {items.length}
          </p>
        </div>

        <div className="divide-y divide-black/[0.06]">
          {CATEGORIES.map((cat) => {
            const count = items.filter((i) => i.category === cat.id).length;
            const wearCount = history.reduce((sum, h) => {
              const catIds = new Set(
                items.filter((i) => i.category === cat.id).map((i) => i.id)
              );
              return sum + h.itemIds.filter((id) => catIds.has(id)).length;
            }, 0);

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onOpenCategory(cat.id)}
                className="w-full py-3 flex items-center justify-between gap-3 text-right hover:opacity-80 transition-opacity"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-xl bg-[#F6F6F4] flex items-center justify-center text-[#111113] shrink-0">
                    <CategoryIcon category={cat.id} className="w-[18px] h-[18px]" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-display text-sm font-bold text-[#111113]">
                      {cat.label}
                    </div>
                    <div className="text-[11px] text-[#6E6E73] tabular-nums">
                      {wearCount > 0 ? `استُخدم ${wearCount} مرة` : 'لم يُسجل بعد'}
                    </div>
                  </div>
                </div>
                <span className="font-display text-base font-bold text-[#111113] tabular-nums">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
