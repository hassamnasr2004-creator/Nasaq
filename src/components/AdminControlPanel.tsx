import React, { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Eye,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  ACCOUNT_STATUS_LABELS,
  AccountStatus,
  SignedSession,
  UserAccount,
} from '../types/wardrobe';
import {
  UserWithStats,
  adminDeleteUserAndAllData,
  adminListUsersWithStats,
  adminResetUserPassword,
  adminUpdateUserStatus,
} from '../lib/db';
import { formatArabicDateTime } from '../lib/outfitEngine';

interface AdminControlPanelProps {
  session: SignedSession;
  currentAdmin: UserAccount;
  onInspectUser: (user: UserAccount) => void;
  onNotify: (msg: string) => void;
  onSecurityFailure: (msg: string) => void;
}

type PinModalAction =
  | { type: 'reset_password'; target: UserAccount }
  | { type: 'delete_user'; target: UserAccount };

export function AdminControlPanel({
  session,
  currentAdmin,
  onInspectUser,
  onNotify,
  onSecurityFailure,
}: AdminControlPanelProps) {
  const [usersList, setUsersList] = useState<UserWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  // Inline confirmation for status change
  const [confirmStatusAction, setConfirmStatusAction] = useState<{
    userId: string;
    nextStatus: AccountStatus;
  } | null>(null);

  // Master PIN protected modal (Reset Password / Delete User)
  const [pinModal, setPinModal] = useState<PinModalAction | null>(null);
  const [masterPin, setMasterPin] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const list = await adminListUsersWithStats(session);
      setUsersList(list);
    } catch (err) {
      onSecurityFailure(err instanceof Error ? err.message : 'تعذر تحميل قائمة الحسابات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, [session.sessionId]);

  const handleStatusChange = async (targetUser: UserAccount, nextStatus: AccountStatus) => {
    setBusyUserId(targetUser.id);
    try {
      await adminUpdateUserStatus(session, targetUser.id, nextStatus);
      setConfirmStatusAction(null);
      await loadUsers();
      const label =
        nextStatus === 'ACTIVE'
          ? 'تم إعادة تفعيل الحساب بنجاح'
          : nextStatus === 'DISABLED'
            ? 'تم تعطيل الحساب مؤقتاً'
            : 'تم قفل الحساب نهائياً';
      onNotify(`${label} (${targetUser.fullName})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث حالة الحساب.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handlePinModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinModal) return;
    setModalError(null);
    setModalBusy(true);

    try {
      if (pinModal.type === 'reset_password') {
        await adminResetUserPassword(session, pinModal.target.id, newPassword, masterPin);
        onNotify(`تم تحديث كلمة مرور «${pinModal.target.fullName}» بنجاح`);
      } else {
        await adminDeleteUserAndAllData(session, pinModal.target.id, masterPin);
        onNotify(`تم حذف حساب «${pinModal.target.fullName}» وجميع بياناته نهائياً`);
      }
      setPinModal(null);
      setMasterPin('');
      setNewPassword('');
      await loadUsers();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء.');
    } finally {
      setModalBusy(false);
    }
  };

  const totalAccounts = usersList.length;
  const activeAccounts = usersList.filter((u) => u.user.accountStatus === 'ACTIVE').length;
  const restrictedAccounts = usersList.filter((u) => u.user.accountStatus !== 'ACTIVE').length;
  const totalWardrobeItems = usersList.reduce((acc, u) => acc + u.itemsCount, 0);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-[#111113]">
            لوحة تحكم المدير العام
          </h1>
          <p className="text-sm text-[#6E6E73] mt-0.5">
            إدارة الحسابات المسجلة، فحص سلامة التوقيع المشفر، ومعاينة خزائن المستخدمين
          </p>
        </div>

        <button
          type="button"
          onClick={loadUsers}
          className="h-10 px-4 rounded-xl bg-white border border-black/[0.08] hover:bg-[#F4F4F2] text-[#111113] font-display text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث السجل</span>
        </button>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { label: 'إجمالي الحسابات', value: totalAccounts },
          { label: 'الحسابات النشطة', value: activeAccounts },
          { label: 'معطلة أو مقفولة', value: restrictedAccounts },
          { label: 'إجمالي قطع الملابس', value: totalWardrobeItems },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-white rounded-2xl border border-black/[0.06] p-4"
          >
            <p className="text-xs text-[#6E6E73]">{stat.label}</p>
            <p className="font-display text-2xl font-extrabold text-[#111113] mt-1 tabular-nums">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Registered Accounts List */}
      <section className="bg-white rounded-[28px] border border-black/[0.06] overflow-hidden">
        <div className="px-5 py-4 border-b border-black/[0.06] flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#111113]">
            الحسابات المسجلة على النظام
          </h2>
          <span className="text-xs text-[#6E6E73] tabular-nums">
            {usersList.length} حساب
          </span>
        </div>

        {loading ? (
          <div className="py-16 text-center text-sm text-[#6E6E73]">
            جاري فحص التوقيعات وتحميل الحسابات...
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06]">
            {usersList.map(({ user, itemsCount, outfitsCount, integrityValid }) => {
              const isSelf = user.id === currentAdmin.id || user.role === 'SUPER_ADMIN';
              const isConfirming = confirmStatusAction?.userId === user.id;

              const statusColorClass =
                user.accountStatus === 'ACTIVE'
                  ? 'text-[#1D7A4C]'
                  : user.accountStatus === 'DISABLED'
                    ? 'text-[#9A6700]'
                    : 'text-[#C9342B]';

              return (
                <div
                  key={user.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#FAFAFA] transition-colors"
                >
                  {/* User Identity & Metadata (Clean unboxed inline metadata) */}
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <h3 className="font-display text-base font-bold text-[#111113]">
                        {user.fullName}
                      </h3>
                      <span dir="ltr" className="text-xs text-[#6E6E73] font-medium">
                        @{user.username}
                      </span>
                      <span aria-hidden="true" className="text-black/20">
                        ·
                      </span>
                      <span className="text-xs font-bold text-[#111113]">
                        {isSelf ? 'المدير العام (المالك)' : 'مستخدم قياسي'}
                      </span>
                      <span aria-hidden="true" className="text-black/20">
                        ·
                      </span>
                      <span className={`text-xs font-bold inline-flex items-center gap-1 ${statusColorClass}`}>
                        {user.accountStatus === 'ACTIVE' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : user.accountStatus === 'DISABLED' ? (
                          <Ban className="w-3.5 h-3.5" />
                        ) : (
                          <Lock className="w-3.5 h-3.5" />
                        )}
                        <span>{ACCOUNT_STATUS_LABELS[user.accountStatus]}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#6E6E73] tabular-nums">
                      <span>القطع: {itemsCount}</span>
                      <span aria-hidden="true">·</span>
                      <span>الأطقم المسجلة: {outfitsCount}</span>
                      <span aria-hidden="true">·</span>
                      <span>تاريخ الإنشاء: {formatArabicDateTime(user.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>آخر دخول: {formatArabicDateTime(user.lastLoginAt)}</span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      {integrityValid ? (
                        <span className="inline-flex items-center gap-1 text-[#1D7A4C] font-medium">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>توقيع HMAC سليم</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#C9342B] font-bold">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>تحذير: تم رصد تلاعب في سجل هذا الحساب</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Exclusive Super Admin Controls */}
                  {!isSelf && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isConfirming ? (
                        <div className="flex items-center gap-2 bg-[#F6F6F4] border border-black/[0.08] rounded-xl px-3 py-1.5">
                          <span className="text-xs font-bold text-[#111113]">
                            {confirmStatusAction.nextStatus === 'DISABLED'
                              ? 'تأكيد تعطيل الحساب؟'
                              : confirmStatusAction.nextStatus === 'LOCKED'
                                ? 'تأكيد القفل النهائي؟'
                                : 'تأكيد إعادة التفعيل؟'}
                          </span>
                          <button
                            type="button"
                            disabled={busyUserId === user.id}
                            onClick={() =>
                              handleStatusChange(user, confirmStatusAction.nextStatus)
                            }
                            className="h-8 px-3 rounded-lg bg-[#111113] text-white text-xs font-bold"
                          >
                            نعم
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmStatusAction(null)}
                            className="h-8 px-2.5 rounded-lg text-xs text-[#6E6E73] hover:text-[#111113]"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onInspectUser(user)}
                            className="h-10 px-3.5 rounded-xl bg-[#111113] hover:bg-[#232327] text-white font-display text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>الدخول لشاشة المستخدم</span>
                          </button>

                          {user.accountStatus === 'ACTIVE' ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmStatusAction({
                                    userId: user.id,
                                    nextStatus: 'DISABLED',
                                  })
                                }
                                className="h-10 px-3 rounded-xl bg-[#FFF6EB] hover:bg-[#FCEBD2] text-[#9A5B00] text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>تعطيل الحساب</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmStatusAction({
                                    userId: user.id,
                                    nextStatus: 'LOCKED',
                                  })
                                }
                                className="h-10 px-3 rounded-xl bg-[#FDF2F2] hover:bg-[#F9E1E0] text-[#C9342B] text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              >
                                <Lock className="w-3.5 h-3.5" />
                                <span>قفل نهائي</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmStatusAction({
                                  userId: user.id,
                                  nextStatus: 'ACTIVE',
                                })
                              }
                              className="h-10 px-3 rounded-xl bg-[#EEF8F2] hover:bg-[#DCF1E5] text-[#1D7A4C] text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>إعادة تفعيل الحساب</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setPinModal({ type: 'reset_password', target: user });
                              setMasterPin('');
                              setNewPassword('');
                              setModalError(null);
                            }}
                            title="إعادة تعيين كلمة المرور"
                            aria-label={`إعادة تعيين كلمة مرور ${user.fullName}`}
                            className="w-10 h-10 rounded-xl bg-[#F4F4F2] hover:bg-[#EAEAE6] text-[#111113] flex items-center justify-center transition-colors"
                          >
                            <KeyRound className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setPinModal({ type: 'delete_user', target: user });
                              setMasterPin('');
                              setNewPassword('');
                              setModalError(null);
                            }}
                            title="حذف الحساب نهائياً"
                            aria-label={`حذف حساب ${user.fullName}`}
                            className="w-10 h-10 rounded-xl bg-[#F4F4F2] hover:bg-[#FDF2F2] text-[#6E6E73] hover:text-[#C9342B] flex items-center justify-center transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Master PIN Verification Modal for Reset Password / Delete Account */}
      {pinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md bg-white rounded-[28px] border border-black/[0.08] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-[#111113]">
                  {pinModal.type === 'reset_password'
                    ? 'إعادة تعيين كلمة المرور'
                    : 'حذف الحساب وجميع بياناته نهائياً'}
                </h3>
                <p className="text-xs text-[#6E6E73] mt-0.5">
                  المستخدم المستهدف: {pinModal.target.fullName} (@{pinModal.target.username})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPinModal(null)}
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#6E6E73] hover:bg-black/[0.05]"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handlePinModalSubmit} className="space-y-3.5">
              {pinModal.type === 'reset_password' && (
                <div>
                  <label className="block text-xs font-bold text-[#111113] mb-1.5">
                    كلمة المرور الجديدة (6 أحرف على الأقل)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-[#111113] mb-1.5">
                  أدخل رمز الأمان الرئيسي للمدير العام (Master PIN)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  dir="ltr"
                  value={masterPin}
                  onChange={(e) => setMasterPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder="••••••"
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-transparent focus:border-black/25 focus:bg-white text-sm text-left tracking-widest outline-none tabular-nums"
                />
              </div>

              {modalError && (
                <p role="alert" className="text-xs font-medium text-[#C9342B]">
                  {modalError}
                </p>
              )}

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="submit"
                  disabled={modalBusy}
                  className={`flex-1 h-11 rounded-xl font-display text-xs font-bold text-white transition-colors ${
                    pinModal.type === 'delete_user'
                      ? 'bg-[#C9342B] hover:bg-[#A82720]'
                      : 'bg-[#111113] hover:bg-[#232327]'
                  }`}
                >
                  {modalBusy
                    ? 'جاري التنفيذ...'
                    : pinModal.type === 'delete_user'
                      ? 'تأكيد الحذف النهائي'
                      : 'حفظ كلمة المرور الجديدة'}
                </button>
                <button
                  type="button"
                  onClick={() => setPinModal(null)}
                  className="h-11 px-4 rounded-xl bg-[#F4F4F2] text-xs font-bold text-[#111113]"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
