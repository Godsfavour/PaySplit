import { useState } from 'react';
import { ArrowLeft, MailCheck, Shield } from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  loginWithEmail,
  registerWithEmail,
  requestPasswordReset,
  resendVerificationEmail,
  signInWithGoogle,
} from '../lib/firebase.ts';
import { PaysplitLogo } from './PaysplitLogo.tsx';

interface AuthViewProps {
  mode: 'customer' | 'admin';
  unverifiedUser: User | null;
  onBackToLanding: () => void;
  onRefreshAuth: () => Promise<void>;
  onSwitchMode: (mode: 'customer' | 'admin') => void;
}

type AuthTab = 'login' | 'register' | 'forgot';

export function AuthView({
  mode,
  unverifiedUser,
  onBackToLanding,
  onRefreshAuth,
  onSwitchMode,
}: AuthViewProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function handleGoogleAuth() {
    setError('');
    setNotice('');
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    if (tab === 'forgot') {
      if (!email.trim()) {
        setError('Enter your registered email address.');
        return;
      }
      setLoading(true);
      try {
        await requestPasswordReset(email.trim());
        setNotice('Password reset instructions have been sent to your email address.');
      } catch (err) {
        setError(formatAuthError(err));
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
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Password and confirm password do not match.');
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
        setNotice('Account created. Check your inbox to verify your email before continuing.');
      } catch (err) {
        setError(formatAuthError(err));
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      await loginWithEmail(email.trim(), password);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  function formatAuthError(err: unknown): string {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('auth/operation-not-allowed')) {
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication -> Sign-in method). Use Google Sign-In below or enable Email/Password in Firebase Console.';
    }
    if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
      return 'Invalid email address or password.';
    }
    if (msg.includes('auth/email-already-in-use')) {
      return 'An account with this email already exists.';
    }
    return msg;
  }

  if (unverifiedUser) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8">
          <div className="w-11 h-11 rounded-xl bg-sky-50 text-[#38A5F4] flex items-center justify-center">
            <MailCheck className="w-5 h-5" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-slate-900">Verify your email address</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            We sent a verification link to <span className="font-medium text-slate-900">{unverifiedUser.email}</span>. Verify your email before onboarding or accessing financial accounts.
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
              onClick={onRefreshAuth}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] transition-colors cursor-pointer"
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
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col justify-center py-12 px-6">
      <div className="max-w-md w-full mx-auto">
        <button
          type="button"
          onClick={onBackToLanding}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to PaySplit
        </button>

        <div className="bg-white border border-slate-200 rounded-2xl p-8">
          <div className="flex items-center justify-between gap-4">
            <div>
              <PaysplitLogo darkText />
              <div className="mt-3 text-lg font-bold text-slate-900 font-display">
                {mode === 'admin' ? 'Admin Portal' : 'Customer Portal'}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {mode === 'admin'
                  ? 'Restricted operations & compliance workspace'
                  : 'Automated salary allocation for Nigeria'}
              </p>
            </div>
            {mode === 'admin' && <Shield className="w-5 h-5 text-[#38A5F4]" />}
          </div>

          {mode === 'customer' && (
            <div className="mt-6 grid grid-cols-2 p-1 bg-slate-100 rounded-lg text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError('');
                }}
                className={`py-2 rounded-md transition-colors cursor-pointer ${
                  tab === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('register');
                  setError('');
                }}
                className={`py-2 rounded-md transition-colors cursor-pointer ${
                  tab === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {error && (
            <div className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed">
              {error}
            </div>
          )}
          {notice && (
            <div className="mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed">
              {notice}
            </div>
          )}

          <div className="mt-6">
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleAuth}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60 cursor-pointer"
            >
              {mode === 'admin' ? 'Continue with Authorized Google Account' : 'Continue with Google'}
            </button>
          </div>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-xs text-slate-400">or use email</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {tab === 'register' && mode === 'customer' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="first-name" className="block text-xs font-medium text-slate-700 mb-1">
                    First Name
                  </label>
                  <input
                    id="first-name"
                    type="text"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38A5F4]"
                  />
                </div>
                <div>
                  <label htmlFor="last-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Last Name
                  </label>
                  <input
                    id="last-name"
                    type="text"
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38A5F4]"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.ng"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38A5F4]"
              />
            </div>

            {tab !== 'forgot' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38A5F4]"
                />
              </div>
            )}

            {tab === 'register' && mode === 'customer' && (
              <div>
                <label htmlFor="auth-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                  Confirm Password
                </label>
                <input
                  id="auth-confirm"
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38A5F4]"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg hover:bg-[#2295E8] transition-colors disabled:opacity-60 cursor-pointer"
            >
              {loading
                ? 'Processing...'
                : tab === 'forgot'
                  ? 'Send Password Reset Link'
                  : tab === 'register'
                    ? 'Register & Send Verification'
                    : mode === 'admin'
                      ? 'Sign In to Admin Console'
                      : 'Sign In'}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between text-xs text-slate-500">
            {tab !== 'forgot' ? (
              <button
                type="button"
                onClick={() => {
                  setTab('forgot');
                  setError('');
                }}
                className="hover:text-slate-900 cursor-pointer"
              >
                Forgot password?
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTab('login');
                  setError('');
                }}
                className="hover:text-slate-900 cursor-pointer"
              >
                Back to sign in
              </button>
            )}

            <button
              type="button"
              onClick={() => onSwitchMode(mode === 'admin' ? 'customer' : 'admin')}
              className="hover:text-slate-900 cursor-pointer"
            >
              {mode === 'admin' ? 'Customer Sign In' : 'Admin Login'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
