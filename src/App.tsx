import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  LogOut,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  CategoryId,
  ClothingItem,
  CooldownLockRecord,
  OutfitSlotKey,
  RankedOutfit,
  SignedSession,
  UserAccount,
  VibeMode,
  WornOutfitRecord,
} from './types/wardrobe';
import {
  BLOCKED_ACCOUNT_ERROR_AR,
  TAMPER_DETECTED_ERROR_AR,
  deleteUserHistoryEntry,
  deleteUserWardrobeItem,
  getUserCooldownLocks,
  getUserOutfitHistory,
  getUserWardrobeItems,
  isSuperAdminInitialized,
  saveUserWardrobeItemsBatch,
  saveUserWornOutfitForDate,
  setUserCooldownUnlock,
  updateUserWardrobeItem,
  verifyActiveSessionAndUser,
} from './lib/db';
import {
  RankOutfitsResult,
  evaluateOutfitDeterministically,
  formatArabicDate,
  getDateStrFromOffset,
  getDeterministicSlotSwap,
  getItemCooldownState,
  getOutfitSignature,
  rankAllValidOutfits,
} from './lib/outfitEngine';
import { AuthGate } from './components/AuthGate';
import { AdminControlPanel } from './components/AdminControlPanel';
import { OutfitStudio } from './components/OutfitStudio';
import { WardrobeGridView } from './components/WardrobeGridView';
import { HistoryView } from './components/HistoryView';
import { WardrobeDrawer } from './components/WardrobeDrawer';
import { FloatingWardrobeHub } from './components/FloatingWardrobeHub';

type ActiveTab = 'studio' | 'wardrobe' | 'history' | 'admin';

export default function App() {
  // Auth & Security State (Session kept strictly in React memory, never in localStorage)
  const [bootChecked, setBootChecked] = useState(false);
  const [adminInitialized, setAdminInitialized] = useState(false);
  const [session, setSession] = useState<SignedSession | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [securityAlert, setSecurityAlert] = useState<string | null>(null);

  // Super Admin User Inspection State
  const [inspectedUser, setInspectedUser] = useState<UserAccount | null>(null);

  // Active Tenant Data (strictly isolated per userId)
  const [items, setItems] = useState<ClothingItem[]>([]);
  const [history, setHistory] = useState<WornOutfitRecord[]>([]);
  const [cooldownLocks, setCooldownLocks] = useState<CooldownLockRecord[]>([]);
  const [dataLoaded, setDataLoaded] = useState(false);

  // Navigation & Drawer
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');
  const [drawerCategory, setDrawerCategory] = useState<CategoryId | null>(null);

  // Day Simulation (0 = Today, +1 = Tomorrow, +2 = Day After)
  const [dayOffset, setDayOffset] = useState(0);
  const activeDateStr = useMemo(() => getDateStrFromOffset(dayOffset), [dayOffset]);

  // Deterministic Fashion Director Studio Controls
  const [vibe, setVibe] = useState<VibeMode>('auto');
  const [includeJacket, setIncludeJacket] = useState(false);
  const [layeredMode, setLayeredMode] = useState(false);
  const [lockedSlots, setLockedSlots] = useState<Partial<Record<OutfitSlotKey, string>>>({});
  const [activeRankIndex, setActiveRankIndex] = useState(0);
  const [customSwappedOutfit, setCustomSwappedOutfit] = useState<RankedOutfit | null>(null);

  // Subtle Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 3400);
  }, []);

  const activeTenantUser =
    currentUser?.role === 'SUPER_ADMIN' && inspectedUser ? inspectedUser : currentUser;

  const isInspectingOther = Boolean(
    currentUser?.role === 'SUPER_ADMIN' && inspectedUser && inspectedUser.id !== currentUser.id
  );

  // Force lock & purge sensitive in-memory state on logout or tamper/ban detection
  const lockAndPurgeSession = useCallback((alertMessage: string | null = null) => {
    setSession(null);
    setCurrentUser(null);
    setInspectedUser(null);
    setItems([]);
    setHistory([]);
    setCooldownLocks([]);
    setDataLoaded(false);
    setDrawerCategory(null);
    setLockedSlots({});
    setCustomSwappedOutfit(null);
    setActiveRankIndex(0);
    setActiveTab('studio');
    setSecurityAlert(alertMessage);
  }, []);

  // Boot check: determine whether Master Admin has been initialized
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const initialized = await isSuperAdminInitialized();
        if (mounted) setAdminInitialized(initialized);
      } finally {
        if (mounted) setBootChecked(true);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Real-Time Cryptographic Session & AccountStatus Guard
  const enforceSessionIntegrity = useCallback(async (): Promise<boolean> => {
    if (!session) return false;
    try {
      const check = await verifyActiveSessionAndUser(session);
      if (!check.valid || !check.user) {
        if (check.reason === 'ACCOUNT_BLOCKED') {
          lockAndPurgeSession(BLOCKED_ACCOUNT_ERROR_AR);
        } else if (check.reason === 'TAMPERED') {
          lockAndPurgeSession(TAMPER_DETECTED_ERROR_AR);
        } else {
          lockAndPurgeSession('انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.');
        }
        return false;
      }
      setCurrentUser(check.user);
      return true;
    } catch {
      lockAndPurgeSession(TAMPER_DETECTED_ERROR_AR);
      return false;
    }
  }, [session, lockAndPurgeSession]);

  // Re-verify session integrity on tab focus and periodically every 4s
  useEffect(() => {
    if (!session) return;
    const onFocus = () => {
      enforceSessionIntegrity();
    };
    window.addEventListener('focus', onFocus);
    const intervalId = window.setInterval(() => {
      enforceSessionIntegrity();
    }, 4000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [session, enforceSessionIntegrity]);

  // Load strictly partitioned tenant data whenever session or activeTenantUser changes
  const loadTenantData = useCallback(async () => {
    if (!session || !activeTenantUser) return;
    const ok = await enforceSessionIntegrity();
    if (!ok) return;

    setDataLoaded(false);
    try {
      const [loadedItems, loadedHistory, loadedLocks] = await Promise.all([
        getUserWardrobeItems(session, activeTenantUser.id),
        getUserOutfitHistory(session, activeTenantUser.id),
        getUserCooldownLocks(session, activeTenantUser.id),
      ]);
      setItems(loadedItems);
      setHistory(loadedHistory);
      setCooldownLocks(loadedLocks);
      setLockedSlots({});
      setCustomSwappedOutfit(null);
      setActiveRankIndex(0);
    } catch (err) {
      lockAndPurgeSession(err instanceof Error ? err.message : TAMPER_DETECTED_ERROR_AR);
    } finally {
      setDataLoaded(true);
    }
  }, [session, activeTenantUser?.id, enforceSessionIntegrity, lockAndPurgeSession]);

  useEffect(() => {
    if (session && activeTenantUser) {
      loadTenantData();
    }
  }, [session?.sessionId, activeTenantUser?.id]);

  // Compute strict resting item IDs for the active calendar date
  const restingIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (getItemCooldownState(item, activeDateStr, history, cooldownLocks).isResting) {
        set.add(item.id);
      }
    }
    return set;
  }, [items, history, cooldownLocks, activeDateStr]);

  // Clean any locked slots that became resting or deleted
  const effectiveLockedSlots = useMemo(() => {
    const clean: Partial<Record<OutfitSlotKey, string>> = {};
    for (const [k, id] of Object.entries(lockedSlots) as [OutfitSlotKey, string | undefined][]) {
      if (id && items.some((i) => i.id === id) && !restingIds.has(id)) {
        clean[k] = id;
      }
    }
    return clean;
  }, [lockedSlots, items, restingIds]);

  // 100% Deterministic Multi-Factor Outfit Ranking (ZERO randomness)
  const rankingResult: RankOutfitsResult = useMemo(() => {
    if (!dataLoaded) {
      return { rankedOutfits: [], missingCategories: [], cooldownBlockedCategories: [] };
    }
    return rankAllValidOutfits({
      items,
      history,
      cooldownLocks,
      activeDateStr,
      vibe,
      includeJacket,
      layeredMode,
      lockedSlots: effectiveLockedSlots,
    });
  }, [
    dataLoaded,
    items,
    history,
    cooldownLocks,
    activeDateStr,
    vibe,
    includeJacket,
    layeredMode,
    effectiveLockedSlots,
  ]);

  // Reset rank index if total ranked combinations shrank
  useEffect(() => {
    setActiveRankIndex(0);
    setCustomSwappedOutfit(null);
  }, [activeDateStr, vibe, includeJacket, layeredMode, items.length, restingIds.size]);

  // Determine the displayed outfit:
  // 1. Custom single-slot deterministic swap (if valid & none resting)
  // 2. Otherwise the deterministically ranked outfit at activeRankIndex (#1 by default!)
  // 3. Fallback: if activeDateStr already has a confirmed worn outfit and user hasn't navigated ranks
  const displayedOutfit: RankedOutfit | null = useMemo(() => {
    if (customSwappedOutfit) {
      const pieceIds = [
        customSwappedOutfit.slots.top.id,
        customSwappedOutfit.slots.pants.id,
        customSwappedOutfit.slots.shoes.id,
        customSwappedOutfit.slots.outerShirt?.id,
        customSwappedOutfit.slots.jacket?.id,
      ].filter((id): id is string => Boolean(id));
      const valid =
        pieceIds.every((id) => items.some((i) => i.id === id)) &&
        pieceIds.every((id) => !restingIds.has(id));
      if (valid) return customSwappedOutfit;
    }

    if (rankingResult.rankedOutfits.length > 0) {
      // If activeRankIndex is 0 and today already has a confirmed worn outfit with all items intact,
      // check if it's in rankedOutfits or reconstruct it with live deterministic score
      if (activeRankIndex === 0) {
        const todayRecord = history.find((h) => h.dateStr === activeDateStr);
        if (todayRecord && Object.keys(effectiveLockedSlots).length === 0) {
          const top = items.find((i) => i.id === todayRecord.slotIds.topId);
          const pants = items.find((i) => i.id === todayRecord.slotIds.pantsId);
          const shoes = items.find((i) => i.id === todayRecord.slotIds.shoesId);
          const outerShirt = todayRecord.slotIds.outerShirtId
            ? items.find((i) => i.id === todayRecord.slotIds.outerShirtId)
            : undefined;
          const jacket = todayRecord.slotIds.jacketId
            ? items.find((i) => i.id === todayRecord.slotIds.jacketId)
            : undefined;
          if (top && pants && shoes) {
            const slots = {
              top,
              pants,
              shoes,
              ...(outerShirt ? { outerShirt } : {}),
              ...(jacket ? { jacket } : {}),
            };
            const sig = getOutfitSignature(slots);
            const matched = rankingResult.rankedOutfits.find((r) => r.signature === sig);
            if (matched) return matched;
            const evalRes = evaluateOutfitDeterministically(slots, todayRecord.vibe);
            return {
              rank: 1,
              totalCandidates: rankingResult.rankedOutfits.length,
              slots,
              signature: sig,
              score: evalRes.score,
              breakdown: evalRes.breakdown,
              directorAnalysis: evalRes.directorAnalysis,
              vibe: todayRecord.vibe,
            };
          }
        }
      }

      const safeIdx = activeRankIndex % rankingResult.rankedOutfits.length;
      return rankingResult.rankedOutfits[safeIdx];
    }

    return null;
  }, [
    customSwappedOutfit,
    rankingResult,
    activeRankIndex,
    history,
    activeDateStr,
    items,
    restingIds,
    effectiveLockedSlots,
  ]);

  /* ============================================================================
     AUTHENTICATED TENANT MUTATION HANDLERS
     ============================================================================ */

  const handleAddItems = async (newItems: ClothingItem[]) => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    await saveUserWardrobeItemsBatch(session, activeTenantUser.id, newItems);
    const updated = await getUserWardrobeItems(session, activeTenantUser.id);
    setItems(updated);
    showToast(
      newItems.length === 1
        ? `تم تحليل وحفظ «${newItems[0].name}» (${newItems[0].color.name})`
        : `تم تحليل وحفظ ${newItems.length} قطع جديدة`
    );
  };

  const handleDeleteItem = async (id: string) => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    await deleteUserWardrobeItem(session, activeTenantUser.id, id);
    setItems((prev) => prev.filter((item) => item.id !== id));
    setLockedSlots((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next) as OutfitSlotKey[]) {
        if (next[k] === id) delete next[k];
      }
      return next;
    });
    setCustomSwappedOutfit(null);
    showToast('تم حذف القطعة من الخزانة');
  };

  const handleUpdateItemMeta = async (
    id: string,
    patch: Partial<Pick<ClothingItem, 'formality' | 'season' | 'pattern'>>
  ) => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    const target = items.find((i) => i.id === id);
    if (!target) return;
    const updatedItem: ClothingItem = { ...target, ...patch };
    await updateUserWardrobeItem(session, activeTenantUser.id, updatedItem);
    setItems((prev) => prev.map((i) => (i.id === id ? updatedItem : i)));
  };

  const handleManualUnlock = async (id: string) => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    await setUserCooldownUnlock(session, activeTenantUser.id, [id], activeDateStr);
    const refreshedLocks = await getUserCooldownLocks(session, activeTenantUser.id);
    setCooldownLocks(refreshedLocks);
    const target = items.find((i) => i.id === id);
    showToast(`أصبحت «${target?.name || 'القطعة'}» متاحة للبس من تاني اليوم`);
  };

  const handleUnlockAllRestingForDate = async () => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    const ids = Array.from(restingIds);
    if (ids.length === 0) return;
    await setUserCooldownUnlock(session, activeTenantUser.id, ids, activeDateStr);
    const refreshedLocks = await getUserCooldownLocks(session, activeTenantUser.id);
    setCooldownLocks(refreshedLocks);
    showToast('تمت إتاحة جميع القطع للبس اليوم');
  };

  const handleWearOutfit = async (outfit: RankedOutfit) => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    const itemIds = [
      outfit.slots.jacket?.id,
      outfit.slots.outerShirt?.id,
      outfit.slots.top.id,
      outfit.slots.pants.id,
      outfit.slots.shoes.id,
    ].filter((id): id is string => Boolean(id));

    await saveUserWornOutfitForDate(session, activeTenantUser.id, {
      id: `worn_${activeTenantUser.id}_${activeDateStr}_${Date.now()}`,
      dateStr: activeDateStr,
      wornAt: Date.now(),
      vibe: outfit.vibe,
      itemIds,
      slotIds: {
        topId: outfit.slots.top.id,
        outerShirtId: outfit.slots.outerShirt?.id,
        jacketId: outfit.slots.jacket?.id,
        pantsId: outfit.slots.pants.id,
        shoesId: outfit.slots.shoes.id,
      },
      score: outfit.score,
      directorAnalysis: outfit.directorAnalysis,
    });

    const refreshedHistory = await getUserOutfitHistory(session, activeTenantUser.id);
    setHistory(refreshedHistory);
    showToast(`تم اعتماد الطقم (دقة ${outfit.score}%) — ستُحجب قطعه تلقائياً غداً`);
  };

  const handleDeleteHistory = async (id: string) => {
    if (!session || !activeTenantUser) return;
    if (!(await enforceSessionIntegrity())) return;

    await deleteUserHistoryEntry(session, activeTenantUser.id, id);
    setHistory((prev) => prev.filter((h) => h.id !== id));
    showToast('تم حذف السجل');
  };

  const handleChangeVibe = (nextVibe: VibeMode) => {
    setVibe(nextVibe);
    if (nextVibe === 'winter') {
      setIncludeJacket(items.some((i) => i.category === 'jackets'));
    } else if (nextVibe === 'summer') {
      setIncludeJacket(false);
      setLayeredMode(false);
    }
    setActiveRankIndex(0);
    setCustomSwappedOutfit(null);
  };

  const handleToggleJacket = (next: boolean) => {
    setIncludeJacket(next);
    if (!next && lockedSlots.jacket) {
      setLockedSlots((prev) => {
        const copy = { ...prev };
        delete copy.jacket;
        return copy;
      });
    }
    setActiveRankIndex(0);
    setCustomSwappedOutfit(null);
  };

  const handleToggleLayered = (next: boolean) => {
    setLayeredMode(next);
    if (!next && lockedSlots.outerShirt) {
      setLockedSlots((prev) => {
        const copy = { ...prev };
        delete copy.outerShirt;
        return copy;
      });
    }
    setActiveRankIndex(0);
    setCustomSwappedOutfit(null);
  };

  const handleToggleLockSlot = (slot: OutfitSlotKey, itemId: string) => {
    setLockedSlots((prev) => {
      const next = { ...prev };
      if (next[slot] === itemId) delete next[slot];
      else next[slot] = itemId;
      return next;
    });
    setActiveRankIndex(0);
    setCustomSwappedOutfit(null);
  };

  const handleNextRankedOutfit = () => {
    if (rankingResult.rankedOutfits.length <= 1) {
      showToast('هذا هو الترشيح الوحيد المتاح حالياً بناءً على القطع غير المقفولة');
      return;
    }
    setCustomSwappedOutfit(null);
    setActiveRankIndex((prev) => (prev + 1) % rankingResult.rankedOutfits.length);
  };

  const handleResetToTopRanked = () => {
    setCustomSwappedOutfit(null);
    setActiveRankIndex(0);
  };

  const handleSwapSlot = (slot: OutfitSlotKey) => {
    if (!displayedOutfit) return;
    const swapped = getDeterministicSlotSwap(
      displayedOutfit,
      slot,
      items,
      history,
      cooldownLocks,
      activeDateStr,
      layeredMode
    );
    if (!swapped) {
      showToast('لا توجد قطعة بديلة متاحة في هذا القسم اليوم');
      return;
    }
    if (lockedSlots[slot]) {
      setLockedSlots((prev) => {
        const next = { ...prev };
        delete next[slot];
        return next;
      });
    }
    setCustomSwappedOutfit(swapped);
  };

  const handleStepDay = (delta: number) => {
    setDayOffset((prev) => prev + delta);
    setLockedSlots({});
    setCustomSwappedOutfit(null);
    setActiveRankIndex(0);
  };

  const handleSwitchTab = async (tab: ActiveTab) => {
    if (!(await enforceSessionIntegrity())) return;
    if (tab === 'admin' && currentUser?.role !== 'SUPER_ADMIN') {
      showToast('صلاحية مرفوضة: لوحة التحكم مخصصة للمدير العام فقط.');
      return;
    }
    setActiveTab(tab);
  };

  const handleInspectUser = async (targetUser: UserAccount) => {
    if (!(await enforceSessionIntegrity())) return;
    if (currentUser?.role !== 'SUPER_ADMIN') return;
    setInspectedUser(targetUser);
    setActiveTab('studio');
    showToast(`تتصفح الآن شاشة وخزانة «${targetUser.fullName}»`);
  };

  // Boot Loading Screen
  if (!bootChecked) {
    return (
      <div className="min-h-screen bg-[#F6F6F4] flex items-center justify-center">
        <p className="text-sm text-[#6E6E73]">جاري تهيئة بيئة الأمان...</p>
      </div>
    );
  }

  // MANDATORY AUTH GATE — No wardrobe or feature accessible without cryptographic auth
  if (!session || !currentUser || !activeTenantUser) {
    return (
      <AuthGate
        isAdminInitialized={adminInitialized}
        securityAlert={securityAlert}
        onAdminInitialized={() => setAdminInitialized(true)}
        onAuthenticated={(user, signedSession) => {
          setSecurityAlert(null);
          setCurrentUser(user);
          setSession(signedSession);
          setInspectedUser(null);
          setActiveTab('studio');
        }}
      />
    );
  }

  const relativeDayLabel =
    dayOffset === 0
      ? 'اليوم'
      : dayOffset === 1
        ? 'غداً (+١ يوم)'
        : dayOffset === 2
          ? 'بعد غد (+٢ يوم)'
          : dayOffset > 2
            ? `بعد ${dayOffset} أيام`
            : dayOffset === -1
              ? 'أمس (-١ يوم)'
              : `قبل ${Math.abs(dayOffset)} أيام`;

  const navItems: { id: ActiveTab; label: string }[] = [
    { id: 'studio', label: 'منسق الطقم' },
    { id: 'wardrobe', label: 'خزانة الملابس' },
    { id: 'history', label: 'سجل الأطقم' },
    ...(currentUser.role === 'SUPER_ADMIN'
      ? [{ id: 'admin' as ActiveTab, label: 'لوحة المدير العام' }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#111113] flex flex-col">
      {/* Super Admin Inspection Mode Banner */}
      {isInspectingOther && inspectedUser && (
        <div className="bg-[#111113] text-white px-4 sm:px-6 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm">
              <Eye className="w-4 h-4 text-[#66B2FF] shrink-0" />
              <span>
                وضع معاينة المدير العام: تتصفح الآن خزانة{' '}
                <strong className="font-display">{inspectedUser.fullName}</strong> (
                <span dir="ltr">@{inspectedUser.username}</span>)
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setInspectedUser(null);
                setActiveTab('admin');
                showToast('تمت العودة لحساب المدير العام');
              }}
              className="h-8 px-3.5 rounded-lg bg-white text-[#111113] font-display text-xs font-bold flex items-center gap-1.5 hover:bg-[#EAEAE6] transition-colors whitespace-nowrap"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>العودة لخزانتي (المدير العام)</span>
            </button>
          </div>
        </div>
      )}

      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 bg-[#F6F6F4]/88 backdrop-blur-xl border-b border-black/[0.06]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single-Element Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleSwitchTab('studio')}
            className="font-display text-xl font-extrabold tracking-tight text-[#111113] whitespace-nowrap shrink-0"
          >
            خزانتي
          </button>

          {/* Zone 2: Concise Navigation Links */}
          <nav
            className="flex items-center gap-4 sm:gap-6 text-xs sm:text-sm font-medium overflow-x-auto"
            aria-label="التنقل الرئيسي"
          >
            {navItems.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSwitchTab(tab.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-[#111113] font-bold'
                      : 'text-[#6E6E73] hover:text-[#111113]'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <motion.span
                      layoutId="nav-underline"
                      className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#111113] rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Security Action — Secure Logout */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => lockAndPurgeSession(null)}
              className="h-10 px-3.5 rounded-xl bg-[#111113] hover:bg-[#232327] text-white font-display text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">تسجيل الخروج الآمن</span>
              <span className="sm:hidden">خروج</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5 pb-28 space-y-6">
        {/* Account Context & Day Simulator Utility Strip */}
        {activeTab !== 'admin' && (
          <section
            aria-label="محاكاة اليوم وحالة الحساب"
            className="bg-white rounded-2xl border border-black/[0.06] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-[#F6F6F4] flex items-center justify-center text-[#111113] shrink-0">
                <Calendar className="w-[18px] h-[18px]" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                  <span className="font-display font-bold text-[#111113]">
                    {formatArabicDate(activeDateStr)}
                  </span>
                  <span aria-hidden="true" className="text-[#8E8E93]">
                    ·
                  </span>
                  <span
                    className={`text-xs font-bold ${
                      dayOffset === 0 ? 'text-[#6E6E73]' : 'text-[#0066CC]'
                    }`}
                  >
                    {relativeDayLabel}
                  </span>
                  <span aria-hidden="true" className="text-[#8E8E93]">
                    ·
                  </span>
                  <span className="text-xs text-[#6E6E73] inline-flex items-center gap-1">
                    {activeTenantUser.role === 'SUPER_ADMIN' && (
                      <ShieldCheck className="w-3.5 h-3.5 text-[#0066CC]" />
                    )}
                    <span>{activeTenantUser.fullName}</span>
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs text-[#6E6E73] mt-0.5 tabular-nums">
                  {restingIds.size > 0 ? (
                    <span className="inline-flex items-center gap-1 text-[#9A6700] font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {restingIds.size}{' '}
                        {restingIds.size === 1 ? 'قطعة في فترة راحة' : 'قطع في فترة راحة'} (اتلبست
                        امبارح)
                      </span>
                    </span>
                  ) : (
                    <span>جميع القطع المحفوظة متاحة للتقييم اليوم</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {dayOffset !== 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setDayOffset(0);
                    setLockedSlots({});
                    setCustomSwappedOutfit(null);
                    setActiveRankIndex(0);
                  }}
                  className="h-9 px-3 rounded-xl bg-[#F6F6F4] hover:bg-[#EAEAE6] text-[#111113] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>العودة لليوم</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleStepDay(-1)}
                className="w-9 h-9 rounded-xl bg-[#F6F6F4] hover:bg-[#EAEAE6] text-[#111113] flex items-center justify-center transition-colors"
                aria-label="اليوم السابق"
                title="اليوم السابق"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleStepDay(1)}
                className="h-9 px-3.5 rounded-xl bg-[#111113] hover:bg-[#232327] text-white font-display text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span>تجربة اليوم التالي</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* Active View Stage */}
        {activeTab === 'admin' && currentUser.role === 'SUPER_ADMIN' ? (
          <AdminControlPanel
            session={session}
            currentAdmin={currentUser}
            onInspectUser={handleInspectUser}
            onNotify={showToast}
            onSecurityFailure={(msg) => lockAndPurgeSession(msg)}
          />
        ) : !dataLoaded ? (
          <div className="bg-white rounded-[28px] border border-black/[0.06] h-[420px] flex items-center justify-center">
            <p className="text-sm text-[#6E6E73]">جاري تحميل خزانتك المعزولة...</p>
          </div>
        ) : activeTab === 'studio' ? (
          <OutfitStudio
            items={items}
            history={history}
            activeDateStr={activeDateStr}
            vibe={vibe}
            onChangeVibe={handleChangeVibe}
            includeJacket={includeJacket}
            onToggleJacket={handleToggleJacket}
            layeredMode={layeredMode}
            onToggleLayered={handleToggleLayered}
            currentOutfit={displayedOutfit}
            rankingResult={rankingResult}
            activeRankIndex={activeRankIndex}
            lockedSlots={effectiveLockedSlots}
            onToggleLockSlot={handleToggleLockSlot}
            onNextRankedOutfit={handleNextRankedOutfit}
            onResetToTopRanked={handleResetToTopRanked}
            onSwapSlot={handleSwapSlot}
            onWearOutfit={handleWearOutfit}
            onOpenCategory={(cat) => setDrawerCategory(cat)}
            onUnlockAllRestingForDate={handleUnlockAllRestingForDate}
            restingIds={restingIds}
          />
        ) : activeTab === 'wardrobe' ? (
          <WardrobeGridView
            items={items}
            history={history}
            cooldownLocks={cooldownLocks}
            activeDateStr={activeDateStr}
            onOpenCategory={(cat) => setDrawerCategory(cat)}
            onDeleteItem={handleDeleteItem}
            onManualUnlock={handleManualUnlock}
          />
        ) : (
          <HistoryView
            items={items}
            history={history}
            activeDateStr={activeDateStr}
            onDeleteHistory={handleDeleteHistory}
            onOpenCategory={(cat) => setDrawerCategory(cat)}
          />
        )}
      </main>

      {/* Floating Grouped Wardrobe Hub (5 Categories) */}
      {activeTab !== 'admin' && (
        <FloatingWardrobeHub
          items={items}
          restingIds={restingIds}
          onSelectCategory={(cat) => setDrawerCategory(cat)}
        />
      )}

      {/* Category Upload & Garment Analysis Slide-Over Drawer */}
      <WardrobeDrawer
        openCategory={drawerCategory}
        onClose={() => setDrawerCategory(null)}
        onSwitchCategory={(cat) => setDrawerCategory(cat)}
        ownerUserId={activeTenantUser.id}
        items={items}
        history={history}
        cooldownLocks={cooldownLocks}
        activeDateStr={activeDateStr}
        onAddItems={handleAddItems}
        onDeleteItem={handleDeleteItem}
        onManualUnlock={handleManualUnlock}
        onUpdateItemMeta={handleUpdateItemMeta}
      />

      {/* Subtle Native-Style Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-6 right-6 z-50 max-w-sm bg-[#111113]/92 backdrop-blur-xl text-white text-xs font-medium px-4 py-3 rounded-2xl shadow-lg"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
