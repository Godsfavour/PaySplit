import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, Globe, MailCheck, Star, X } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { UserProfile } from '../domain/types.ts';
import { validateStrongPassword } from '../domain/passwordPolicy.ts';
import {
  logOut,
  loginWithEmail,
  registerWithEmail,
  requestPasswordReset,
  resendVerificationEmail,
} from '../lib/firebase.ts';
import { PaysplitLogo } from './PaysplitLogo.tsx';

interface AuthViewProps {
  mode: 'customer' | 'admin';
  initialTab?: 'login' | 'register';
  unverifiedUser: User | null;
  welcomeProfile?: UserProfile | null;
  onBackToLanding: () => void;
  onRefreshAuth: () => Promise<boolean>;
  onGoToDashboard?: () => void;
  onContinueToKyc?: () => void;
}

type AuthTab = 'login' | 'register' | 'forgot';

const REGION_OPTIONS = ['United States', 'Nigeria', 'United Kingdom'] as const;

function AuthModalMark() {
  return (
    <img
      src="/assets/aistudio/darklogo_28d572be.png"
      alt="PaySplit"
      className="mx-auto h-8 w-8 object-contain shrink-0"
    />
  );
}

function WelcomeCheckBadge() {
  const rayAngles = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
  return (
    <div className="relative mx-auto flex h-24 w-full max-w-[300px] items-center justify-center overflow-hidden shrink-0">
      <svg
        viewBox="0 0 320 140"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <defs>
          <radialGradient id="welcomeBurstFade" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.65" />
            <stop offset="65%" stopColor="#F1F5F9" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g transform="translate(160 70)">
          {rayAngles.map((deg) => (
            <path
              key={deg}
              d="M0 0 L-13 -120 L13 -120 Z"
              fill="url(#welcomeBurstFade)"
              transform={`rotate(${deg})`}
            />
          ))}
        </g>
      </svg>

      <div
        className="relative z-10 flex h-[68px] w-[68px] items-center justify-center rounded-full shadow-[0_14px_32px_rgba(3,105,161,0.32)]"
        style={{
          background: 'linear-gradient(180deg, #03101B 0%, #094D7A 52%, #33A7F5 100%)',
        }}
      >
        <Check className="h-8 w-8 text-white" strokeWidth={3.2} />
      </div>
    </div>
  );
}

export function AuthView({
  mode,
  initialTab = 'login',
  unverifiedUser,
  welcomeProfile = null,
  onBackToLanding,
  onRefreshAuth,
  onGoToDashboard,
  onContinueToKyc,
}: AuthViewProps) {
  const [tab, setTab] = useState<AuthTab>(initialTab);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<(typeof REGION_OPTIONS)[number]>('United States');
  const [legalDoc, setLegalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [loading, setLoading] = useState(false);
  const [checkingVerify, setCheckingVerify] = useState(false);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setTab(initialTab);
    setError('');
    setNotice('');
  }, [initialTab]);

  // Lock page scroll while customer authentication modal is open
  useEffect(() => {
    if (mode !== 'customer') return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [mode]);

  // Poll Firebase Auth status gently while the customer is on the email verification screen
  useEffect(() => {
    if (mode !== 'customer' || !unverifiedUser || welcomeProfile) return;
    const timer = window.setInterval(() => {
      void onRefreshAuth();
    }, 4500);
    return () => window.clearInterval(timer);
  }, [mode, unverifiedUser, welcomeProfile, onRefreshAuth]);

  async function handleCloseCustomerModal() {
    if (welcomeProfile && onGoToDashboard) {
      onGoToDashboard();
      return;
    }
    if (unverifiedUser) {
      await logOut();
    }
    onBackToLanding();
  }

  useEffect(() => {
    if (mode !== 'customer') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void handleCloseCustomerModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  async function callAuthGuard(action: 'precheck' | 'fail' | 'success', targetEmail: string): Promise<string | null> {
    try {
      const res = await fetch('/api/auth/guard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, email: targetEmail }),
      });
      if (res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        return data.error || 'Too many failed attempts. Please wait before trying again.';
      }
    } catch {
      // Do not break auth flow if offline/transient error
    }
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (tab === 'forgot') {
      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        setError('Enter your registered email address.');
        return;
      }
      setLoading(true);
      try {
        const blockedMsg = await callAuthGuard('precheck', trimmedEmail);
        if (blockedMsg) {
          setError(blockedMsg);
          return;
        }
        await requestPasswordReset(trimmedEmail);
        setNotice('If an account exists for that email, password reset instructions have been sent.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('auth/too-many-requests')) {
          setError('Too many attempts. Please wait a moment before trying again.');
        } else if (msg.includes('auth/invalid-email')) {
          setError('Enter a valid email address.');
        } else {
          // Neutral anti-enumeration message when user record does not exist
          setNotice('If an account exists for that email, password reset instructions have been sent.');
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (tab === 'register') {
      if (!firstName.trim() || !lastName.trim()) {
        setError('First name and last name are required.');
        return;
      }
      if (!email.trim()) {
        setError('Email address is required.');
        return;
      }
      const passwordError = validateStrongPassword(password);
      if (passwordError) {
        setError(passwordError);
        return;
      }
      setLoading(true);
      try {
        await registerWithEmail({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          email: email.trim(),
          password,
        });
        setNotice('Verification link sent. Check your email inbox to continue.');
      } catch (err) {
        setError(formatAuthError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError('Email and password are required.');
      return;
    }

    setLoading(true);
    try {
      const blockedMsg = await callAuthGuard('precheck', trimmedEmail);
      if (blockedMsg) {
        setError(blockedMsg);
        return;
      }
      await loginWithEmail(trimmedEmail, password, rememberMe);
      void callAuthGuard('success', trimmedEmail);
    } catch (err) {
      const guardErr = await callAuthGuard('fail', trimmedEmail);
      setError(guardErr ?? formatAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  function formatAuthError(err: unknown): string {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('auth/operation-not-allowed')) {
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication -> Sign-in method).';
    }
    if (
      msg.includes('auth/invalid-credential') ||
      msg.includes('auth/wrong-password') ||
      msg.includes('auth/user-not-found')
    ) {
      return 'Invalid email address or password.';
    }
    if (msg.includes('auth/email-already-in-use')) {
      return 'An account with this email already exists. Sign in instead.';
    }
    if (msg.includes('auth/too-many-requests')) {
      return 'Too many attempts. Please wait a moment before trying again.';
    }
    return msg;
  }

  // Dedicated standalone /admin login page & verification screen
  if (mode === 'admin') {
    if (unverifiedUser) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8">
            <div className="w-11 h-11 rounded-xl bg-sky-50 text-[#33A7F5] flex items-center justify-center">
              <MailCheck className="w-5 h-5" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-slate-900">Verify your email address</h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              We sent a verification link to{' '}
              <span className="font-medium text-slate-900">{unverifiedUser.email}</span>. Verify your
              email before accessing administrative workflows.
            </p>

            {notice && (
              <div className="mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                {notice}
              </div>
            )}
            {error && (
              <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {error}
              </div>
            )}

            <div className="mt-6 space-y-3">
              <button
                type="button"
                onClick={() => void onRefreshAuth()}
                className="w-full py-2.5 px-4 text-sm font-semibold bg-[#33A7F5] text-white rounded-lg hover:bg-[#2295E8] transition-colors cursor-pointer"
              >
                I Have Verified My Email
              </button>
              <button
                type="button"
                onClick={async () => {
                  setError('');
                  try {
                    await resendVerificationEmail();
                    setNotice('Verification link re-sent.');
                  } catch (err) {
                    setError(formatAuthError(err));
                  }
                }}
                className="w-full py-2.5 px-4 text-sm font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Resend Verification Email
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="h-screen overflow-hidden bg-white flex flex-col">
        {/* Top Header */}
        <header className="w-full border-b border-slate-200/75 bg-white px-6 sm:px-10 py-4 flex items-center shrink-0">
          <button
            type="button"
            onClick={onBackToLanding}
            className="inline-flex items-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#33A7F5] rounded-md"
            aria-label="Paysplit Home"
          >
            <PaysplitLogo darkText />
          </button>
        </header>

        {/* Centered Unboxed Form */}
        <main className="flex-1 flex items-center justify-center px-6 py-4 overflow-hidden">
          <div className="w-full max-w-[380px]">
            <div className="text-center">
              <h1 className="text-[26px] sm:text-[28px] font-semibold text-slate-900 tracking-tight font-display">
                {tab === 'forgot' ? 'Reset password' : 'Welcome back!'}
              </h1>
              <p className="mt-1.5 text-[13px] text-slate-500">
                {tab === 'forgot'
                  ? 'Enter your email address to receive a password reset link'
                  : 'Please enter your details, to log in to your account'}
              </p>
            </div>

            {error && (
              <div className="mt-5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
                {error}
              </div>
            )}
            {notice && (
              <div className="mt-5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed">
                {notice}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-7">
              <div>
                <label htmlFor="admin-auth-email" className="block text-xs font-medium text-slate-800 mb-1.5">
                  Email
                </label>
                <input
                  id="admin-auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 transition-colors"
                />
              </div>

              {tab !== 'forgot' && (
                <div className="mt-4">
                  <label htmlFor="admin-auth-password" className="block text-xs font-medium text-slate-800 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="admin-auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••"
                      className="w-full pl-3.5 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {tab !== 'forgot' ? (
                <div className="mt-3.5 flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-[#33A7F5] focus:ring-[#33A7F5]"
                    />
                    <span>Remember for 30 days</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('forgot');
                      setError('');
                      setNotice('');
                    }}
                    className="text-xs font-medium text-[#33A7F5] hover:text-[#2295E8] transition-colors cursor-pointer"
                  >
                    Forgot password
                  </button>
                </div>
              ) : (
                <div className="mt-3.5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('login');
                      setError('');
                      setNotice('');
                    }}
                    className="text-xs font-medium text-[#33A7F5] hover:text-[#2295E8] transition-colors cursor-pointer"
                  >
                    Back to sign in
                  </button>
                </div>
              )}

              <div className="my-5 border-t border-slate-200/75" />

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
              >
                {loading
                  ? tab === 'forgot'
                    ? 'Sending...'
                    : 'Signing in...'
                  : 'Confirm'}
              </button>
            </form>
          </div>
        </main>

        {/* Bottom Footer */}
        <footer className="w-full border-t border-slate-200/75 bg-white px-6 sm:px-10 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-medium text-slate-900">Paysplit 2026</span>
            <button
              type="button"
              onClick={() => setLegalDoc('terms')}
              className="text-slate-400 underline underline-offset-2 hover:text-slate-700 transition-colors cursor-pointer"
            >
              Terms of Use
            </button>
            <button
              type="button"
              onClick={() => setLegalDoc('privacy')}
              className="text-slate-400 underline underline-offset-2 hover:text-slate-700 transition-colors cursor-pointer"
            >
              Privacy Policy
            </button>
          </div>

          <div className="flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-medium text-slate-900">English</span>
            <button
              type="button"
              onClick={() => {
                const currentIdx = REGION_OPTIONS.indexOf(selectedRegion);
                const nextIdx = (currentIdx + 1) % REGION_OPTIONS.length;
                setSelectedRegion(REGION_OPTIONS[nextIdx]);
              }}
              aria-label="Switch region"
              className="text-slate-400 underline underline-offset-2 hover:text-slate-700 transition-colors cursor-pointer"
            >
              {selectedRegion}
            </button>
          </div>
        </footer>

        {legalDoc && (
          <div
            className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-legal-modal-title"
            onClick={() => setLegalDoc(null)}
          >
            <div
              className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-100 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <h2 id="admin-legal-modal-title" className="text-base font-semibold text-slate-900">
                  {legalDoc === 'terms' ? 'Paysplit Terms of Use' : 'Paysplit Privacy Policy'}
                </h2>
                <button
                  type="button"
                  onClick={() => setLegalDoc(null)}
                  aria-label="Close legal dialog"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {legalDoc === 'terms'
                  ? 'Access to the Paysplit Administrative Console is restricted to authorized compliance, treasury, and engineering personnel. All administrative actions, KYC reviews, and ledger adjustments are logged for audit compliance.'
                  : 'Paysplit collects only necessary authentication telemetry and audit trail metadata to enforce role-based access control, safeguard customer financial records, and maintain regulatory compliance.'}
              </p>
              <button
                type="button"
                onClick={() => setLegalDoc(null)}
                className="w-full py-2.5 px-4 rounded-lg bg-[#33A7F5] hover:bg-[#2295E8] text-white text-xs font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Customer Authentication Modal Overlay layered over non-scrolling blurred LandingPage
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/55 backdrop-blur-md overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label={
        welcomeProfile
          ? 'Welcome to PaySplit'
          : unverifiedUser
            ? 'Please check your email'
            : tab === 'register'
              ? 'Create an account'
              : tab === 'forgot'
                ? 'Reset password'
                : 'Welcome back'
      }
      onClick={() => {
        if (!unverifiedUser && !welcomeProfile) {
          onBackToLanding();
        }
      }}
    >
      {/* Page 4: Welcome to PaySplit, {FirstName} */}
      {welcomeProfile ? (
        <div
          className="relative w-full max-w-[560px] h-[70vh] min-h-[460px] flex flex-col justify-between overflow-hidden rounded-[24px] bg-white px-6 py-5 sm:px-8 sm:py-7 shadow-[0_24px_64px_rgba(0,0,0,0.32)] border border-slate-100"
          onClick={(e) => e.stopPropagation()}
        >
          <div>
            <WelcomeCheckBadge />

            <div className="mt-2 text-center">
              <h1 className="text-[22px] sm:text-[24px] font-semibold text-slate-900 tracking-tight font-display">
                Welcome to PaySplit, {welcomeProfile.firstName || 'Customer'}
              </h1>
              <p className="mt-1.5 mx-auto max-w-[430px] text-[13px] text-slate-500 leading-relaxed">
                Your account and security credentials are confirmed. Let&apos;s personalise your profile and set up your salary partitions in under 3 minutes.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 my-auto py-3">
            <div className="rounded-xl border border-slate-200/90 bg-white p-4 text-left">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                <Star className="h-3 w-3 fill-slate-400 text-slate-400" />
                Step 1
              </span>
              <div className="mt-2.5 text-sm font-semibold text-slate-900">
                Profile &amp; Identity Verification
              </div>
              <div className="mt-1 text-xs text-slate-500">Biometric liveness</div>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-4 text-left">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-500">
                <Star className="h-3 w-3 fill-slate-400 text-slate-400" />
                Step 2
              </span>
              <div className="mt-2.5 text-sm font-semibold text-slate-900">
                Setup Checklist
              </div>
              <div className="mt-1 text-xs text-slate-500">Income, vaults &amp; rules</div>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4 shrink-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onGoToDashboard?.()}
                className="w-full py-2.5 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-medium text-slate-700 transition-colors cursor-pointer"
              >
                Go to Dashboard
              </button>
              <button
                type="button"
                onClick={() => onContinueToKyc?.()}
                className="w-full py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                Continue to KYC
              </button>
            </div>
          </div>
        </div>
      ) : unverifiedUser ? (
        /* Page 3: Please check your email */
        <div
          className="relative w-full max-w-[440px] h-[70vh] min-h-[460px] flex flex-col justify-between overflow-hidden rounded-[24px] bg-white px-6 py-5 sm:px-8 sm:py-7 shadow-[0_24px_64px_rgba(0,0,0,0.32)] border border-slate-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => void handleCloseCustomerModal()}
            aria-label="Close verification modal"
            className="absolute top-5 right-5 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="shrink-0">
            <AuthModalMark />
            <div className="mt-3 text-center">
              <h1 className="text-[22px] sm:text-2xl font-semibold text-slate-900 tracking-tight font-display">
                Please check your email
              </h1>
              <p className="mt-1 text-[13px] text-slate-500">
                We&apos;ve sent a verification link to{' '}
                <span className="font-medium text-slate-700">{unverifiedUser.email}</span>
              </p>
            </div>
          </div>

          <div className="my-auto space-y-4">
            <div className="rounded-xl border border-[#DCEEFF] bg-[#F6FAFE] px-4 py-4 text-center">
              <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-[#E0F2FE] text-[#33A7F5]">
                <MailCheck className="h-4 w-4" />
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Open the verification email in your inbox and click the confirmation link, then select{' '}
                <span className="font-semibold text-slate-800">Verify email</span> below.
              </p>
            </div>

            {notice && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 text-center">
                {notice}
              </div>
            )}
            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 text-center">
                {error}
              </div>
            )}
          </div>

          <div className="border-t border-slate-100 pt-4 shrink-0">
            <div className="text-center text-xs text-slate-500 mb-3.5">
              Didn&apos;t get an email?{' '}
              <button
                type="button"
                disabled={resendingEmail}
                onClick={async () => {
                  setError('');
                  setNotice('');
                  setResendingEmail(true);
                  try {
                    await resendVerificationEmail();
                    setNotice(`Verification email re-sent to ${unverifiedUser.email}.`);
                  } catch (err) {
                    setError(formatAuthError(err));
                  } finally {
                    setResendingEmail(false);
                  }
                }}
                className="underline underline-offset-2 font-medium text-slate-700 hover:text-slate-900 disabled:opacity-60 cursor-pointer"
              >
                {resendingEmail ? 'Resending...' : 'Click to resend.'}
              </button>
            </div>

            <button
              type="button"
              disabled={checkingVerify}
              onClick={async () => {
                setError('');
                setNotice('');
                setCheckingVerify(true);
                try {
                  const verified = await onRefreshAuth();
                  if (!verified) {
                    setError(
                      'Email is not verified yet. Please click the verification link in your inbox, then click Verify email.',
                    );
                  }
                } catch (err) {
                  setError(formatAuthError(err));
                } finally {
                  setCheckingVerify(false);
                }
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
            >
              {checkingVerify ? 'Checking verification...' : 'Verify email'}
            </button>
          </div>
        </div>
      ) : (
        /* Page 1 (Welcome back!), Page 2 (Create an account), or Forgot Password */
        <div
          className="relative w-full max-w-[440px] h-[70vh] min-h-[460px] flex flex-col justify-between overflow-hidden rounded-[24px] bg-white px-6 py-5 sm:px-8 sm:py-7 shadow-[0_24px_64px_rgba(0,0,0,0.32)] border border-slate-100"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => void handleCloseCustomerModal()}
            aria-label="Close authentication modal"
            className="absolute top-5 right-5 w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="shrink-0">
            <AuthModalMark />

            <div className="mt-3 text-center">
              <h1 className="text-[22px] sm:text-2xl font-semibold text-slate-900 tracking-tight font-display">
                {tab === 'register'
                  ? 'Create an account'
                  : tab === 'forgot'
                    ? 'Reset password'
                    : 'Welcome back!'}
              </h1>
              <p className="mt-1 text-[13px] text-slate-500">
                {tab === 'register'
                  ? 'Enter your email to create account'
                  : tab === 'forgot'
                    ? 'Enter your email to receive a password reset link'
                    : 'Please enter your details, to log in to your account'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="flex-1 flex flex-col justify-between mt-4 min-h-0">
            <div className="my-auto space-y-3">
              {error && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 leading-snug">
                  {error}
                </div>
              )}
              {notice && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-snug">
                  {notice}
                </div>
              )}

              {tab === 'register' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="customer-first-name" className="block text-xs font-medium text-slate-800 mb-1">
                      First Name
                    </label>
                    <input
                      id="customer-first-name"
                      type="text"
                      required
                      autoComplete="given-name"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Enter first name"
                      className="w-full px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 transition-colors"
                    />
                  </div>
                  <div>
                    <label htmlFor="customer-last-name" className="block text-xs font-medium text-slate-800 mb-1">
                      Last Name
                    </label>
                    <input
                      id="customer-last-name"
                      type="text"
                      required
                      autoComplete="family-name"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Enter last name"
                      className="w-full px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 transition-colors"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="customer-auth-email" className="block text-xs font-medium text-slate-800 mb-1">
                  Email
                </label>
                <input
                  id="customer-auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 transition-colors"
                />
              </div>

              {tab !== 'forgot' && (
                <div>
                  <label htmlFor="customer-auth-password" className="block text-xs font-medium text-slate-800 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="customer-auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={tab === 'register' ? 8 : undefined}
                      autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tab === 'register' ? 'Create a password (min. 8 characters)' : '******'}
                      className="w-full pl-3.5 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#33A7F5] focus:ring-2 focus:ring-[#33A7F5]/15 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'login' && (
                <div className="flex items-center justify-between gap-3 pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-[#33A7F5] focus:ring-[#33A7F5]"
                    />
                    <span>Remember for 30 days</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('forgot');
                      setError('');
                      setNotice('');
                    }}
                    className="text-xs font-medium text-[#33A7F5] hover:text-[#2295E8] transition-colors cursor-pointer"
                  >
                    Forgot password
                  </button>
                </div>
              )}

              {tab === 'forgot' && (
                <div className="flex justify-end pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('login');
                      setError('');
                      setNotice('');
                    }}
                    className="text-xs font-medium text-[#33A7F5] hover:text-[#2295E8] transition-colors cursor-pointer"
                  >
                    Back to sign in
                  </button>
                </div>
              )}
            </div>

            <div className="border-t border-slate-100 pt-4 shrink-0">
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-[#33A7F5] hover:bg-[#2295E8] text-white text-sm font-medium transition-colors disabled:opacity-60 cursor-pointer"
              >
                {loading
                  ? tab === 'forgot'
                    ? 'Sending...'
                    : tab === 'register'
                      ? 'Creating account...'
                      : 'Signing in...'
                  : 'Confirm'}
              </button>

              <div className="mt-3.5 text-center text-xs text-slate-500">
                {tab === 'register' ? (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setTab('login');
                        setError('');
                        setNotice('');
                      }}
                      className="font-medium text-[#33A7F5] underline underline-offset-2 hover:text-[#2295E8] cursor-pointer"
                    >
                      Sign in
                    </button>
                  </>
                ) : (
                  <>
                    Don&apos;t have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setTab('register');
                        setError('');
                        setNotice('');
                      }}
                      className="font-medium text-[#33A7F5] underline underline-offset-2 hover:text-[#2295E8] cursor-pointer"
                    >
                      Create One
                    </button>
                  </>
                )}
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
