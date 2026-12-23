import { useEffect } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { evaluateRouteAccess } from '../auth/authState.js';

export function ProtectedRoute({ route, onNavigate, children }) {
  const { status, user } = useAuth();
  const access = evaluateRouteAccess({ route, status, user });

  useEffect(() => {
    if (!access.allowed && !access.waiting && access.redirectTo && access.redirectTo !== route) {
      onNavigate(access.redirectTo);
    }
  }, [access.allowed, access.waiting, access.redirectTo, route, onNavigate]);

  if (access.waiting) {
    return <p className="p-6 text-sm text-slate-500">Checking session...</p>;
  }

  if (!access.allowed) {
    if (access.reason === 'FORBIDDEN') {
      return (
        <div className="mx-auto mt-10 max-w-md rounded-lg border border-red-200 bg-red-50 p-6 text-red-800">
          <h2 className="text-lg font-semibold">Access Denied</h2>
          <p className="mt-1 text-sm">Administrator privileges are required for this page.</p>
        </div>
      );
    }
    return null;
  }

  return children;
}
