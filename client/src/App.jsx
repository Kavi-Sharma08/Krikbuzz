import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './auth/AuthContext.jsx';
import { useAuth } from './auth/useAuth.js';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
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
  const { user, refreshUser } = useAuth();
  return (
    <div className="mx-auto mt-8 max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
      <h1 className="text-xl font-bold text-slate-900">Account Profile</h1>
      <dl className="mt-4 space-y-2 text-sm">
        <div>
          <dt className="text-slate-500">Name</dt>
          <dd className="font-medium text-slate-900">{user?.name}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Email</dt>
          <dd className="font-medium text-slate-900">{user?.email}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Role</dt>
          <dd className="font-medium text-slate-900">{user?.role}</dd>
        </div>
      </dl>
      <button
        type="button"
        onClick={refreshUser}
        className="mt-4 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        Refresh Session
      </button>
    </div>
  );
}

function AppShell() {
  const { isAuthenticated, user, logout } = useAuth();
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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <button
            type="button"
            onClick={() => navigate('matches')}
            className="text-lg font-bold text-emerald-700"
          >
            Krikbuzz Live
          </button>
          <nav className="flex items-center gap-4 text-sm">
            <button
              type="button"
              onClick={() => navigate('matches')}
              className="hover:underline"
            >
              Matches
            </button>
            {isAuthenticated ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate('profile')}
                  className="hover:underline"
                >
                  {user?.name} ({user?.role})
                </button>
                {user?.role === 'ADMIN' && (
                  <button
                    type="button"
                    onClick={() => navigate('admin')}
                    className="hover:underline"
                  >
                    Admin
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded bg-slate-100 px-3 py-1 font-medium text-slate-700 hover:bg-slate-200"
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
                  className="hover:underline"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPendingRedirect(null);
                    navigate('signup');
                  }}
                  className="rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700"
                >
                  Sign Up
                </button>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="pb-12">
        {route === 'matches' && (
          <MatchCenterPage onSelectMatch={(id) => navigate('matchDetail', id)} />
        )}
        {route === 'matchDetail' && (
          <MatchDetailPage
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
          <ProtectedRoute route="profile" onNavigate={navigate}>
            <ProfilePage />
          </ProtectedRoute>
        )}
        {route === 'admin' && (
          <ProtectedRoute route="admin" onNavigate={navigate}>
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
