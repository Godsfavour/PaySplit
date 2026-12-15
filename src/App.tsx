import { useCallback, useEffect, useRef, useState } from 'react';
import { applyActionCode, onAuthStateChanged, type User } from 'firebase/auth';
import { AdminConsole } from './components/AdminConsole.tsx';
import { AuthView } from './components/AuthView.tsx';
import { CustomerWorkspace } from './components/CustomerWorkspace.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import type { UserProfile } from './domain/types.ts';
import { auth, logOut } from './lib/firebase.ts';
import { checkIsAdmin, ensureUserProfile } from './services/paysplitService.ts';

type ViewMode = 'landing' | 'auth' | 'app';

function isAdminPath(): boolean {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  return path === '/admin' || path.startsWith('/admin/');
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [onAdminRoute, setOnAdminRoute] = useState<boolean>(() => isAdminPath());
  const [viewMode, setViewMode] = useState<ViewMode>('landing');
  const [authModalTab, setAuthModalTab] = useState<'login' | 'register'>('login');
  const [showWelcomeModal, setShowWelcomeModal] = useState(false);
  const [workspaceInitialTab, setWorkspaceInitialTab] = useState<'dashboard' | 'onboarding'>('dashboard');
  const [initError, setInitError] = useState('');

  const wasUnverifiedRef = useRef(false);
  const verifiedViaLinkRef = useRef(false);

  const navigateTo = useCallback((path: '/' | '/admin') => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setOnAdminRoute(path === '/admin');
    if (path === '/') {
      setViewMode(auth.currentUser?.emailVerified ? 'app' : 'landing');
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setOnAdminRoute(isAdminPath());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const hydrateUser = useCallback(async (firebaseUser: User | null): Promise<boolean> => {
    if (!firebaseUser) {
      wasUnverifiedRef.current = false;
      verifiedViaLinkRef.current = false;
      setProfile(null);
      setIsAdmin(false);
      setShowWelcomeModal(false);
      setWorkspaceInitialTab('dashboard');
      setViewMode('landing');
      setAuthReady(true);
      return false;
    }

    if (!firebaseUser.emailVerified) {
      wasUnverifiedRef.current = true;
      setProfile(null);
      setIsAdmin(false);
      setShowWelcomeModal(false);
      setAuthReady(true);
      setViewMode('auth');
      return false;
    }

    try {
      await firebaseUser.getIdToken(true);
      const [userProfile, adminFlag] = await Promise.all([
        ensureUserProfile(firebaseUser),
        checkIsAdmin(firebaseUser),
      ]);
      setProfile(userProfile);
      setIsAdmin(adminFlag);
      if ((wasUnverifiedRef.current || verifiedViaLinkRef.current) && !isAdminPath()) {
        wasUnverifiedRef.current = false;
        verifiedViaLinkRef.current = false;
        setShowWelcomeModal(true);
      }
      setViewMode('app');
      return true;
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Unable to load user profile.');
      return false;
    } finally {
      setAuthReady(true);
    }
  }, []);

  // Process Firebase verifyEmail action links if the user is redirected back with ?mode=verifyEmail&oobCode=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const actionMode = params.get('mode');
    const oobCode = params.get('oobCode');
    if (actionMode === 'verifyEmail' && oobCode) {
      window.history.replaceState({}, '', window.location.pathname || '/');
      void (async () => {
        try {
          await applyActionCode(auth, oobCode);
          verifiedViaLinkRef.current = true;
          if (auth.currentUser) {
            await auth.currentUser.reload();
            await hydrateUser(auth.currentUser);
          }
        } catch {
          // Invalid or already-used action codes fall back cleanly to normal auth state
        }
      })();
    }
  }, [hydrateUser]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      void hydrateUser(u);
    });
    return unsub;
  }, [hydrateUser]);

  // Automatic idle session timeout (15 min on /admin, 30 min on customer workspace)
  useEffect(() => {
    if (!user || !user.emailVerified) return;

    const timeoutMs = onAdminRoute ? 15 * 60 * 1000 : 30 * 60 * 1000;
    let timerId: number | undefined;

    const resetTimer = () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        void logOut();
      }, timeoutMs);
    };

    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [user, onAdminRoute]);

  async function handleRefreshAuth(): Promise<boolean> {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updatedUser = auth.currentUser;
    setUser(updatedUser);
    return hydrateUser(updatedUser);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="text-sm font-medium text-slate-600">Loading Paysplit...</div>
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
            className="mt-4 px-4 py-2 text-xs font-semibold bg-[#33A7F5] text-white rounded-lg cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // Dedicated /admin route — isolated from customer portal and customer login UI
  if (onAdminRoute) {
    return (
      <ErrorBoundary>
        {(!user || !user.emailVerified) && (
          <AuthView
            mode="admin"
            unverifiedUser={user && !user.emailVerified ? user : null}
            onBackToLanding={() => navigateTo('/')}
            onRefreshAuth={handleRefreshAuth}
          />
        )}

        {user && user.emailVerified && profile && isAdmin && (
          <AdminConsole
            adminUser={user}
            adminProfile={profile}
            onRefreshProfile={async () => {
              await handleRefreshAuth();
            }}
            onSwitchToCustomer={() => navigateTo('/')}
          />
        )}

        {user && user.emailVerified && profile && !isAdmin && (
          <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
            <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center space-y-4">
              <h2 className="text-lg font-bold text-slate-900">Administrator Access Restricted</h2>
              <p className="text-sm text-slate-600">
                Customer accounts cannot access Paysplit administrative workflows.
              </p>
              <button
                type="button"
                onClick={() => navigateTo('/')}
                className="px-4 py-2 text-sm font-semibold bg-[#33A7F5] text-white rounded-lg cursor-pointer"
              >
                Go to Customer Dashboard
              </button>
            </div>
          </div>
        )}
      </ErrorBoundary>
    );
  }

  // Customer experience (/) — LandingPage stays mounted behind the blurred authentication & welcome modals
  const isCustomerSignedInVerified = Boolean(user && user.emailVerified && profile);
  const isCustomerModalOpen =
    (!isCustomerSignedInVerified && (viewMode === 'auth' || Boolean(user && !user.emailVerified))) ||
    (isCustomerSignedInVerified && showWelcomeModal);

  return (
    <ErrorBoundary>
      {(!isCustomerSignedInVerified || showWelcomeModal) && (
        <div
          className={isCustomerModalOpen ? 'h-screen overflow-hidden pointer-events-none select-none' : undefined}
          aria-hidden={isCustomerModalOpen}
        >
          <LandingPage
            onGetStarted={() => {
              setAuthModalTab('register');
              setViewMode('auth');
            }}
            onSignIn={() => {
              setAuthModalTab('login');
              setViewMode('auth');
            }}
          />
        </div>
      )}

      {isCustomerModalOpen && (
        <AuthView
          mode="customer"
          initialTab={authModalTab}
          unverifiedUser={user && !user.emailVerified ? user : null}
          welcomeProfile={showWelcomeModal ? profile : null}
          onBackToLanding={() => setViewMode('landing')}
          onRefreshAuth={handleRefreshAuth}
          onGoToDashboard={() => {
            setWorkspaceInitialTab('dashboard');
            setShowWelcomeModal(false);
          }}
          onContinueToKyc={() => {
            setWorkspaceInitialTab('onboarding');
            setShowWelcomeModal(false);
          }}
        />
      )}

      {user && user.emailVerified && profile && !showWelcomeModal && (
        <CustomerWorkspace
          user={user}
          initialProfile={profile}
          initialTab={workspaceInitialTab}
        />
      )}
    </ErrorBoundary>
  );
}
