import { useEffect } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { evaluateRouteAccess } from '../auth/authState.js';

export function ProtectedRoute({ route, onNavigate, children }) {
  const { status, user } = useAuth();
  const access = evaluateRouteAccess({ route, status, user });

  useEffect(() => {
    if (
      !access.allowed &&
      !access.waiting &&
      access.redirectTo &&
      access.redirectTo !== route
    ) {
      onNavigate(access.redirectTo);
    }
  }, [access.allowed, access.waiting, access.redirectTo, route, onNavigate]);

  if (access.waiting) {
    return <p className="p-6 text-sm font-bold">Checking session...</p>;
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
