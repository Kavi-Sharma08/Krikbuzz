import { useEffect } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { evaluateRouteAccess } from '../auth/authState.js';

export function ProtectedRoute({ route, onNavigate, onRequireAuth, children }) {
  const { status, user } = useAuth();
  const access = evaluateRouteAccess({ route, status, user });

  useEffect(() => {
    if (
      !access.allowed &&
      !access.waiting &&
      access.redirectTo &&
      access.redirectTo !== route
    ) {
      if (access.redirectTo === 'login' && onRequireAuth) {
        onRequireAuth('login', { route });
      } else {
        onNavigate(access.redirectTo);
      }
    }
  }, [access.allowed, access.waiting, access.redirectTo, route, onNavigate, onRequireAuth]);

  if (access.waiting) {
    return (
      <div className="mx-auto mt-10 max-w-md px-4">
        <div className="kb-card p-6 text-center">
          <p className="font-display text-sm font-extrabold uppercase tracking-wide text-[#11150C]">
            Checking session...
          </p>
        </div>
      </div>
    );
  }

  if (!access.allowed) {
    if (access.reason === 'FORBIDDEN') {
      return (
        <div className="mx-auto mt-10 max-w-md px-4">
          <div className="kb-card bg-[#E63946] p-6 text-white">
            <h2 className="font-display text-lg font-extrabold uppercase">
              Access Denied
            </h2>
            <p className="mt-1 text-sm font-medium">
              Administrator privileges are required for this page.
            </p>
          </div>
        </div>
      );
    }
    return null;
  }

  return children;
}
