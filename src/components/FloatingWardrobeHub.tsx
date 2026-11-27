import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ImagePlus, Plus, X } from 'lucide-react';
import { CategoryId, ClothingItem } from '../types/wardrobe';
import { CategoryIcon, HangerHubIcon } from './CategoryIcons';

interface FloatingWardrobeHubProps {
  items: ClothingItem[];
  restingIds: Set<string>;
  onSelectCategory: (category: CategoryId) => void;
  onOpenBulkUpload: () => void;
}

const HUB_SLOTS: { id: CategoryId; label: string }[] = [
  { id: 'shoes', label: 'كوتشي / جزمة' },
  { id: 'shirts', label: 'قميص' },
  { id: 'tshirts', label: 'تيشرت' },
  { id: 'pants', label: 'بناطيل' },
  { id: 'jackets', label: 'جواكت' },
];

export function FloatingWardrobeHub({
  items,
  restingIds,
  onSelectCategory,
  onOpenBulkUpload,
}: FloatingWardrobeHubProps) {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const countsByCategory = HUB_SLOTS.reduce<Record<CategoryId, { total: number; resting: number }>>(
    (acc, slot) => {
      const catItems = items.filter((i) => i.category === slot.id);
      acc[slot.id] = {
        total: catItems.length,
        resting: catItems.filter((i) => restingIds.has(i.id)).length,
      };
      return acc;
    },
    {
      shoes: { total: 0, resting: 0 },
      shirts: { total: 0, resting: 0 },
      tshirts: { total: 0, resting: 0 },
      pants: { total: 0, resting: 0 },
      jackets: { total: 0, resting: 0 },
    }
  );

  const handleOpenCategory = (cat: CategoryId) => {
    setIsOpen(false);
    onSelectCategory(cat);
  };

  return (
    <>
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setIsOpen(false)}
            className="fixed inset-0 z-40 bg-black/15 backdrop-blur-[2px]"
            aria-hidden="true"
          />
        )}
      </AnimatePresence>

      <div className="fixed bottom-6 left-6 z-50 flex flex-col items-start">
        <AnimatePresence>
          {isOpen && (
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 12 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              style={{ transformOrigin: 'bottom left' }}
              className="mb-3 w-[304px] sm:w-[328px] rounded-[28px] bg-white/95 backdrop-blur-2xl border border-black/[0.08] shadow-[0_24px_64px_rgba(17,17,19,0.16)] p-4 space-y-3"
              role="dialog"
              aria-label="خزانة الملابس"
            >
              <div className="flex items-center justify-between px-1 pb-2.5 border-b border-black/[0.06]">
                <div>
                  <h3 className="font-display text-sm font-bold text-[#111113]">
                    خزانة الملابس
                  </h3>
                  <p className="text-xs text-[#6E6E73] tabular-nums">
                    {items.length} قطعة محفوظة
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#6E6E73] hover:text-[#111113] hover:bg-black/[0.05] transition-colors"
                  aria-label="إغلاق القائمة"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Primary 1-Click Upload Everything Button */}
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onOpenBulkUpload();
                }}
                className="w-full h-11 px-4 rounded-2xl bg-[#111113] hover:bg-[#232327] text-white font-display text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <ImagePlus className="w-4 h-4" />
                <span>ارفع لبسك كله مرة واحدة</span>
              </button>

              {/* 5 Category Quick Access Slots */}
              <div className="grid grid-cols-2 gap-2">
                {HUB_SLOTS.map((slot, index) => {
                  const stats = countsByCategory[slot.id];
                  const isFullSpan = index === HUB_SLOTS.length - 1;

                  return (
                    <motion.button
                      key={slot.id}
                      type="button"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: index * 0.025, duration: 0.16 }}
                      onClick={() => handleOpenCategory(slot.id)}
                      className={`group flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-[#F6F6F4] hover:bg-[#ECECE8] active:scale-[0.98] transition-all text-right min-h-[52px] ${
                        isFullSpan ? 'col-span-2' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-xl bg-white border border-black/[0.06] flex items-center justify-center text-[#111113] shrink-0 group-hover:scale-105 transition-transform">
                          <CategoryIcon category={slot.id} className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="font-display text-xs font-bold text-[#111113] leading-tight truncate">
                            {slot.label}
                          </div>
                          <div className="text-[11px] text-[#6E6E73] tabular-nums truncate">
                            {stats.total === 0
                              ? 'فارغ'
                              : stats.resting > 0
                                ? `${stats.total} · ${stats.resting} راحة`
                                : `${stats.total} ${stats.total === 1 ? 'قطعة' : 'قطع'}`}
                          </div>
                        </div>
                      </div>
                      <Plus className="w-3.5 h-3.5 text-[#8E8E93] group-hover:text-[#111113] shrink-0 transition-colors" />
                    </motion.button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Floating Circular Grouped Hub Trigger */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.94 }}
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-label="فتح خزانة الملابس المجمعة"
          className={`relative h-14 rounded-full flex items-center gap-2.5 px-4 shadow-[0_12px_32px_rgba(17,17,19,0.22)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066CC] focus-visible:ring-offset-2 ${
            isOpen
              ? 'bg-white text-[#111113] border border-black/[0.1]'
              : 'bg-[#111113] text-white hover:bg-[#232327]'
          }`}
        >
          <motion.span
            animate={{ rotate: isOpen ? 90 : 0 }}
            transition={{ duration: 0.18 }}
            className="flex items-center justify-center"
          >
            {isOpen ? <X className="w-5 h-5" /> : <HangerHubIcon className="w-5 h-5" />}
          </motion.span>
          <span className="font-display text-sm font-bold whitespace-nowrap">
            {isOpen ? 'إغلاق' : 'خزانتي'}
          </span>
          {!isOpen && (
            <span className="text-xs opacity-70 tabular-nums font-medium border-r border-white/20 pr-2.5">
              {items.length}
            </span>
          )}
        </motion.button>
      </div>
    </>
  );
}
