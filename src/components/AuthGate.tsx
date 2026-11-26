import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { SignedSession, UserAccount } from '../types/wardrobe';
import {
  authenticateUser,
  getBruteForceStatus,
  initializeSuperAdmin,
  registerStandardUser,
} from '../lib/db';
import { HangerHubIcon } from './CategoryIcons';

interface AuthGateProps {
  isAdminInitialized: boolean;
  securityAlert: string | null;
  onAuthenticated: (user: UserAccount, session: SignedSession) => void;
  onAdminInitialized: () => void;
}

type AuthScreenMode = 'login' | 'register';

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function AuthGate({
  isAdminInitialized,
  securityAlert,
  onAuthenticated,
  onAdminInitialized,
}: AuthGateProps) {
  const [mode, setMode] = useState<AuthScreenMode>('login');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [masterPin, setMasterPin] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Brute-force live lockout countdown
  const [lockoutUntil, setLockoutUntil] = useState<number>(0);
  const [remainingMs, setRemainingMs] = useState<number>(0);

  const refreshBruteForce = async () => {
    try {
      const bf = await getBruteForceStatus();
      setLockoutUntil(bf.isLockedOut ? bf.lockoutUntil : 0);
      setRemainingMs(bf.remainingMs);
    } catch {
      // ignore read errors
    }
  };

  useEffect(() => {
    refreshBruteForce();
  }, [isAdminInitialized, mode]);

  useEffect(() => {
    if (!lockoutUntil) {
      setRemainingMs(0);
      return;
    }
    const tick = () => {
      const rem = lockoutUntil - Date.now();
      if (rem <= 0) {
        setLockoutUntil(0);
        setRemainingMs(0);
      } else {
        setRemainingMs(rem);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [lockoutUntil]);

  const isLockedOut = remainingMs > 0;

  const handleInitAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password !== confirmPassword) {
      setErrorMsg('كلمتا المرور غير متطابقتين.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { user, session } = await initializeSuperAdmin({
        fullName,
        username,
        password,
        masterPin,
      });
      onAdminInitialized();
      onAuthenticated(user, session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تهيئة حساب المدير العام.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (isLockedOut) return;

    setIsSubmitting(true);
    try {
      const { user, session } = await authenticateUser({ username, password });
      onAuthenticated(user, session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل تسجيل الدخول.');
      await refreshBruteForce();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRegisterUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (password !== confirmPassword) {
      setErrorMsg('كلمتا المرور غير متطابقتين.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { user, session } = await registerStandardUser({
        fullName,
        username,
        password,
      });
      onAuthenticated(user, session);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إنشاء الحساب.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = (nextMode: AuthScreenMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    setPassword('');
    setConfirmPassword('');
  };

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#111113] flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-[440px]"
      >
        {/* Minimal Brand Header */}
        <div className="text-center mb-7">
          <div className="w-14 h-14 rounded-2xl bg-[#111113] text-white flex items-center justify-center mx-auto mb-4 shadow-[0_12px_28px_rgba(17,17,19,0.16)]">
            <HangerHubIcon className="w-7 h-7" />
          </div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#111113]">
            خزانتي
          </h1>
          <p className="text-sm text-[#6E6E73] mt-1">
            {!isAdminInitialized
              ? 'التهيئة الأمنية الأولى للنظام'
              : mode === 'login'
                ? 'منسق الملابس الذكي · تسجيل الدخول الآمن'
                : 'إنشاء حساب شخصي معزول بالكامل'}
          </p>
        </div>

        {/* Security / Session Alert */}
        {securityAlert && (
          <div
            role="alert"
            className="mb-4 rounded-2xl bg-[#FDF2F2] border border-[#F5C6C4] p-4 flex items-start gap-3 text-right"
          >
            <AlertTriangle className="w-5 h-5 text-[#C9342B] shrink-0 mt-0.5" />
            <p className="text-xs font-medium text-[#8E1D17] leading-relaxed">{securityAlert}</p>
          </div>
        )}

        {/* Main Card */}
        <div className="bg-white rounded-[28px] border border-black/[0.07] p-6 sm:p-7 shadow-[0_18px_48px_rgba(17,17,19,0.05)]">
          {!isAdminInitialized ? (
            /* ONE-TIME MASTER ADMIN SETUP SCREEN */
            <form onSubmit={handleInitAdmin} className="space-y-4">
              <div className="pb-4 border-b border-black/[0.06]">
                <div className="flex items-center gap-2 text-[#111113] mb-1">
                  <ShieldCheck className="w-5 h-5 text-[#0066CC]" />
                  <h2 className="font-display text-base font-bold">
                    إعداد حساب المدير العام (المالك الرئيسي)
                  </h2>
                </div>
                <p className="text-xs text-[#6E6E73] leading-relaxed">
                  يُنشأ حساب المدير العام مرة واحدة فقط، وبعد إتمامه يُغلق التسجيل الإداري نهائياً
                  بشكل مشفر.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    الاسم الكامل
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="مثال: حسام نصر"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    اسم المستخدم للمدير
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm text-left outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    كلمة مرور قوية (8 أحرف على الأقل)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#6E6E73] hover:text-[#111113]"
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    تأكيد كلمة المرور
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    رمز الأمان الرئيسي (Master PIN — 4 إلى 8 أرقام)
                  </label>
                  <div className="relative">
                    <input
                      type="password"
                      inputMode="numeric"
                      pattern="\d{4,8}"
                      required
                      value={masterPin}
                      onChange={(e) => setMasterPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      placeholder="••••••"
                      dir="ltr"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm text-left tracking-widest outline-none transition-colors tabular-nums"
                    />
                    <KeyRound className="w-4 h-4 text-[#6E6E73] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                  <p className="text-[11px] text-[#6E6E73] mt-1">
                    يُطلب هذا الرمز لاحقاً للعمليات الحساسة مثل حذف الحسابات أو إعادة تعيين كلمات
                    المرور.
                  </p>
                </div>
              </div>

              {errorMsg && (
                <p role="alert" className="text-xs font-medium text-[#C9342B] leading-relaxed">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-[#232327] disabled:opacity-50 text-white font-display text-sm font-bold flex items-center justify-center gap-2 transition-colors mt-2"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>
                  {isSubmitting ? 'جاري التشفير وتهيئة النظام...' : 'إنشاء حساب المدير العام وإغلاق التسجيل الإداري'}
                </span>
              </button>
            </form>
          ) : mode === 'login' ? (
            /* STANDARD & ADMIN LOGIN SCREEN */
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-black/[0.06]">
                <h2 className="font-display text-base font-bold text-[#111113]">
                  تسجيل الدخول
                </h2>
                <button
                  type="button"
                  onClick={() => resetForm('register')}
                  className="text-xs font-bold text-[#0066CC] hover:underline flex items-center gap-1"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>إنشاء حساب مستخدم جديد</span>
                </button>
              </div>

              {/* Brute-Force Live Countdown Banner */}
              {isLockedOut && (
                <div
                  role="alert"
                  className="rounded-2xl bg-[#FFF6EB] border border-[#F2D3A4] p-4 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#9A5B00] flex items-center gap-1.5">
                      <Lock className="w-4 h-4" />
                      <span>قفل الحماية نشط (محاولات متكررة)</span>
                    </span>
                    <span className="font-display text-sm font-extrabold text-[#9A5B00] tabular-nums">
                      {formatCountdown(remainingMs)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#7D4B00]">
                    تم تجاوز 5 محاولات خاطئة متتالية. يمكنك المحاولة مجدداً بعد انتهاء العداد.
                  </p>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    اسم المستخدم
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    disabled={isLockedOut}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="username"
                    autoComplete="username"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white disabled:opacity-50 text-sm text-left outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    كلمة المرور
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      disabled={isLockedOut}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      autoComplete="current-password"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white disabled:opacity-50 text-sm outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#6E6E73] hover:text-[#111113]"
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FDF2F2] border border-[#F5C6C4] px-3.5 py-2.5 text-xs font-medium text-[#8E1D17] leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || isLockedOut}
                className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-[#232327] disabled:bg-black/15 disabled:text-black/40 text-white font-display text-sm font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <Lock className="w-4 h-4" />
                <span>{isSubmitting ? 'جاري التحقق المشفر...' : 'دخول آمن'}</span>
              </button>
            </form>
          ) : (
            /* STANDARD USER REGISTRATION ONLY (ADMIN SEALED) */
            <form onSubmit={handleRegisterUser} className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-black/[0.06]">
                <div>
                  <h2 className="font-display text-base font-bold text-[#111113]">
                    إنشاء حساب مستخدم جديد
                  </h2>
                  <p className="text-[11px] text-[#6E6E73]">
                    خزانة شخصية معزولة تماماً بصلاحية مستخدم قياسي
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => resetForm('login')}
                  className="text-xs font-bold text-[#0066CC] hover:underline whitespace-nowrap"
                >
                  لدي حساب
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    الاسم الكامل
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="الاسم الثنائي"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    اسم المستخدم
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="john.doe"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm text-left outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    كلمة المرور (6 أحرف على الأقل)
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#6E6E73] hover:text-[#111113]"
                      aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    تأكيد كلمة المرور
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none transition-colors"
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FDF2F2] border border-[#F5C6C4] px-3.5 py-2.5 text-xs font-medium text-[#8E1D17] leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-[#232327] disabled:opacity-50 text-white font-display text-sm font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <UserPlus className="w-4 h-4" />
                <span>{isSubmitting ? 'جاري إنشاء الحساب...' : 'إنشاء الحساب والدخول'}</span>
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-[11px] text-[#8E8E93] mt-5">
          جميع كلمات المرور مشفرة بـ PBKDF2-SHA256 ومحمية بتوقيع HMAC لمنع التلاعب
        </p>
      </motion.div>
    </div>
  );
}
