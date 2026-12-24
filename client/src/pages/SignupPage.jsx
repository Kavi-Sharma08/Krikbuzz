import { useState } from 'react';
import { useAuth } from '../auth/useAuth.js';

export function SignupPage({ onNavigate, onAuthSuccess }) {
  const { signup } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await signup({ name, email, password });
      if (onAuthSuccess) {
        onAuthSuccess();
      } else {
        onNavigate('matches');
      }
    } catch (err) {
      setError(err.message || 'Signup failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto mt-10 max-w-md px-4">
      <div className="kb-card p-6">
        <h1 className="font-display text-xl font-extrabold uppercase text-[#11150C]">
          Create a Fan Account
        </h1>
        {error && (
          <p
            role="alert"
            className="mt-3 border-2 border-[#11150C] bg-[#E63946] px-3 py-2 text-sm font-bold text-white"
          >
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="signup-name"
              className="block text-xs font-extrabold uppercase tracking-wider text-[#11150C]"
            >
              Name
            </label>
            <input
              id="signup-name"
              type="text"
              required
              autoComplete="name"
              minLength={2}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="kb-input mt-1 w-full px-3 py-2 text-sm font-medium"
            />
          </div>
          <div>
            <label
              htmlFor="signup-email"
              className="block text-xs font-extrabold uppercase tracking-wider text-[#11150C]"
            >
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="kb-input mt-1 w-full px-3 py-2 text-sm font-medium"
            />
          </div>
          <div>
            <label
              htmlFor="signup-password"
              className="block text-xs font-extrabold uppercase tracking-wider text-[#11150C]"
            >
              Password
            </label>
            <input
              id="signup-password"
              type="password"
              required
              autoComplete="new-password"
              minLength={8}
              maxLength={72}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="kb-input mt-1 w-full px-3 py-2 text-sm font-medium"
            />
            <p className="mt-1 text-xs font-medium text-[#11150C]/70">
              At least 8 characters with a letter and a number.
            </p>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="kb-btn w-full bg-[#FFC700] px-4 py-2.5 text-sm font-extrabold uppercase text-[#11150C] disabled:opacity-50"
          >
            {submitting ? 'Creating account...' : 'Sign Up'}
          </button>
        </form>
        <p className="mt-4 text-center text-sm font-medium text-[#11150C]/80">
          Already registered?{' '}
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="font-extrabold text-[#11150C] underline"
          >
            Sign in
          </button>
        </p>
      </div>
    </div>
  );
}
