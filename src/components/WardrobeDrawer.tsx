import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Clock,
  ImagePlus,
  Loader2,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  CATEGORIES,
  CATEGORY_MAP,
  CategoryId,
  ClothingItem,
  CooldownLockRecord,
  PATTERN_LABELS,
  WornOutfitRecord,
} from '../types/wardrobe';
import { processClothingImage } from '../lib/imageProcessor';
import { getItemCooldownState } from '../lib/outfitEngine';
import { generateRandomHex } from '../lib/crypto';
import { CategoryIcon } from './CategoryIcons';

interface WardrobeDrawerProps {
  openCategory: CategoryId | null;
  onClose: () => void;
  onSwitchCategory: (category: CategoryId) => void;
  ownerUserId: string;
  items: ClothingItem[];
  history: WornOutfitRecord[];
  cooldownLocks: CooldownLockRecord[];
  activeDateStr: string;
  onAddItems: (newItems: ClothingItem[]) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onManualUnlock: (id: string) => Promise<void>;
  onChangeItemCategory: (id: string, category: CategoryId) => Promise<void>;
}

export function WardrobeDrawer({
  openCategory,
  onClose,
  onSwitchCategory,
  ownerUserId,
  items,
  history,
  cooldownLocks,
  activeDateStr,
  onAddItems,
  onDeleteItem,
  onManualUnlock,
  onChangeItemCategory,
}: WardrobeDrawerProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!openCategory) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openCategory, onClose]);

  useEffect(() => {
    setUploadError(null);
    setConfirmDeleteId(null);
  }, [openCategory]);

  const categoryItems = openCategory
    ? items.filter((item) => item.category === openCategory)
    : [];

  /** Instant direct upload — zero forms, zero season/formality fields! */
  const handleDirectUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !openCategory) return;

    const imageFiles = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      setUploadError('يرجى اختيار ملفات صور صالحة (JPG, PNG, WebP).');
      return;
    }

    setIsUploading(true);
    setUploadError(null);

    try {
      const now = Date.now();
      const meta = CATEGORY_MAP[openCategory];
      const readyItems: ClothingItem[] = [];

      for (let idx = 0; idx < imageFiles.length; idx++) {
        const analyzed = await processClothingImage(imageFiles[idx]);
        readyItems.push({
          id: `item_${now}_${idx}_${generateRandomHex(4)}`,
          userId: ownerUserId,
          category: openCategory,
          name: `${meta.singular} ${analyzed.color.name}`,
          imageDataUrl: analyzed.imageDataUrl,
          pattern: analyzed.pattern,
          textureVariance: analyzed.textureVariance,
          color: analyzed.color,
          createdAt: now + idx,
        });
      }

      await onAddItems(readyItems);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'تعذر تحليل الصورة، يرجى المحاولة مرة أخرى.'
      );
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <AnimatePresence>
      {openCategory && (
        <div className="fixed inset-0 z-50 flex justify-end md:justify-start">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/35 backdrop-blur-xs"
          />

          <motion.aside
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 34 }}
            className="relative z-10 w-full max-w-[540px] h-full bg-[#FAFAFA] shadow-2xl flex flex-col overflow-hidden"
            role="dialog"
            aria-modal="true"
            aria-label={`قسم ${CATEGORY_MAP[openCategory].label}`}
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-4 bg-white border-b border-black/[0.06] shrink-0">
              <div className="flex items-center justify-between gap-4 mb-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 rounded-2xl bg-[#F4F4F2] flex items-center justify-center text-[#111113] shrink-0">
                    <CategoryIcon category={openCategory} className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-[#111113] leading-tight">
                      {CATEGORY_MAP[openCategory].label}
                    </h2>
                    <p className="text-xs text-[#6E6E73] truncate">
                      {CATEGORY_MAP[openCategory].description}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="w-10 h-10 rounded-full flex items-center justify-center text-[#6E6E73] hover:text-[#111113] hover:bg-black/[0.05] transition-colors shrink-0"
                  aria-label="إغلاق"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {CATEGORIES.map((cat) => {
                  const count = items.filter((i) => i.category === cat.id).length;
                  const active = cat.id === openCategory;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => onSwitchCategory(cat.id)}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[38px] ${
                        active
                          ? 'bg-[#111113] text-white'
                          : 'bg-[#F4F4F2] text-[#55555A] hover:bg-[#EAEAE6] hover:text-[#111113]'
                      }`}
                    >
                      <span>{cat.label}</span>
                      <span className={`tabular-nums ${active ? 'opacity-75' : 'opacity-60'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Direct Zero-Form Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleDirectUpload(e.dataTransfer.files);
                }}
                onClick={() => !isUploading && fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`cursor-pointer rounded-2xl border-2 border-dashed p-5 text-center transition-colors ${
                  isDragging
                    ? 'border-[#0066CC] bg-[#0066CC]/[0.04]'
                    : 'border-black/[0.15] bg-white hover:bg-[#F3F3F0]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => handleDirectUpload(e.target.files)}
                  className="hidden"
                />
                {isUploading ? (
                  <div className="flex flex-col items-center gap-2 py-2">
                    <Loader2 className="w-6 h-6 text-[#111113] animate-spin" />
                    <p className="text-sm font-medium text-[#111113]">
                      جاري تحليل الألوان والحفظ الفوري...
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 py-1">
                    <div className="w-11 h-11 rounded-2xl bg-[#F6F6F4] border border-black/[0.06] flex items-center justify-center text-[#111113]">
                      {isDragging ? (
                        <Upload className="w-5 h-5 text-[#0066CC]" />
                      ) : (
                        <ImagePlus className="w-5 h-5" />
                      )}
                    </div>
                    <div className="font-display text-sm font-bold text-[#111113]">
                      ارفع صور {CATEGORY_MAP[openCategory].label} مباشرة
                    </div>
                    <p className="text-xs text-[#6E6E73]">
                      حفظ فوري وتحليل تلقائي للون بدون أي خانات إضافية
                    </p>
                  </div>
                )}
              </div>

              {uploadError && (
                <p className="text-xs text-[#C9342B] font-medium">{uploadError}</p>
              )}

              {/* Saved Items Grid */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-[#111113]">
                    القطع المحفوظة
                  </h3>
                  <span className="text-xs text-[#6E6E73] tabular-nums">
                    {categoryItems.length} {categoryItems.length === 1 ? 'قطعة' : 'قطع'}
                  </span>
                </div>

                {categoryItems.length === 0 ? (
                  <div className="py-12 px-4 text-center rounded-2xl bg-white border border-black/[0.06]">
                    <div className="w-12 h-12 rounded-2xl bg-[#F4F4F2] flex items-center justify-center text-[#8E8E93] mx-auto mb-3">
                      <CategoryIcon category={openCategory} className="w-6 h-6" />
                    </div>
                    <p className="font-display text-sm font-bold text-[#111113] mb-1">
                      لا توجد قطع في قسم {CATEGORY_MAP[openCategory].label} بعد
                    </p>
                    <p className="text-xs text-[#6E6E73]">
                      اضغط بالأعلى لرفع صورك وسيتم تنسيقها تلقائياً حسب الألوان.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {categoryItems.map((item) => {
                      const cooldown = getItemCooldownState(
                        item,
                        activeDateStr,
                        history,
                        cooldownLocks
                      );
                      const isConfirming = confirmDeleteId === item.id;

                      return (
                        <article
                          key={item.id}
                          className="group bg-white rounded-2xl border border-black/[0.07] overflow-hidden flex flex-col"
                        >
                          <div className="relative aspect-[4/5] bg-[#F2F2F0] overflow-hidden">
                            <img
                              src={item.imageDataUrl}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              className={`w-full h-full object-cover transition-transform duration-300 ${
                                cooldown.isResting
                                  ? 'opacity-65 grayscale-[25%]'
                                  : 'group-hover:scale-[1.03]'
                              }`}
                            />

                            <div className="absolute top-2 left-2">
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
                                  className="w-8 h-8 rounded-full bg-white/85 backdrop-blur-md text-[#6E6E73] hover:text-[#C9342B] flex items-center justify-center shadow-xs transition-colors"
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
                                  className="w-full py-1.5 px-2.5 rounded-lg bg-white text-[#111113] text-[11px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#F2F2F0] active:scale-[0.98] transition-all"
                                >
                                  <Unlock className="w-3 h-3" />
                                  <span>إتاحة للبس من تاني</span>
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="p-3 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className="font-display text-xs font-bold text-[#111113] truncate">
                                {item.name}
                              </h4>
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                                style={{ backgroundColor: item.color.hex }}
                                title={item.color.name}
                              />
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E6E73]">
                              <span className="truncate">
                                {item.color.name} · {PATTERN_LABELS[item.pattern]}
                              </span>
                              <select
                                aria-label="تغيير نوع القطعة"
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
                              <p className="text-[11px] font-medium text-[#0066CC]">
                                معتمد لطقم اليوم
                              </p>
                            )}
                            {cooldown.isManuallyUnlocked && !cooldown.isWornToday && (
                              <p className="text-[11px] font-medium text-[#1D7A4C]">
                                متاح يدوياً اليوم
                              </p>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
