import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AdminConsole } from './components/AdminConsole.tsx';
import { AuthView } from './components/AuthView.tsx';
import { CustomerWorkspace } from './components/CustomerWorkspace.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import type { UserProfile } from './domain/types.ts';
import { auth } from './lib/firebase.ts';
import { checkIsAdmin, ensureUserProfile } from './services/paysplitService.ts';

type ViewMode = 'landing' | 'auth' | 'app' | 'admin';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authMode, setAuthMode] = useState<'customer' | 'admin'>('customer');
  const [viewMode, setViewMode] = useState<ViewMode>('landing');
  const [initError, setInitError] = useState('');

  const hydrateUser = useCallback(async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      setProfile(null);
      setIsAdmin(false);
      setAuthReady(true);
      return;
    }

    if (!firebaseUser.emailVerified) {
      setProfile(null);
      setIsAdmin(false);
      setAuthReady(true);
      setViewMode('auth');
      return;
    }

    try {
      const [userProfile, adminFlag] = await Promise.all([
        ensureUserProfile(firebaseUser),
        checkIsAdmin(firebaseUser),
      ]);
      setProfile(userProfile);
      setIsAdmin(adminFlag);
      setViewMode((prev) => {
        if (authMode === 'admin' && adminFlag) return 'admin';
        if (prev === 'landing' || prev === 'auth') return authMode === 'admin' && adminFlag ? 'admin' : 'app';
        return prev;
      });
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Unable to load user profile.');
    } finally {
      setAuthReady(true);
    }
  }, [authMode]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      void hydrateUser(u);
    });
    return unsub;
  }, [hydrateUser]);

  async function handleRefreshAuth() {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await hydrateUser(auth.currentUser);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading PaySplit...</div>
      </div>
    );
  }

  if (initError) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6">
          <h2 className="text-base font-bold text-slate-900">Session Initialization Error</h2>
          <p className="mt-2 text-xs text-red-700 font-mono-tabular break-words">{initError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 px-4 py-2 text-xs font-semibold bg-[#38A5F4] text-white rounded-lg cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {viewMode === 'landing' && !user && (
        <LandingPage
          onGetStarted={() => {
            setAuthMode('customer');
            setViewMode('auth');
          }}
          onSignIn={() => {
            setAuthMode('customer');
            setViewMode('auth');
          }}
          onAdminPortal={() => {
            setAuthMode('admin');
            setViewMode('auth');
          }}
        />
      )}

      {((viewMode === 'auth' && !user) || (user && !user.emailVerified)) && (
        <AuthView
          mode={authMode}
          unverifiedUser={user && !user.emailVerified ? user : null}
          onBackToLanding={() => setViewMode('landing')}
          onRefreshAuth={handleRefreshAuth}
          onSwitchMode={(m) => setAuthMode(m)}
        />
      )}

      {user && user.emailVerified && profile && viewMode === 'admin' && isAdmin && (
        <AdminConsole
          adminUser={user}
          onSwitchToCustomer={() => setViewMode('app')}
        />
      )}

      {user && user.emailVerified && profile && viewMode === 'admin' && !isAdmin && (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Administrator Access Restricted</h2>
            <p className="text-sm text-slate-600">
              Customer accounts cannot access PaySplit administrative workflows.
            </p>
            <button
              type="button"
              onClick={() => setViewMode('app')}
              className="px-4 py-2 text-sm font-semibold bg-[#38A5F4] text-white rounded-lg cursor-pointer"
            >
              Go to Customer Dashboard
            </button>
          </div>
        </div>
      )}

      {user && user.emailVerified && profile && (viewMode === 'app' || viewMode === 'landing' || viewMode === 'auth') && (
        <CustomerWorkspace
          user={user}
          initialProfile={profile}
          isAdmin={isAdmin}
          onSwitchToAdmin={() => {
            if (isAdmin) setViewMode('admin');
          }}
        />
      )}
    </ErrorBoundary>
  );
}
