import { useState } from 'react';
import { useAuth } from '../auth/useAuth.js';

export function LoginPage({ onNavigate, onAuthSuccess }) {
  const { login, sessionExpired } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login({ email, password });
      if (onAuthSuccess) {
        onAuthSuccess();
      } else {
        onNavigate('matches');
      }
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto mt-10 max-w-md px-4">
      <div className="kb-card p-6">
        <h1 className="font-display text-xl font-extrabold uppercase text-[#11150C]">
          Sign in to Krikbuzz Live
        </h1>
        {sessionExpired && (
          <p className="mt-3 border-2 border-[#11150C] bg-[#FFC700] px-3 py-2 text-sm font-bold text-[#11150C]">
            Your session expired or was revoked. Please sign in again.
          </p>
        )}
        {error && (
          <p className="mt-3 border-2 border-[#11150C] bg-[#E63946] px-3 py-2 text-sm font-bold text-white">
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-extrabold uppercase tracking-wider text-[#11150C]">
              Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="kb-input mt-1 w-full px-3 py-2 text-sm font-medium"
            />
          </div>
          <div>
            <label className="block text-xs font-extrabold uppercase tracking-wider text-[#11150C]">
              Password
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="kb-input mt-1 w-full px-3 py-2 text-sm font-medium"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="kb-btn w-full bg-[#1FAE54] px-4 py-2.5 text-sm font-extrabold uppercase text-white disabled:opacity-50"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm font-medium text-[#11150C]/80">
          Need an account?{' '}
          <button
            type="button"
            onClick={() => onNavigate('signup')}
            className="font-extrabold text-[#11150C] underline"
          >
            Create one
          </button>
        </p>
      </div>
    </div>
  );
}
