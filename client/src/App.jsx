import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './auth/AuthContext.jsx';
import { useAuth } from './auth/useAuth.js';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { NotificationBell } from './components/NotificationBell.jsx';
import { NotificationSettingsCard } from './components/NotificationSettingsCard.jsx';
import { PwaStatusBar } from './components/PwaStatusBar.jsx';
import { useConnectivity } from './pwa/useConnectivity.js';
import { usePwaInstall } from './pwa/usePwaInstall.js';
import { useServiceWorkerUpdate } from './pwa/useServiceWorkerUpdate.js';
import { AdminPage } from './pages/AdminPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { MatchCenterPage } from './pages/MatchCenterPage.jsx';
import { MatchDetailPage } from './pages/MatchDetailPage.jsx';
import { SignupPage } from './pages/SignupPage.jsx';
import {
  parseLocation,
  resolvePostAuthTarget,
  routeToPath,
} from './utils/routing.js';

function ProfilePage() {
  const { user, refreshUser, logoutAll } = useAuth();
  const [busyLogoutAll, setBusyLogoutAll] = useState(false);

  async function handleLogoutAll() {
    if (busyLogoutAll) return;
    setBusyLogoutAll(true);
    try {
      await logoutAll();
    } finally {
      setBusyLogoutAll(false);
    }
  }

  return (
    <div className="mx-auto mt-8 max-w-md px-4">
      <div className="kb-card p-6">
        <h1 className="font-display text-xl font-extrabold uppercase">
          Account Profile
        </h1>
        <dl className="mt-4 space-y-3 text-sm">
          <div className="border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2">
            <dt className="text-[11px] font-bold uppercase text-[#11150C]/70">
              Name
            </dt>
            <dd className="font-bold text-[#11150C]">{user?.name}</dd>
          </div>
          <div className="border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2">
            <dt className="text-[11px] font-bold uppercase text-[#11150C]/70">
              Email
            </dt>
            <dd className="font-bold text-[#11150C]">{user?.email}</dd>
          </div>
          <div className="border-2 border-[#11150C] bg-[#FFC700] px-3 py-2">
            <dt className="text-[11px] font-bold uppercase text-[#11150C]/70">
              Role
            </dt>
            <dd className="font-extrabold text-[#11150C]">{user?.role}</dd>
          </div>
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={refreshUser}
            className="kb-btn bg-white px-3 py-2 text-xs font-extrabold uppercase"
          >
            Refresh Session
          </button>
          <button
            type="button"
            disabled={busyLogoutAll}
            onClick={handleLogoutAll}
            className="kb-btn bg-[#E63946] px-3 py-2 text-xs font-extrabold uppercase text-white disabled:opacity-50"
          >
            {busyLogoutAll ? 'Signing Out...' : 'Sign Out All Devices'}
          </button>
        </div>
      </div>
      <NotificationSettingsCard />
    </div>
  );
}

function AppShell() {
  const { isAuthenticated, isResolving, user, logout } = useAuth();
  const { isOnline, justReconnected } = useConnectivity();
  const {
    canInstall,
    showIosHelp,
    setShowIosHelp,
    triggerInstall,
  } = usePwaInstall();
  const {
    showUpdateBanner,
    applyUpdate,
    dismissUpdate,
  } = useServiceWorkerUpdate();
  const [locationState, setLocationState] = useState(() =>
    parseLocation(window.location.pathname, window.location.search)
  );
  const [pendingRedirect, setPendingRedirect] = useState(null);

  useEffect(() => {
    function handlePopState() {
      setLocationState(
        parseLocation(window.location.pathname, window.location.search)
      );
    }
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((route, matchId = null, tab = null) => {
    const targetPath = routeToPath(route, matchId, tab);
    if (`${window.location.pathname}${window.location.search}` !== targetPath) {
      window.history.pushState(null, '', targetPath);
    }
    setLocationState({ route, matchId, tab });
  }, []);

  const handleRequireAuth = useCallback(
    (authRoute, returnTarget) => {
      setPendingRedirect(returnTarget);
      navigate(authRoute);
    },
    [navigate]
  );

  const handleAuthSuccess = useCallback(() => {
    const target = resolvePostAuthTarget(pendingRedirect);
    setPendingRedirect(null);
    navigate(target.route, target.matchId, target.tab);
  }, [pendingRedirect, navigate]);

  async function handleLogout() {
    setPendingRedirect(null);
    await logout();
    navigate('matches');
  }

  const { route, matchId, tab } = locationState;

  return (
    <div className="min-h-screen text-[#11150C]">
      <header className="border-b-[3px] border-[#11150C] bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate('matches')}
            className="flex items-center gap-2 text-left"
          >
            <span className="border-2 border-[#11150C] bg-[#1FAE54] px-2 py-0.5 font-display text-sm font-extrabold text-white">
              KB
            </span>
            <span className="font-display text-lg font-extrabold tracking-tight text-[#11150C]">
              KRIKBUZZ LIVE
            </span>
          </button>

          <nav className="flex flex-wrap items-center gap-2 text-xs font-bold sm:gap-3 sm:text-sm">
            {canInstall && (
              <button
                type="button"
                onClick={triggerInstall}
                className="kb-btn bg-[#FFC700] px-3 py-1.5 text-[#11150C]"
              >
                Install App
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('matches')}
              className="kb-btn bg-[#FFF7DB] px-3 py-1.5"
            >
              Matches
            </button>
            {isResolving ? (
              <span className="border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-1.5 text-xs font-bold uppercase">
                Checking session...
              </span>
            ) : isAuthenticated ? (
              <>
                <NotificationBell
                  onNavigateMatch={(id) => navigate('matchDetail', id)}
                />
                <button
                  type="button"
                  onClick={() => navigate('profile')}
                  className="kb-btn bg-white px-3 py-1.5"
                >
                  {user?.name} ({user?.role})
                </button>
                {user?.role === 'ADMIN' && (
                  <button
                    type="button"
                    onClick={() => navigate('admin')}
                    className="kb-btn bg-[#FFC700] px-3 py-1.5"
                  >
                    Admin
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="kb-btn bg-[#11150C] px-3 py-1.5 text-[#FFF7DB]"
                >
                  Logout
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPendingRedirect(null);
                    navigate('login');
                  }}
                  className="kb-btn bg-white px-3 py-1.5"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingRedirect(null);
                    navigate('signup');
                  }}
                  className="kb-btn bg-[#1FAE54] px-3 py-1.5 text-white"
                >
                  Sign Up
                </button>
              </>
            )}
          </nav>
        </div>
      </header>

      <PwaStatusBar
        isOnline={isOnline}
        justReconnected={justReconnected}
        showUpdateBanner={showUpdateBanner}
        onApplyUpdate={applyUpdate}
        onDismissUpdate={dismissUpdate}
        showIosHelp={showIosHelp}
        onCloseIosHelp={() => setShowIosHelp(false)}
      />

      <main className="pb-12">
        {route === 'matches' && (
          <MatchCenterPage onSelectMatch={(id) => navigate('matchDetail', id)} />
        )}
        {route === 'matchDetail' && (
          <MatchDetailPage
            key={matchId}
            matchId={matchId}
            initialTab={tab}
            onNavigate={navigate}
            onRequireAuth={handleRequireAuth}
          />
        )}
        {route === 'login' && (
          <ProtectedRoute route="login" onNavigate={navigate}>
            <LoginPage
              onNavigate={navigate}
              onAuthSuccess={handleAuthSuccess}
            />
          </ProtectedRoute>
        )}
        {route === 'signup' && (
          <ProtectedRoute route="signup" onNavigate={navigate}>
            <SignupPage
              onNavigate={navigate}
              onAuthSuccess={handleAuthSuccess}
            />
          </ProtectedRoute>
        )}
        {route === 'profile' && (
          <ProtectedRoute
            route="profile"
            onNavigate={navigate}
            onRequireAuth={handleRequireAuth}
          >
            <ProfilePage />
          </ProtectedRoute>
        )}
        {route === 'admin' && (
          <ProtectedRoute
            route="admin"
            onNavigate={navigate}
            onRequireAuth={handleRequireAuth}
          >
            <AdminPage />
          </ProtectedRoute>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
