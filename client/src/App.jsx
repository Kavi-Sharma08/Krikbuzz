import { useState } from 'react';
import { AuthProvider } from './auth/AuthContext.jsx';
import { useAuth } from './auth/useAuth.js';
import { ProtectedRoute } from './components/ProtectedRoute.jsx';
import { AdminPage } from './pages/AdminPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { MatchCenterPage } from './pages/MatchCenterPage.jsx';
import { SignupPage } from './pages/SignupPage.jsx';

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
  const [route, setRoute] = useState('matches');

  async function handleLogout() {
    await logout();
    setRoute('login');
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
          <button
            type="button"
            onClick={() => setRoute('matches')}
            className="text-lg font-bold text-emerald-700"
          >
            Krikbuzz Live
          </button>
          <nav className="flex items-center gap-4 text-sm">
            <button type="button" onClick={() => setRoute('matches')} className="hover:underline">
              Matches
            </button>
            {isAuthenticated ? (
              <>
                <button type="button" onClick={() => setRoute('profile')} className="hover:underline">
                  {user?.name} ({user?.role})
                </button>
                {user?.role === 'ADMIN' && (
                  <button type="button" onClick={() => setRoute('admin')} className="hover:underline">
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
                <button type="button" onClick={() => setRoute('login')} className="hover:underline">
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => setRoute('signup')}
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
        {route === 'matches' && <MatchCenterPage />}
        {route === 'login' && (
          <ProtectedRoute route="login" onNavigate={setRoute}>
            <LoginPage onNavigate={setRoute} />
          </ProtectedRoute>
        )}
        {route === 'signup' && (
          <ProtectedRoute route="signup" onNavigate={setRoute}>
            <SignupPage onNavigate={setRoute} />
          </ProtectedRoute>
        )}
        {route === 'profile' && (
          <ProtectedRoute route="profile" onNavigate={setRoute}>
            <ProfilePage />
          </ProtectedRoute>
        )}
        {route === 'admin' && (
          <ProtectedRoute route="admin" onNavigate={setRoute}>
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
