import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Briefcase,
  Check,
  ChevronRight,
  Copy,
  Home,
  Mail,
  Plane,
  ShieldCheck,
  Wallet as WalletIcon,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { formatKoboToNaira, parseNairaInputToKobo } from '../domain/currency.ts';
import { validateStrongPassword } from '../domain/passwordPolicy.ts';
import type {
  KycVerification,
  NotificationChannelPrefs,
  NotificationPreferences,
  SalaryAccount,
  UserProfile,
  Wallet,
} from '../domain/types.ts';
import { changeAccountPassword, requestPasswordReset } from '../lib/firebase.ts';
import { sanitizeAvatarUrl } from '../lib/safeUrl.ts';
import { updateUserProfile } from '../services/paysplitService.ts';
import { OnboardingKycView } from './OnboardingKycView.tsx';

interface ProfileSettingsViewProps {
  user: User;
  profile: UserProfile;
  kyc: KycVerification | null;
  salaryAccount: SalaryAccount | null;
  wallets: Wallet[];
  onNavigateDashboard: () => void;
  onNavigateKyc: () => void;
  onOpenWallet: (walletId: string) => void;
  onCreateWallet: () => void;
  onRefresh: () => Promise<void>;
}

const DEFAULT_CHANNEL_PREFS: NotificationChannelPrefs = {
  salaryDeposits: true,
  splitExecutions: true,
  transferAlerts: true,
  monthlyDigests: false,
};

function normalizeNotificationPreferences(
  prefs?: NotificationPreferences,
): NotificationPreferences {
  return {
    push: { ...DEFAULT_CHANNEL_PREFS, ...prefs?.push },
    sms: { ...DEFAULT_CHANNEL_PREFS, ...prefs?.sms },
    email: { ...DEFAULT_CHANNEL_PREFS, ...prefs?.email },
  };
}

const NOTIFICATION_TOGGLE_ITEMS: Array<{
  key: keyof NotificationChannelPrefs;
  label: string;
}> = [
  { key: 'salaryDeposits', label: 'Salary deposit received & confirmed alerts' },
  { key: 'splitExecutions', label: 'Automated split execution & disbursement receipts' },
  { key: 'transferAlerts', label: 'Failed or pending beneficiary transfer alerts' },
  { key: 'monthlyDigests', label: 'Monthly wallet goal & summary digests' },
];

const PHONE_CODES = ['+234', '+1', '+44', '+233', '+254'] as const;

function getOrdinalDay(dayNum: number): string {
  const mod100 = dayNum % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${dayNum}th`;
  switch (dayNum % 10) {
    case 1:
      return `${dayNum}st`;
    case 2:
      return `${dayNum}nd`;
    case 3:
      return `${dayNum}rd`;
    default:
      return `${dayNum}th`;
  }
}

function formatMemberSince(createdAt: unknown, authCreationTime?: string): string {
  let d: Date | null = null;
  if (createdAt && typeof (createdAt as { toDate?: () => Date }).toDate === 'function') {
    d = (createdAt as { toDate: () => Date }).toDate();
  } else if (typeof createdAt === 'number' || typeof createdAt === 'string') {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  } else if (authCreationTime) {
    const parsed = new Date(authCreationTime);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) return 'Active Member';
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function getWalletSidebarStyle(wallet: Wallet) {
  const lower = wallet.category.toLowerCase();
  const accent =
    wallet.accentColor ??
    (lower.includes('vacation') || lower.includes('travel')
      ? 'green'
      : lower.includes('emergency') || lower.includes('health')
        ? 'orange'
        : lower.includes('invest') || lower.includes('wealth') || lower.includes('business')
          ? 'purple'
          : 'blue');

  const Icon =
    accent === 'green'
      ? Plane
      : accent === 'orange'
        ? Activity
        : accent === 'purple'
          ? Briefcase
          : lower.includes('rent') || lower.includes('housing')
            ? Home
            : WalletIcon;

  if (accent === 'green') {
    return {
      cardBg: 'bg-gradient-to-r from-[#ECFDF3] to-[#F4FBF7] border-[#DCFCE7]',
      iconBg: 'bg-[#16A34A]',
      Icon,
    };
  }
  if (accent === 'orange') {
    return {
      cardBg: 'bg-gradient-to-r from-[#FFF6F2] to-[#FFF9F6] border-[#FFEDD5]',
      iconBg: 'bg-[#F97316]',
      Icon,
    };
  }
  if (accent === 'purple') {
    return {
      cardBg: 'bg-gradient-to-r from-[#F8F3FF] to-[#FAF8FF] border-[#F3E8FF]',
      iconBg: 'bg-[#7C3AED]',
      Icon,
    };
  }
  return {
    cardBg: 'bg-gradient-to-r from-[#F0F9FF] to-[#F8FCFF] border-[#E0F2FE]',
    iconBg: 'bg-[#33A7F5]',
    Icon,
  };
}

function compressProfileImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file selected.'));
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        if (dataUrl.length > 145000) {
          reject(new Error('Selected image is too large. Please pick a smaller image.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result ?? '');
    };
    reader.readAsDataURL(file);
  });
}

export function ProfileSettingsView({
  user,
  profile,
  kyc,
  salaryAccount,
  wallets,
  onNavigateDashboard,
  onNavigateKyc,
  onOpenWallet,
  onCreateWallet,
  onRefresh,
}: ProfileSettingsViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Personal details form
  const [firstName, setFirstName] = useState(profile.firstName);
  const [lastName, setLastName] = useState(profile.lastName);
  const [phoneCode, setPhoneCode] = useState(profile.phoneCountryCode || '+234');
  const [phoneNumber, setPhoneNumber] = useState(profile.phone ?? '');
  const [personalBusy, setPersonalBusy] = useState(false);
  const [personalNotice, setPersonalNotice] = useState('');
  const [personalError, setPersonalError] = useState('');

  // Salary Income Source form
  const [employerName, setEmployerName] = useState(profile.employerName ?? '');
  const [monthlySalaryInput, setMonthlySalaryInput] = useState(
    profile.expectedMonthlySalaryKobo && profile.expectedMonthlySalaryKobo > 0
      ? String(profile.expectedMonthlySalaryKobo / 100)
      : '',
  );
  const [expectedPayday, setExpectedPayday] = useState(profile.expectedSalaryDate ?? '');
  const [salaryBusy, setSalaryBusy] = useState(false);
  const [salaryNotice, setSalaryNotice] = useState('');
  const [salaryError, setSalaryError] = useState('');

  // Notifications state
  const [notifTab, setNotifTab] = useState<'push' | 'sms' | 'email'>('push');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() =>
    normalizeNotificationPreferences(profile.notificationPreferences),
  );
  const [notifSavingKey, setNotifSavingKey] = useState<string | null>(null);

  // Photo upload & clipboard feedback
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [copiedAcct, setCopiedAcct] = useState(false);

  // Modals (Password, Support, Embedded KYC)
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState('');
  const [pwdNotice, setPwdNotice] = useState('');

  const [showSupportModal, setShowSupportModal] = useState(false);
  const [showEmbeddedKyc, setShowEmbeddedKyc] = useState(false);

  // Sync local form fields when profile updates from Firestore
  useEffect(() => {
    setFirstName(profile.firstName);
    setLastName(profile.lastName);
    setPhoneCode(profile.phoneCountryCode || '+234');
    setPhoneNumber(profile.phone ?? '');
    setEmployerName(profile.employerName ?? '');
    setMonthlySalaryInput(
      profile.expectedMonthlySalaryKobo && profile.expectedMonthlySalaryKobo > 0
        ? String(profile.expectedMonthlySalaryKobo / 100)
        : '',
    );
    setExpectedPayday(profile.expectedSalaryDate ?? '');
    setNotifPrefs(normalizeNotificationPreferences(profile.notificationPreferences));
  }, [profile]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showPasswordModal) setShowPasswordModal(false);
      if (showSupportModal) setShowSupportModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showPasswordModal, showSupportModal]);

  const accountCode = useMemo(
    () => `USER${profile.uid.slice(0, 7).toUpperCase()}`,
    [profile.uid],
  );
  const memberSinceLabel = useMemo(
    () => formatMemberSince(profile.createdAt, user.metadata?.creationTime),
    [profile.createdAt, user.metadata?.creationTime],
  );
  const userInitials = `${profile.firstName?.[0] ?? ''}${profile.lastName?.[0] ?? ''}`.toUpperCase() || 'U';
  const avatarSrc = sanitizeAvatarUrl(profile.photoDataUrl || user.photoURL);
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError('');
    setPhotoBusy(true);
    try {
      const dataUrl = await compressProfileImage(file);
      await updateUserProfile(user.uid, { photoDataUrl: dataUrl });
      await onRefresh();
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to update profile photo.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    setPersonalError('');
    setPersonalNotice('');
    if (!firstName.trim() || !lastName.trim()) {
      setPersonalError('First name and last name are required.');
      return;
    }
    setPersonalBusy(true);
    try {
      await updateUserProfile(user.uid, {
        firstName: firstName.trim().slice(0, 80),
        lastName: lastName.trim().slice(0, 80),
        phoneCountryCode: phoneCode,
        phone: phoneNumber.trim().slice(0, 30),
      });
      await onRefresh();
      setPersonalNotice('Personal details saved.');
    } catch (err) {
      setPersonalError(err instanceof Error ? err.message : 'Unable to save personal details.');
    } finally {
      setPersonalBusy(false);
    }
  };

  const handleSaveSalary = async (e: React.FormEvent) => {
    e.preventDefault();
    setSalaryError('');
    setSalaryNotice('');

    let salaryKobo = 0;
    if (monthlySalaryInput.trim()) {
      const parsed = parseNairaInputToKobo(monthlySalaryInput);
      if (parsed === null || parsed < 0) {
        setSalaryError('Enter a valid monthly salary amount in Naira.');
        return;
      }
      salaryKobo = parsed;
    }

    setSalaryBusy(true);
    try {
      await updateUserProfile(user.uid, {
        employerName: employerName.trim().slice(0, 120),
        expectedMonthlySalaryKobo: salaryKobo,
        expectedSalaryDate: expectedPayday,
      });
      await onRefresh();
      setSalaryNotice('Salary income source updated.');
    } catch (err) {
      setSalaryError(err instanceof Error ? err.message : 'Unable to save salary details.');
    } finally {
      setSalaryBusy(false);
    }
  };

  const handleToggleNotification = async (
    channel: 'push' | 'sms' | 'email',
    key: keyof NotificationChannelPrefs,
  ) => {
    const next: NotificationPreferences = {
      ...notifPrefs,
      [channel]: {
        ...notifPrefs[channel],
        [key]: !notifPrefs[channel][key],
      },
    };
    setNotifPrefs(next);
    setNotifSavingKey(`${channel}.${key}`);
    try {
      await updateUserProfile(user.uid, { notificationPreferences: next });
    } catch {
      // Revert on failure
      setNotifPrefs(notifPrefs);
    } finally {
      setNotifSavingKey(null);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError('');
    setPwdNotice('');
    if (!currentPwd) {
      setPwdError('Enter your current password.');
      return;
    }
    const pwdErrorMsg = validateStrongPassword(newPwd);
    if (pwdErrorMsg) {
      setPwdError(pwdErrorMsg);
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdError('New password and confirmation do not match.');
      return;
    }
    setPwdBusy(true);
    try {
      await changeAccountPassword(currentPwd, newPwd);
      const formattedDate = new Date().toLocaleDateString('en-GB').replace(/\//g, '.');
      await updateUserProfile(user.uid, { passwordUpdatedAt: formattedDate });
      await onRefresh();
      setPwdNotice('Password updated successfully.');
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
    } catch (err) {
      setPwdError(
        err instanceof Error
          ? err.message
          : 'Could not verify current password or update password.',
      );
    } finally {
      setPwdBusy(false);
    }
  };

  const handleSendResetEmail = async () => {
    setPwdError('');
    setPwdNotice('');
    setPwdBusy(true);
    try {
      await requestPasswordReset(profile.email);
      setPwdNotice(`Password reset link sent to ${profile.email}.`);
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setPwdBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Page Title & Breadcrumb */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
          Profile &amp; Setting
        </h1>
        <nav aria-label="Breadcrumb" className="mt-1 flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={onNavigateDashboard}
            className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
          >
            Dashboard
          </button>
          <span className="text-slate-400">/</span>
          <span className="text-slate-500 font-medium">Profile &amp; Setting</span>
        </nav>
      </div>

      {/* Main Outer White Card */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT SIDEBAR COLUMN */}
          <div className="lg:col-span-4 space-y-5">
            {/* Soft-Blue Profile Identity Card */}
            <div className="rounded-xl border border-[#E0F2FE] bg-[#F6FAFE] p-5 space-y-4">
              <div className="flex items-center gap-3.5">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={`${profile.firstName} ${profile.lastName}`}
                    className="w-14 h-14 rounded-full object-cover border border-white shadow-xs shrink-0"
                  />
                ) : (
                  <span className="w-14 h-14 rounded-full bg-[#33A7F5]/15 text-[#0284C7] text-base font-bold flex items-center justify-center shrink-0">
                    {userInitials}
                  </span>
                )}
                <div className="min-w-0">
                  <div className="text-base font-semibold text-slate-900 truncate">
                    {profile.firstName} {profile.lastName}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {profile.kycStatus === 'Approved' ? 'Tier 2' : 'Tier 1'}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-1 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Account ID:</span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(accountCode);
                        setCopiedId(true);
                        setTimeout(() => setCopiedId(false), 1800);
                      } catch {
                        // ignore clipboard errors
                      }
                    }}
                    className="inline-flex items-center gap-1.5 font-mono-tabular font-semibold text-slate-900 hover:text-[#33A7F5] cursor-pointer"
                  >
                    <span>{accountCode}</span>
                    {copiedId ? (
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-600" />
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Member since:</span>
                  <span className="font-semibold text-slate-900">{memberSinceLabel}</span>
                </div>
              </div>

              {photoError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-[11px] text-red-700">
                  {photoError}
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handlePhotoSelected}
                className="hidden"
              />
              <button
                type="button"
                disabled={photoBusy}
                onClick={() => fileInputRef.current?.click()}
                className="w-full py-2.5 px-4 rounded-lg border border-[#33A7F5] bg-white/80 hover:bg-white text-xs font-semibold text-[#33A7F5] disabled:opacity-50 cursor-pointer"
              >
                {photoBusy ? 'Updating photo...' : 'Change profile photo'}
              </button>
            </div>

            {/* Account Details Card */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 space-y-3.5">
              <h2 className="text-sm font-semibold text-slate-900">Account Details</h2>

              {salaryAccount ? (
                <div className="rounded-xl border border-slate-100 bg-slate-50/40 p-4 space-y-3 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Account Number:</div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="text-xl font-bold tracking-tight text-slate-900 font-mono-tabular">
                        {salaryAccount.accountNumber}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(salaryAccount.accountNumber);
                            setCopiedAcct(true);
                            setTimeout(() => setCopiedAcct(false), 1800);
                          } catch {
                            // ignore
                          }
                        }}
                        aria-label="Copy salary account number"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white cursor-pointer"
                      >
                        {copiedAcct ? (
                          <Check className="w-4 h-4 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500">Account Name:</div>
                    <div className="mt-0.5 font-semibold text-slate-900">
                      {salaryAccount.accountName}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500">Bank Name:</div>
                    <div className="mt-0.5 font-semibold text-slate-900">
                      {salaryAccount.bankName}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-4 space-y-3 text-xs">
                  <p className="text-slate-500 leading-relaxed">
                    Complete identity verification to activate your dedicated salary collection account.
                  </p>
                  <button
                    type="button"
                    onClick={onNavigateKyc}
                    className="w-full py-2 px-3 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white cursor-pointer"
                  >
                    Complete KYC &amp; Provision
                  </button>
                </div>
              )}
            </div>

            {/* Wallets Sidebar Card */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Wallets</h2>

              {wallets.length === 0 ? (
                <div className="py-4 text-center space-y-2.5">
                  <p className="text-xs text-slate-500">No wallets created yet.</p>
                  <button
                    type="button"
                    onClick={onCreateWallet}
                    className="text-xs font-semibold text-[#33A7F5] hover:underline cursor-pointer"
                  >
                    + Create Wallet
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {wallets.slice(0, 4).map((w) => {
                    const style = getWalletSidebarStyle(w);
                    const Icon = style.Icon;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => onOpenWallet(w.id)}
                        className={`w-full rounded-xl border p-3 flex items-center justify-between gap-3 text-left transition-transform hover:scale-[1.01] cursor-pointer ${style.cardBg}`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-9 h-9 rounded-lg ${style.iconBg} text-white flex items-center justify-center shrink-0`}
                          >
                            <Icon className="w-4 h-4" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {w.name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">{w.category}</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-xs font-bold text-slate-900 font-mono-tabular">
                            {formatKoboToNaira(w.balanceKobo, {
                              showDecimals: w.balanceKobo % 100 !== 0,
                            })}
                          </span>
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Here to help Card */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 space-y-2.5">
              <h2 className="text-sm font-semibold text-slate-900">Here to help</h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Questions about your account? Our support team is available around the clock.
              </p>
              <button
                type="button"
                onClick={() => setShowSupportModal(true)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#33A7F5] hover:underline cursor-pointer"
              >
                <span>Contact support</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* RIGHT MAIN SETTINGS COLUMN */}
          <div className="lg:col-span-8 space-y-5">
            {/* Personal details */}
            <form
              onSubmit={handleSavePersonal}
              className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900">Personal details</h2>
                <button
                  type="submit"
                  disabled={personalBusy}
                  className="px-3.5 py-1.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {personalBusy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>

              {personalError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {personalError}
                </div>
              )}
              {personalNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {personalNotice}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ps-fname" className="block text-xs font-medium text-slate-700 mb-1.5">
                    First name
                  </label>
                  <input
                    id="ps-fname"
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>

                <div>
                  <label htmlFor="ps-lname" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Last name
                  </label>
                  <input
                    id="ps-lname"
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                  />
                </div>

                <div>
                  <label htmlFor="ps-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Email address
                  </label>
                  <input
                    id="ps-email"
                    type="email"
                    readOnly
                    value={profile.email}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50 text-slate-500 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label htmlFor="ps-phone" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Phone Number
                  </label>
                  <div className="flex items-stretch border border-slate-200 rounded-xl overflow-hidden focus-within:border-[#33A7F5]">
                    <select
                      aria-label="Country code"
                      value={phoneCode}
                      onChange={(e) => setPhoneCode(e.target.value)}
                      className="px-2.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-50/70 border-r border-slate-200 focus:outline-none"
                    >
                      {PHONE_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                    <input
                      id="ps-phone"
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="801 234 5678"
                      className="w-full px-3.5 py-2.5 text-sm focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </form>

            {/* Salary Income Source */}
            <form
              onSubmit={handleSaveSalary}
              className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-900">Salary Income Source</h2>
                <button
                  type="submit"
                  disabled={salaryBusy}
                  className="px-3.5 py-1.5 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  {salaryBusy ? 'Saving...' : 'Save Salary Info'}
                </button>
              </div>

              {salaryError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {salaryError}
                </div>
              )}
              {salaryNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {salaryNotice}
                </div>
              )}

              <div>
                <label htmlFor="ps-emp" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Employer
                </label>
                <input
                  id="ps-emp"
                  type="text"
                  maxLength={120}
                  value={employerName}
                  onChange={(e) => setEmployerName(e.target.value)}
                  placeholder="Enter your employer or organization name"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ps-sal-amt" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Monthly Salary Amount
                  </label>
                  <div className="flex items-stretch border border-slate-200 rounded-xl overflow-hidden focus-within:border-[#33A7F5]">
                    <span className="px-3 py-2.5 text-xs font-semibold text-slate-700 bg-slate-50/70 border-r border-slate-200 flex items-center">
                      NGN
                    </span>
                    <input
                      id="ps-sal-amt"
                      type="text"
                      inputMode="decimal"
                      value={monthlySalaryInput}
                      onChange={(e) => setMonthlySalaryInput(e.target.value)}
                      placeholder="e.g. 850,000"
                      className="w-full px-3.5 py-2.5 text-sm font-mono-tabular focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="ps-payday" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Expected Payday Day of Month
                  </label>
                  <select
                    id="ps-payday"
                    value={expectedPayday}
                    onChange={(e) => setExpectedPayday(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:border-[#33A7F5]"
                  >
                    <option value="">Not set</option>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={String(d)}>
                        {getOrdinalDay(d)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </form>

            {/* Notifications */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Notifications</h2>

              <div className="inline-flex p-1 bg-slate-100 rounded-lg text-xs font-medium">
                {(
                  [
                    { id: 'push', label: 'Push Notifications' },
                    { id: 'sms', label: 'SMS Alerts' },
                    { id: 'email', label: 'Email Notifications' },
                  ] as const
                ).map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setNotifTab(ch.id)}
                    className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer ${
                      notifTab === ch.id
                        ? 'bg-white text-[#33A7F5] shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>

              <div className="divide-y divide-slate-100">
                {NOTIFICATION_TOGGLE_ITEMS.map((item) => {
                  const enabled = notifPrefs[notifTab][item.key];
                  const isSaving = notifSavingKey === `${notifTab}.${item.key}`;
                  return (
                    <div
                      key={item.key}
                      className="py-3.5 flex items-center justify-between gap-4"
                    >
                      <span className="text-xs sm:text-sm text-slate-700">{item.label}</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        aria-label={item.label}
                        disabled={isSaving}
                        onClick={() => void handleToggleNotification(notifTab, item.key)}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                          enabled ? 'bg-[#33A7F5]' : 'bg-slate-200'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                            enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Security */}
            <div className="rounded-xl border border-slate-200/80 bg-white p-5 sm:p-6 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900">Security</h2>

              <div className="rounded-xl border border-slate-100 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">Password</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {profile.passwordUpdatedAt
                      ? `Last updated ${profile.passwordUpdatedAt}`
                      : hasPasswordProvider
                        ? 'Secured via email and password login'
                        : 'Signed in via Google Authentication'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setPwdError('');
                    setPwdNotice('');
                    setCurrentPwd('');
                    setNewPwd('');
                    setConfirmPwd('');
                    setShowPasswordModal(true);
                  }}
                  className="px-4 py-2 rounded-lg border border-[#33A7F5] text-[#33A7F5] hover:bg-[#F0F9FF] text-xs font-semibold whitespace-nowrap w-fit cursor-pointer"
                >
                  Change password
                </button>
              </div>

              <div className="rounded-xl border border-slate-100 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg bg-[#F0F9FF] text-[#33A7F5] flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      Identity Verification (KYC)
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      Status: <span className="font-medium text-slate-700">{profile.kycStatus}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowEmbeddedKyc((prev) => !prev)}
                  className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap w-fit cursor-pointer"
                >
                  {showEmbeddedKyc ? 'Hide Verification Details' : 'View Verification Details'}
                </button>
              </div>
            </div>

            {showEmbeddedKyc && (
              <OnboardingKycView
                profile={profile}
                kyc={kyc}
                salaryAccount={salaryAccount}
                onRefresh={onRefresh}
                onSkipToWorkspace={onNavigateDashboard}
                embedded
              />
            )}
          </div>
        </div>
      </div>

      {/* CHANGE PASSWORD MODAL */}
      {showPasswordModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowPasswordModal(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Change Password</h3>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                aria-label="Close change password modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {pwdError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {pwdError}
                </div>
              )}
              {pwdNotice && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {pwdNotice}
                </div>
              )}

              {hasPasswordProvider ? (
                <form onSubmit={handleUpdatePassword} className="space-y-3.5">
                  <div>
                    <label htmlFor="pwd-cur" className="block text-xs font-medium text-slate-700 mb-1">
                      Current Password
                    </label>
                    <input
                      id="pwd-cur"
                      type="password"
                      value={currentPwd}
                      onChange={(e) => setCurrentPwd(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                    />
                  </div>
                  <div>
                    <label htmlFor="pwd-new" className="block text-xs font-medium text-slate-700 mb-1">
                      New Password (8+ chars, upper/lowercase &amp; number)
                    </label>
                    <input
                      id="pwd-new"
                      type="password"
                      value={newPwd}
                      onChange={(e) => setNewPwd(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                    />
                  </div>
                  <div>
                    <label htmlFor="pwd-conf" className="block text-xs font-medium text-slate-700 mb-1">
                      Confirm New Password
                    </label>
                    <input
                      id="pwd-conf"
                      type="password"
                      value={confirmPwd}
                      onChange={(e) => setConfirmPwd(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={pwdBusy}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                  >
                    {pwdBusy ? 'Updating...' : 'Update Password'}
                  </button>
                </form>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Your account currently signs in using Google Authentication. You can also send a password setup/reset link to{' '}
                    <span className="font-semibold text-slate-900">{profile.email}</span>.
                  </p>
                  <button
                    type="button"
                    disabled={pwdBusy}
                    onClick={() => void handleSendResetEmail()}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                  >
                    {pwdBusy ? 'Sending...' : 'Send Password Setup Email'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUPPORT MODAL */}
      {showSupportModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowSupportModal(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">PaySplit Support</h3>
              <button
                type="button"
                onClick={() => setShowSupportModal(false)}
                aria-label="Close support modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Include your PaySplit Account ID when reaching out so our team can assist you immediately.
              </p>
              <div className="p-3.5 rounded-xl bg-[#F6FAFE] border border-[#E0F2FE] flex items-center justify-between">
                <span className="text-slate-500">Account ID</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {accountCode}
                </span>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between">
                <span className="text-slate-500">Support Desk</span>
                <span className="font-semibold text-slate-900">support@paysplit.ng</span>
              </div>
              <a
                href={`mailto:support@paysplit.ng?subject=${encodeURIComponent(`PaySplit Support Request (${accountCode})`)}`}
                className="w-full py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-xs font-semibold text-white inline-flex items-center justify-center gap-2"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>Email Support Team</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
