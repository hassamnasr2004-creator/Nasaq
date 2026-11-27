import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ImagePlus, Loader2, Trash2, Upload, X } from 'lucide-react';
import {
  CATEGORIES,
  CATEGORY_MAP,
  CategoryId,
  ClothingItem,
  PATTERN_LABELS,
} from '../types/wardrobe';
import { AnalyzedUploadResult, processClothingImage } from '../lib/imageProcessor';
import { generateRandomHex } from '../lib/crypto';
import { CategoryIcon } from './CategoryIcons';

interface BulkUploadModalProps {
  isOpen: boolean;
  defaultCategory?: CategoryId | null;
  ownerUserId: string;
  onClose: () => void;
  onSaveItems: (newItems: ClothingItem[]) => Promise<void>;
}

interface StagedGarment extends AnalyzedUploadResult {
  tempId: string;
  category: CategoryId;
}

export function BulkUploadModal({
  isOpen,
  defaultCategory = null,
  ownerUserId,
  onClose,
  onSaveItems,
}: BulkUploadModalProps) {
  const [staged, setStaged] = useState<StagedGarment[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setStaged([]);
      setErrorMsg(null);
      setIsDragging(false);
    }
  }, [isOpen]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const imageFiles = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (imageFiles.length === 0) {
      setErrorMsg('يرجى اختيار صور صالحة (JPG, PNG, WebP).');
      return;
    }

    setIsAnalyzing(true);
    setErrorMsg(null);

    try {
      const processed: StagedGarment[] = [];
      for (let i = 0; i < imageFiles.length; i++) {
        const res = await processClothingImage(imageFiles[i]);
        processed.push({
          ...res,
          tempId: `bulk_${Date.now()}_${i}_${generateRandomHex(3)}`,
          category: defaultCategory ?? res.suggestedCategory,
        });
      }
      setStaged((prev) => [...prev, ...processed]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحليل بعض الصور.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const setItemCategory = (tempId: string, category: CategoryId) => {
    setStaged((prev) =>
      prev.map((item) => (item.tempId === tempId ? { ...item, category } : item))
    );
  };

  const setAllCategory = (category: CategoryId) => {
    setStaged((prev) => prev.map((item) => ({ ...item, category })));
  };

  const handleSaveAll = async () => {
    if (staged.length === 0) return;
    setIsSaving(true);
    setErrorMsg(null);

    try {
      const now = Date.now();
      const ready: ClothingItem[] = staged.map((s, idx) => ({
        id: `item_${now}_${idx}_${generateRandomHex(4)}`,
        userId: ownerUserId,
        category: s.category,
        name: `${CATEGORY_MAP[s.category].singular} ${s.color.name}`,
        imageDataUrl: s.imageDataUrl,
        pattern: s.pattern,
        textureVariance: s.textureVariance,
        color: s.color,
        createdAt: now + idx,
      }));
      await onSaveItems(ready);
      setStaged([]);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الملابس.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/40 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            role="dialog"
            aria-modal="true"
            aria-label="رفع ملابسك كلها مرة واحدة"
            className="relative z-10 w-full max-w-3xl max-h-[90vh] bg-[#FAFAFA] rounded-t-[28px] sm:rounded-[28px] border border-black/[0.08] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 bg-white border-b border-black/[0.06] flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#111113]">
                  ارفع لبسك كله مرة واحدة
                </h2>
                <p className="text-xs text-[#6E6E73]">
                  اختار كل صور هدومك دفعة واحدة — بيتم تحليل اللون تلقائياً بدون أي خانات أو إعدادات
                </p>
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

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Single Unified Multi-Photo Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFiles(e.dataTransfer.files);
                }}
                onClick={() => !isAnalyzing && fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`cursor-pointer rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-[#0066CC] bg-[#0066CC]/[0.04]'
                    : 'border-black/[0.15] bg-white hover:bg-[#F4F4F2]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => handleFiles(e.target.files)}
                  className="hidden"
                />

                {isAnalyzing ? (
                  <div className="flex flex-col items-center gap-2.5 py-2">
                    <Loader2 className="w-7 h-7 text-[#111113] animate-spin" />
                    <p className="font-display text-sm font-bold text-[#111113]">
                      جاري تحليل ألوان جميع القطع تلقائياً...
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2.5">
                    <div className="w-12 h-12 rounded-2xl bg-[#F6F6F4] border border-black/[0.06] flex items-center justify-center text-[#111113]">
                      {isDragging ? (
                        <Upload className="w-6 h-6 text-[#0066CC]" />
                      ) : (
                        <ImagePlus className="w-6 h-6" />
                      )}
                    </div>
                    <div className="font-display text-base font-bold text-[#111113]">
                      {staged.length > 0
                        ? 'إضافة صور تانية معاهم'
                        : 'اضغط هنا واختار كل صور لبسك مرة واحدة'}
                    </div>
                    <p className="text-xs text-[#6E6E73]">
                      تيشرتات، قمصان، جواكت، بناطيل، وكوتشيات — كله في ضغطة واحدة
                    </p>
                  </div>
                )}
              </div>

              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-[#C9342B]">
                  {errorMsg}
                </p>
              )}

              {/* Quick 1-Tap Category Confirmation Grid (No forms, no season/formality!) */}
              {staged.length > 0 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-bold text-[#111113]">
                        حدد نوع كل قطعة بضغطة واحدة ({staged.length})
                      </h3>
                      <p className="text-[11px] text-[#6E6E73]">
                        تأكد فقط هل القطعة تيشرت، قميص، جاكيت، بنطلون، أم كوتشي
                      </p>
                    </div>

                    {staged.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1 text-[11px]">
                        <span className="text-[#6E6E73] ml-1">تعيين الكل:</span>
                        {CATEGORIES.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setAllCategory(cat.id)}
                            className="px-2 py-1 rounded-lg bg-white border border-black/[0.08] hover:bg-[#111113] hover:text-white text-[#111113] font-medium transition-colors"
                          >
                            {cat.singular}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {staged.map((item) => (
                      <div
                        key={item.tempId}
                        className="bg-white rounded-2xl border border-black/[0.07] p-3 flex gap-3 items-center"
                      >
                        <img
                          src={item.imageDataUrl}
                          alt={item.color.name}
                          referrerPolicy="no-referrer"
                          className="w-18 h-22 rounded-xl object-cover bg-[#F2F2F0] border border-black/[0.05] shrink-0"
                        />

                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-[#111113] truncate">
                              <span
                                className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                                style={{ backgroundColor: item.color.hex }}
                              />
                              <span className="truncate">{item.color.name}</span>
                              <span className="text-[#8E8E93] font-normal">
                                · {PATTERN_LABELS[item.pattern]}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() =>
                                setStaged((prev) => prev.filter((x) => x.tempId !== item.tempId))
                              }
                              className="w-7 h-7 rounded-lg flex items-center justify-center text-[#8E8E93] hover:text-[#C9342B] shrink-0"
                              aria-label="إزالة الصورة"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* Simple 1-tap category picker */}
                          <div className="flex flex-wrap gap-1">
                            {CATEGORIES.map((cat) => {
                              const active = item.category === cat.id;
                              return (
                                <button
                                  key={cat.id}
                                  type="button"
                                  onClick={() => setItemCategory(item.tempId, cat.id)}
                                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors whitespace-nowrap ${
                                    active
                                      ? 'bg-[#111113] text-white'
                                      : 'bg-[#F4F4F2] text-[#55555A] hover:bg-[#E8E8E4]'
                                  }`}
                                >
                                  <CategoryIcon category={cat.id} className="w-3 h-3" />
                                  <span>{cat.singular}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Action */}
            {staged.length > 0 && (
              <div className="px-5 py-4 bg-white border-t border-black/[0.06] flex items-center justify-between gap-3 shrink-0">
                <span className="text-xs text-[#6E6E73] tabular-nums">
                  جاهز للحفظ: <strong className="text-[#111113]">{staged.length}</strong> قطعة
                </span>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleSaveAll}
                  className="h-11 px-6 rounded-xl bg-[#111113] hover:bg-[#232327] disabled:opacity-50 text-white font-display text-sm font-bold flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {isSaving ? 'جاري الحفظ...' : `حفظ الكل وتنسيق الطقم (${staged.length})`}
                  </span>
                </button>
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
