const FEATURE_COPY = {
  predictions: {
    title: 'Sign in to predict this over',
    description:
      'Create a free fan account or sign in to submit over-by-over run predictions and earn leaderboard points.',
  },
  leaderboard: {
    title: 'Sign in to view your prediction standing',
    description:
      'Sign in to track your personal prediction history and see where you rank among fans.',
  },
  chat: {
    title: 'Sign in to join the live fan chat',
    description:
      'Sign in or create an account to send messages and react to live deliveries with other fans.',
  },
};

export function LoginPromptCard({
  feature,
  onSignIn,
  onCreateAccount,
  onContinueBrowsing,
}) {
  const copy = FEATURE_COPY[feature] || FEATURE_COPY.predictions;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs">
      <div className="mx-auto max-w-md space-y-3">
        <span className="inline-block rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
          Fan Account Required
        </span>
        <h2 className="text-lg font-bold text-slate-900">{copy.title}</h2>
        <p className="text-sm text-slate-600">{copy.description}</p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onSignIn}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={onCreateAccount}
            className="rounded-lg border border-emerald-600 bg-white px-4 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50"
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={onContinueBrowsing}
            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
          >
            Continue Browsing
          </button>
        </div>
      </div>
    </section>
  );
}
