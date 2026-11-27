import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Eye, EyeOff, Lock, LogIn, User, UserPlus } from 'lucide-react';
import { SignedSession, UserAccount } from '../types/wardrobe';
import {
  AuthError,
  AuthErrorCode,
  CLOUD_MIGRATION_NOTICE_AR,
  authenticateUser,
  getBruteForceStatus,
  registerStandardUser,
} from '../lib/db';
import { HangerHubIcon } from './CategoryIcons';

interface AuthGateProps {
  securityAlert: string | null;
  onAuthenticated: (user: UserAccount, session: SignedSession, migratedCount?: number) => void;
}

type AuthScreenMode = 'login' | 'register';

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatReadableError(err: unknown, fallback: string): string {
  let rawMsg = '';
  let rawCode = '';

  if (err instanceof Error) {
    rawMsg = err.message || '';
  } else if (typeof err === 'string') {
    rawMsg = err;
  } else if (typeof err === 'object' && err !== null) {
    if ('message' in err) rawMsg = String((err as { message?: unknown }).message || '');
    if ('code' in err) rawCode = String((err as { code?: unknown }).code || '');
  }

  // Unwrap structured JSON thrown by handleFirestoreError
  if (rawMsg.startsWith('{') && rawMsg.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(rawMsg) as { error?: string; code?: string };
      rawMsg = parsed.error || '';
      rawCode = parsed.code || rawCode;
    } catch {
      // keep rawMsg
    }
  }

  const combined = `${rawCode} ${rawMsg}`.toLowerCase();

  if (
    combined.includes('permission-denied') ||
    combined.includes('missing or insufficient permissions')
  ) {
    return 'تعذر إتمام الطلب بسبب تحديث صلاحيات السحابة. يرجى تحديث الصفحة والمحاولة مرة أخرى.';
  }
  if (
    combined.includes('offline') ||
    combined.includes('could not reach') ||
    combined.includes('unavailable') ||
    combined.includes('failed to get document') ||
    combined.includes('network') ||
    combined.includes('failed to fetch') ||
    combined.includes('deadline-exceeded')
  ) {
    return 'تعذر الاتصال بالسحابة حالياً. تأكد من اتصال الإنترنت وحاول مرة أخرى.';
  }
  if (combined.includes('quota') || combined.includes('resource-exhausted')) {
    return 'تم الوصول للحد اليومي المجاني لقاعدة البيانات السحابية، سيتم التجديد تلقائياً غداً.';
  }
  if (combined.includes('invalid-argument') || combined.includes('failed-precondition')) {
    return 'بيانات الطلب غير مكتملة أو غير صالحة. يرجى التحقق من الاسم وكلمة المرور والمحاولة مجدداً.';
  }

  // Show clean Arabic messages verbatim; otherwise append a brief diagnostic code so errors are never hidden
  if (rawMsg && /[\u0600-\u06FF]/.test(rawMsg)) {
    return rawMsg;
  }
  if (rawCode) {
    return `${fallback} (${rawCode})`;
  }
  return fallback;
}

export function AuthGate({ securityAlert, onAuthenticated }: AuthGateProps) {
  const [mode, setMode] = useState<AuthScreenMode>('login');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<AuthErrorCode | null>(null);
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
  }, [mode]);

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

  const switchMode = (nextMode: AuthScreenMode, keepInputs = false) => {
    setMode(nextMode);
    setErrorMsg(null);
    setErrorCode(null);
    if (!keepInputs) {
      setPassword('');
    }
  };

  const performRegister = async () => {
    setErrorMsg(null);
    setErrorCode(null);
    setIsSubmitting(true);
    try {
      const { user, session, migratedCount } = await registerStandardUser({
        fullName: name,
        password,
      });
      onAuthenticated(user, session, migratedCount);
    } catch (err) {
      if (err instanceof AuthError) {
        setErrorCode(err.code);
        setErrorMsg(err.message);
      } else {
        setErrorMsg(formatReadableError(err, 'تعذر إنشاء الحساب، يرجى المحاولة مرة أخرى.'));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const performLogin = async () => {
    setErrorMsg(null);
    setErrorCode(null);
    if (isLockedOut) return;

    setIsSubmitting(true);
    try {
      const { user, session, migratedCount } = await authenticateUser({
        username: name,
        password,
      });
      onAuthenticated(user, session, migratedCount);
    } catch (err) {
      if (err instanceof AuthError) {
        setErrorCode(err.code);
        setErrorMsg(err.message);
      } else {
        setErrorMsg(formatReadableError(err, 'فشل تسجيل الدخول، يرجى المحاولة مرة أخرى.'));
      }
      await refreshBruteForce();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'login') {
      await performLogin();
    } else {
      await performRegister();
    }
  };

  const handleQuickCreateFromLogin = async () => {
    setMode('register');
    await performRegister();
  };

  const handleQuickLoginFromRegister = async () => {
    setMode('login');
    await performLogin();
  };

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#111113] flex items-center justify-center p-4 sm:p-6">
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-[420px]"
      >
        {/* Minimal Brand Header */}
        <div className="text-center mb-7">
          <div className="w-14 h-14 rounded-2xl bg-[#111113] text-white flex items-center justify-center mx-auto mb-4 shadow-[0_12px_28px_rgba(17,17,19,0.16)]">
            <HangerHubIcon className="w-7 h-7" />
          </div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#111113]">
            خزانتي
          </h1>
          <p className="text-sm text-[#6E6E73] mt-1">منسق الملابس الذكي</p>
        </div>

        {/* Security / Migration Alert */}
        {securityAlert && (
          <div
            role="alert"
            className={`mb-4 rounded-2xl p-4 flex items-start gap-3 text-right border ${
              securityAlert === CLOUD_MIGRATION_NOTICE_AR
                ? 'bg-[#F5F8FF] border-[#D4E3FF]'
                : 'bg-[#FDF2F2] border-[#F5C6C4]'
            }`}
          >
            <AlertTriangle
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                securityAlert === CLOUD_MIGRATION_NOTICE_AR ? 'text-[#0066CC]' : 'text-[#C9342B]'
              }`}
            />
            <p
              className={`text-xs font-medium leading-relaxed ${
                securityAlert === CLOUD_MIGRATION_NOTICE_AR ? 'text-[#1D428A]' : 'text-[#8E1D17]'
              }`}
            >
              {securityAlert}
            </p>
          </div>
        )}

        {/* Unified Clean Name + Password Card */}
        <div className="bg-white rounded-[28px] border border-black/[0.07] p-6 sm:p-7 shadow-[0_18px_48px_rgba(17,17,19,0.05)]">
          {/* Mode Switcher */}
          <div
            role="tablist"
            aria-label="نوع الدخول"
            className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#F6F6F4] mb-6"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login', true)}
              className={`h-10 rounded-xl font-display text-xs sm:text-sm font-bold transition-all ${
                mode === 'login'
                  ? 'bg-white text-[#111113] shadow-[0_2px_8px_rgba(17,17,19,0.08)]'
                  : 'text-[#6E6E73] hover:text-[#111113]'
              }`}
            >
              تسجيل الدخول
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register', true)}
              className={`h-10 rounded-xl font-display text-xs sm:text-sm font-bold transition-all ${
                mode === 'register'
                  ? 'bg-white text-[#111113] shadow-[0_2px_8px_rgba(17,17,19,0.08)]'
                  : 'text-[#6E6E73] hover:text-[#111113]'
              }`}
            >
              حساب جديد
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Brute-Force Live Countdown Banner */}
            {mode === 'login' && isLockedOut && (
              <div
                role="alert"
                className="rounded-2xl bg-[#FFF6EB] border border-[#F2D3A4] p-4 space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#9A5B00] flex items-center gap-1.5">
                    <Lock className="w-4 h-4" />
                    <span>تم إيقاف المحاولات مؤقتاً</span>
                  </span>
                  <span className="font-display text-sm font-extrabold text-[#9A5B00] tabular-nums">
                    {formatCountdown(remainingMs)}
                  </span>
                </div>
                <p className="text-[11px] text-[#7D4B00]">
                  تم إدخال كلمة مرور خاطئة 5 مرات متتالية. يرجى الانتظار حتى انتهاء العداد.
                </p>
              </div>
            )}

            <div className="space-y-3.5">
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-xs font-bold text-[#111113] mb-1.5"
                >
                  الاسم
                </label>
                <div className="relative">
                  <input
                    id="auth-name"
                    type="text"
                    required
                    dir="auto"
                    disabled={mode === 'login' && isLockedOut}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errorMsg) {
                        setErrorMsg(null);
                        setErrorCode(null);
                      }
                    }}
                    placeholder="اكتب اسمك"
                    autoComplete="username"
                    className="w-full h-12 pr-10 pl-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white disabled:opacity-50 text-sm outline-none transition-colors"
                  />
                  <User className="w-4 h-4 text-[#8E8E93] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-bold text-[#111113] mb-1.5"
                >
                  كلمة المرور
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={mode === 'register' ? 6 : 1}
                    disabled={mode === 'login' && isLockedOut}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) {
                        setErrorMsg(null);
                        setErrorCode(null);
                      }
                    }}
                    placeholder={mode === 'register' ? '6 أحرف أو أرقام على الأقل' : '••••••••'}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    className="w-full h-12 pr-10 pl-11 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white disabled:opacity-50 text-sm outline-none transition-colors"
                  />
                  <Lock className="w-4 h-4 text-[#8E8E93] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-[#6E6E73] hover:text-[#111113]"
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {mode === 'register' && (
                  <p className="text-[11px] text-[#6E6E73] mt-1.5">
                    يمكن تكرار الاسم مع أشخاص آخرين، لكن كلمة المرور يجب أن تكون خاصة بك فقط
                  </p>
                )}
              </div>
            </div>

            {/* Inline Feedback + Smart One-Tap Switch */}
            {errorMsg && (
              <div
                role="alert"
                className={`rounded-2xl px-4 py-3 text-xs font-medium leading-relaxed space-y-2.5 break-words overflow-hidden ${
                  errorCode === 'USER_NOT_FOUND' || errorCode === 'USER_EXISTS'
                    ? 'bg-[#F5F8FF] border border-[#D4E3FF] text-[#1D428A]'
                    : 'bg-[#FDF2F2] border border-[#F5C6C4] text-[#8E1D17]'
                }`}
              >
                <p className="break-words">{errorMsg}</p>

                {errorCode === 'USER_NOT_FOUND' && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleQuickCreateFromLogin}
                    className="w-full h-9 rounded-xl bg-[#111113] hover:bg-[#232327] text-white font-display text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>إنشاء حساب جديد بهذا الاسم الآن</span>
                  </button>
                )}

                {errorCode === 'USER_EXISTS' && (
                  <button
                    type="button"
                    disabled={isSubmitting || isLockedOut}
                    onClick={handleQuickLoginFromRegister}
                    className="w-full h-9 rounded-xl bg-[#111113] hover:bg-[#232327] text-white font-display text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>تسجيل الدخول بهذا الاسم الآن</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting || (mode === 'login' && isLockedOut)}
              className="w-full h-12 rounded-2xl bg-[#111113] hover:bg-[#232327] disabled:bg-black/15 disabled:text-black/40 text-white font-display text-sm font-bold flex items-center justify-center gap-2 transition-colors mt-1"
            >
              {mode === 'login' ? (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>{isSubmitting ? 'جاري الدخول...' : 'تسجيل الدخول'}</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>{isSubmitting ? 'جاري إنشاء الحساب...' : 'إنشاء حساب والدخول'}</span>
                </>
              )}
            </button>
          </form>
        </div>

        <p className="text-center text-[11px] text-[#8E8E93] mt-5">
          حسابك وملابسك محفوظة سحابياً — افتحها من أي جهاز بنفس الاسم وكلمة المرور
        </p>
      </motion.div>
    </div>
  );
}
