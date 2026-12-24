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
    title: 'Sign in to join fan chat',
    description:
      'Sign in or create an account to send live chat messages with other fans.',
  },
  ask: {
    title: 'Sign in to Ask the Match',
    description:
      'Sign in or create an account to ask grounded questions about scores, batters, bowlers, and match events.',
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
    <section className="kb-card bg-white p-6 text-center">
      <div className="mx-auto max-w-md space-y-3">
        <span className="inline-block border-2 border-[#11150C] bg-[#FFC700] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#11150C]">
          Fan Account Required
        </span>
        <h2 className="font-display text-xl font-extrabold text-[#11150C]">
          {copy.title}
        </h2>
        <p className="text-sm font-medium text-[#11150C]/80">{copy.description}</p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={onSignIn}
            className="kb-btn bg-[#1FAE54] px-4 py-2 text-sm font-extrabold text-white"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={onCreateAccount}
            className="kb-btn bg-[#FFC700] px-4 py-2 text-sm font-extrabold text-[#11150C]"
          >
            Create Account
          </button>
          <button
            type="button"
            onClick={onContinueBrowsing}
            className="kb-btn bg-white px-3 py-2 text-sm font-bold text-[#11150C]"
          >
            Continue Browsing
          </button>
        </div>
      </div>
    </section>
  );
}
