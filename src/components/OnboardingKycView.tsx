import { useState } from 'react';
import { CheckCircle2, Fingerprint, Landmark, ShieldCheck } from 'lucide-react';
import type { KycVerification, SalaryAccount, UserProfile } from '../domain/types.ts';
import {
  provisionSalaryAccount,
  submitKycVerification,
  updateUserProfile,
} from '../services/paysplitService.ts';

interface OnboardingKycViewProps {
  profile: UserProfile;
  kyc: KycVerification | null;
  salaryAccount: SalaryAccount | null;
  onRefresh: () => Promise<void>;
  onSkipToWorkspace: () => void;
}

export function OnboardingKycView({
  profile,
  kyc,
  salaryAccount,
  onRefresh,
  onSkipToWorkspace,
}: OnboardingKycViewProps) {
  const [country, setCountry] = useState(profile.country || 'Nigeria');
  const [phone, setPhone] = useState(profile.phone || '');
  const [expectedSalaryDate, setExpectedSalaryDate] = useState(profile.expectedSalaryDate || '25');
  const [idType, setIdType] = useState<'BVN' | 'NIN'>(kyc?.idType ?? 'BVN');
  const [identifier, setIdentifier] = useState('');
  const [livenessConfirmed, setLivenessConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function handleVerifyIdentity(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      await updateUserProfile(profile.uid, {
        country,
        phone: phone.trim(),
        expectedSalaryDate: expectedSalaryDate.trim(),
      });
      const res = await submitKycVerification(profile.uid, {
        idType,
        identifier,
        livenessConfirmed,
        fullName: `${profile.firstName} ${profile.lastName}`,
      });
      setIdentifier('');
      setSuccess(
        res.status === 'Approved'
          ? `Identity approved via ${res.provider === 'dojah_sandbox' ? 'Dojah Sandbox' : 'Dojah Assessment Sandbox'}.`
          : `KYC status updated to ${res.status}.`,
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete verification.');
    } finally {
      setLoading(false);
    }
  }

  async function handleProvisionAccount() {
    setError('');
    setSuccess('');
    setLoading(true);
    try {
      const acct = await provisionSalaryAccount(profile.uid, profile);
      setSuccess(
        acct.provisioningStatus === 'Provisioned'
          ? 'Paystack Dedicated Virtual Account provisioned.'
          : 'Assessment Demo Salary Account provisioned (clearly labelled for assessment mode).',
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Account provisioning failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Onboarding & Identity Verification</h2>
          <p className="mt-1 text-sm text-slate-600">
            Verify your Nigerian BVN or NIN to unlock your dedicated salary collection account and automated transfers. You may also configure Wallets and Split Rules at any time.
          </p>
        </div>
        <div className="text-sm font-medium text-slate-700 whitespace-nowrap shrink-0">
          KYC Status:{' '}
          <span
            className={
              profile.kycStatus === 'Approved'
                ? 'text-[#16A34A] font-semibold'
                : profile.kycStatus === 'Rejected'
                  ? 'text-[#DC2626] font-semibold'
                  : 'text-[#D97706] font-semibold'
            }
          >
            {profile.kycStatus}
          </span>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">{error}</div>
      )}
      {success && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {success}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Step 1: Identity & Liveness */}
        <form onSubmit={handleVerifyIdentity} className="lg:col-span-7 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Fingerprint className="w-4 h-4 text-[#38A5F4]" />
            <span>Step 1 · Nigerian KYC (BVN / NIN) & Liveness</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="kyc-country" className="block text-xs font-medium text-slate-700 mb-1">
                Country
              </label>
              <select
                id="kyc-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="Nigeria">Nigeria (NGN)</option>
              </select>
            </div>
            <div>
              <label htmlFor="kyc-phone" className="block text-xs font-medium text-slate-700 mb-1">
                Phone Number
              </label>
              <input
                id="kyc-phone"
                type="tel"
                required
                placeholder="+234 800 000 0000"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="kyc-type" className="block text-xs font-medium text-slate-700 mb-1">
                ID Document
              </label>
              <select
                id="kyc-type"
                value={idType}
                onChange={(e) => setIdType(e.target.value as 'BVN' | 'NIN')}
                disabled={profile.kycStatus === 'Approved'}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white disabled:bg-slate-50"
              >
                <option value="BVN">BVN (Bank Verification)</option>
                <option value="NIN">NIN (National Identity)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="kyc-number" className="block text-xs font-medium text-slate-700 mb-1">
                11-Digit {idType} {kyc?.maskedIdentifier ? `(Stored: ${kyc.maskedIdentifier})` : ''}
              </label>
              <input
                id="kyc-number"
                type="password"
                inputMode="numeric"
                maxLength={11}
                placeholder={profile.kycStatus === 'Approved' ? kyc?.maskedIdentifier : 'Enter 11 digits (never logged)'}
                disabled={profile.kycStatus === 'Approved'}
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value.replace(/\D/g, '').slice(0, 11))}
                className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-200 rounded-lg disabled:bg-slate-50"
              />
            </div>
          </div>

          <div>
            <label htmlFor="salary-day" className="block text-xs font-medium text-slate-700 mb-1">
              Expected Monthly Salary Day (Informational only)
            </label>
            <input
              id="salary-day"
              type="text"
              value={expectedSalaryDate}
              onChange={(e) => setExpectedSalaryDate(e.target.value)}
              placeholder="e.g. 25"
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          {profile.kycStatus !== 'Approved' && (
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={livenessConfirmed}
                onChange={(e) => setLivenessConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-[#38A5F4]"
              />
              <span>
                Complete Dojah Liveness Check: I confirm this verification is submitted with live biometric consent for {profile.firstName} {profile.lastName}.
              </span>
            </label>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-2">
            {profile.kycStatus !== 'Approved' ? (
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2.5 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] transition-colors disabled:opacity-60 cursor-pointer"
              >
                {loading ? 'Verifying with Dojah...' : 'Verify Identity'}
              </button>
            ) : (
              <div className="inline-flex items-center gap-2 text-sm font-medium text-[#16A34A]">
                <CheckCircle2 className="w-4 h-4" />
                Identity Verified ({kyc?.idType} · {kyc?.maskedIdentifier})
              </div>
            )}

            <button
              type="button"
              onClick={onSkipToWorkspace}
              className="px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Configure Wallets & Rules First
            </button>
          </div>
        </form>

        {/* Step 2: Salary Collection Account Provisioning */}
        <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-slate-200 pt-6 lg:pt-0 lg:pl-8 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Landmark className="w-4 h-4 text-[#38A5F4]" />
            <span>Step 2 · Dedicated Salary Account</span>
          </div>

          {salaryAccount ? (
            <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="text-xs font-medium text-slate-500">
                Status: {salaryAccount.provisioningStatus} ({salaryAccount.provider === 'paystack_dva' ? 'Paystack DVA' : 'Assessment Demo Adapter'})
              </div>
              <div>
                <div className="text-xs text-slate-500">Bank Name</div>
                <div className="text-sm font-semibold text-slate-900">{salaryAccount.bankName}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Account Number</div>
                <div className="text-lg font-bold text-slate-900 font-mono-tabular">
                  {salaryAccount.accountNumber}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Account Name</div>
                <div className="text-sm font-medium text-slate-800">{salaryAccount.accountName}</div>
              </div>
            </div>
          ) : (
            <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <ShieldCheck className="w-4 h-4 text-[#38A5F4]" />
                <span>Ready once KYC is Approved</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                PaySplit provisions a Nigerian virtual salary account through Paystack DVA when test eligibility permits, or a clearly labelled Assessment Demo Virtual Account.
              </p>
              <button
                type="button"
                disabled={loading || profile.kycStatus !== 'Approved'}
                onClick={handleProvisionAccount}
                className="w-full py-2.5 px-4 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Provisioning...' : 'Provision Salary Account'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
