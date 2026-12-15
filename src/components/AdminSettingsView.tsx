import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { updateProfile } from 'firebase/auth';
import { validateStrongPassword } from '../domain/passwordPolicy.ts';
import type { UserProfile } from '../domain/types.ts';
import { changeAccountPassword, logOut, requestPasswordReset } from '../lib/firebase.ts';
import { sanitizeAvatarUrl } from '../lib/safeUrl.ts';
import { updateUserProfile } from '../services/paysplitService.ts';

interface AdminSettingsViewProps {
  adminUser: User;
  adminProfile: UserProfile;
  onNavigateOverview: () => void;
  onRefreshProfile: () => Promise<void>;
}

const PHONE_CODES = ['+234', '+1', '+44', '+233', '+254'] as const;

function formatIsoDate(createdAt: unknown, fallbackIso?: string): string {
  let d: Date | null = null;
  if (
    createdAt &&
    typeof createdAt === 'object' &&
    'toDate' in createdAt &&
    typeof (createdAt as { toDate?: () => Date }).toDate === 'function'
  ) {
    d = (createdAt as { toDate: () => Date }).toDate();
  } else if (
    createdAt &&
    typeof createdAt === 'object' &&
    'seconds' in createdAt &&
    typeof (createdAt as { seconds?: unknown }).seconds === 'number'
  ) {
    d = new Date((createdAt as { seconds: number }).seconds * 1000);
  } else if (typeof createdAt === 'string' || typeof createdAt === 'number') {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  } else if (fallbackIso) {
    const parsed = new Date(fallbackIso);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function AdminSettingsView({
  adminUser,
  adminProfile,
  onNavigateOverview,
  onRefreshProfile,
}: AdminSettingsViewProps) {
  const [firstName, setFirstName] = useState(adminProfile.firstName ?? '');
  const [lastName, setLastName] = useState(adminProfile.lastName ?? '');
  const [phoneCode, setPhoneCode] = useState(adminProfile.phoneCountryCode || '+234');
  const [phoneNumber, setPhoneNumber] = useState(adminProfile.phone ?? '');
  const [personalBusy, setPersonalBusy] = useState(false);
  const [personalNotice, setPersonalNotice] = useState('');
  const [personalError, setPersonalError] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdNotice, setPwdNotice] = useState('');
  const [pwdError, setPwdError] = useState('');

  useEffect(() => {
    setFirstName(adminProfile.firstName ?? '');
    setLastName(adminProfile.lastName ?? '');
    setPhoneCode(adminProfile.phoneCountryCode || '+234');
    setPhoneNumber(adminProfile.phone ?? '');
  }, [adminProfile]);

  const fullName = useMemo(() => {
    const combined = `${adminProfile.firstName ?? ''} ${adminProfile.lastName ?? ''}`.trim();
    return combined || adminUser.displayName || adminProfile.email || 'Administrator';
  }, [adminProfile.firstName, adminProfile.lastName, adminProfile.email, adminUser.displayName]);

  const initials = useMemo(() => {
    const f = (adminProfile.firstName ?? '').trim()[0] ?? '';
    const l = (adminProfile.lastName ?? '').trim()[0] ?? '';
    if (f || l) return `${f}${l}`.toUpperCase();
    return (adminProfile.email || adminUser.email || 'A').slice(0, 2).toUpperCase();
  }, [adminProfile.firstName, adminProfile.lastName, adminProfile.email, adminUser.email]);

  const avatarSrc = sanitizeAvatarUrl(adminProfile.photoDataUrl || adminUser.photoURL);
  const createdDateLabel = useMemo(
    () => formatIsoDate(adminProfile.createdAt, adminUser.metadata?.creationTime),
    [adminProfile.createdAt, adminUser.metadata?.creationTime],
  );
  const hasPasswordProvider = adminUser.providerData.some((p) => p.providerId === 'password');

  const isPersonalDirty =
    firstName.trim() !== (adminProfile.firstName ?? '').trim() ||
    lastName.trim() !== (adminProfile.lastName ?? '').trim() ||
    phoneCode !== (adminProfile.phoneCountryCode || '+234') ||
    phoneNumber.trim() !== (adminProfile.phone ?? '').trim();

  async function handleSavePersonal(e: React.FormEvent) {
    e.preventDefault();
    setPersonalError('');
    setPersonalNotice('');
    if (!firstName.trim() || !lastName.trim()) {
      setPersonalError('First name and last name are required.');
      return;
    }
    setPersonalBusy(true);
    try {
      const cleanFirst = firstName.trim().slice(0, 80);
      const cleanLast = lastName.trim().slice(0, 80);
      await updateUserProfile(adminUser.uid, {
        firstName: cleanFirst,
        lastName: cleanLast,
        phoneCountryCode: phoneCode,
        phone: phoneNumber.trim().slice(0, 30),
      });
      await updateProfile(adminUser, {
        displayName: `${cleanFirst} ${cleanLast}`.trim(),
      });
      await onRefreshProfile();
      setPersonalNotice('Personal details updated.');
    } catch (err) {
      setPersonalError(err instanceof Error ? err.message : 'Unable to save personal details.');
    } finally {
      setPersonalBusy(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdError('');
    setPwdNotice('');
    if (!currentPassword) {
      setPwdError('Enter your current password.');
      return;
    }
    const pwdErrorMsg = validateStrongPassword(newPassword);
    if (pwdErrorMsg) {
      setPwdError(pwdErrorMsg);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('New password and confirmation do not match.');
      return;
    }

    setPwdBusy(true);
    try {
      await changeAccountPassword(currentPassword, newPassword);
      const formattedDate = new Date().toLocaleDateString('en-GB').replace(/\//g, '.');
      await updateUserProfile(adminUser.uid, { passwordUpdatedAt: formattedDate });
      await onRefreshProfile();
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdNotice('Password updated successfully.');
    } catch (err) {
      setPwdError(
        err instanceof Error
          ? err.message
          : 'Could not verify current password or update password.',
      );
    } finally {
      setPwdBusy(false);
    }
  }

  async function handleSendPasswordReset() {
    const email = adminProfile.email || adminUser.email;
    if (!email) return;
    setPwdError('');
    setPwdNotice('');
    setPwdBusy(true);
    try {
      await requestPasswordReset(email);
      setPwdNotice(`Password setup/reset email sent to ${email}.`);
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setPwdBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Page Title & Breadcrumb */}
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 font-display">Setting</h1>
        <nav aria-label="Breadcrumb" className="mt-1 flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={onNavigateOverview}
            className="text-[#33A7F5] font-medium hover:underline cursor-pointer"
          >
            Dashboard
          </button>
          <span className="text-slate-400">/</span>
          <span className="text-slate-500 font-medium">Setting</span>
        </nav>
      </div>

      {/* Main Outer Rounded Container */}
      <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Sidebar Admin Profile Card */}
        <div className="lg:col-span-4 rounded-2xl bg-gradient-to-b from-[#EFF8FF] to-[#F8FBFF] border border-[#E0F2FE] p-5 space-y-5">
          <div className="flex items-center gap-4">
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={fullName}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-[#33A7F5]/15 text-[#0284C7] font-bold text-lg flex items-center justify-center shrink-0">
                {initials}
              </div>
            )}

            <div className="min-w-0">
              <div className="text-lg sm:text-xl font-semibold text-slate-900 truncate">
                {fullName}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Super Admin</div>
            </div>
          </div>

          <div className="border-t border-slate-200/70 pt-4 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 shrink-0">Account ID:</span>
              <span className="font-medium text-slate-900 font-mono-tabular truncate">
                {adminProfile.email || adminUser.email || adminUser.uid}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 shrink-0">Created:</span>
              <span className="font-medium text-slate-900 font-mono-tabular">
                {createdDateLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logOut()}
            className="w-full py-2.5 px-4 rounded-xl border border-[#33A7F5] bg-white hover:bg-[#F0F9FF] text-[#33A7F5] text-xs font-medium cursor-pointer transition-colors"
          >
            Sign Out
          </button>
        </div>

        {/* Right Column: Personal details + Security */}
        <div className="lg:col-span-8 rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 space-y-5">
          {/* Personal details */}
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 mb-3">
              Personal details
            </h2>
            <form
              onSubmit={handleSavePersonal}
              className="rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    First name
                  </label>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Enter first name"
                    required
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Last name
                  </label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Enter last name"
                    required
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Email address
                  </label>
                  <input
                    type="email"
                    value={adminProfile.email || adminUser.email || ''}
                    readOnly
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50/70 border border-slate-200 rounded-xl text-slate-700 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Phone Number
                  </label>
                  <div className="flex items-stretch border border-slate-200 rounded-xl overflow-hidden bg-white focus-within:border-[#33A7F5] focus-within:ring-2 focus-within:ring-[#33A7F5]/15">
                    <select
                      value={phoneCode}
                      onChange={(e) => setPhoneCode(e.target.value)}
                      aria-label="Phone country code"
                      className="px-3 py-2.5 text-xs sm:text-sm text-slate-700 bg-white border-r border-slate-200 focus:outline-none cursor-pointer"
                    >
                      {PHONE_CODES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="Enter phone number"
                      className="flex-1 px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none min-w-0"
                    />
                  </div>
                </div>
              </div>

              {personalError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {personalError}
                </div>
              )}
              {personalNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                  {personalNotice}
                </div>
              )}

              {isPersonalDirty && (
                <div>
                  <button
                    type="submit"
                    disabled={personalBusy}
                    className="px-4 py-2 rounded-xl border border-[#33A7F5] bg-white hover:bg-[#F0F9FF] text-[#33A7F5] text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {personalBusy ? 'Saving...' : 'Save details'}
                  </button>
                </div>
              )}
            </form>
          </div>

          {/* Security */}
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 mb-3">Security</h2>
            <form
              onSubmit={handleChangePassword}
              className="rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-4"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900">Password</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {adminProfile.passwordUpdatedAt
                    ? `Last updated ${adminProfile.passwordUpdatedAt}`
                    : 'Not updated yet'}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Current Password
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  autoComplete="current-password"
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    autoComplete="new-password"
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15"
                  />
                </div>
              </div>

              {pwdError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                  {pwdError}
                </div>
              )}
              {pwdNotice && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
                  {pwdNotice}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={pwdBusy}
                  className="px-4 py-2 rounded-xl border border-[#33A7F5] bg-white hover:bg-[#F0F9FF] text-[#33A7F5] text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  {pwdBusy ? 'Updating...' : 'Change password'}
                </button>
                {!hasPasswordProvider && (
                  <button
                    type="button"
                    disabled={pwdBusy}
                    onClick={() => void handleSendPasswordReset()}
                    className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    Send password setup email
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
