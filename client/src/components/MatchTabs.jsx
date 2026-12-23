const MATCH_TABS = [
  { id: 'commentary', label: 'Commentary' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Chat & Ask' },
];

export function MatchTabs({ activeTab, onSelectTab }) {
  return (
    <nav
      aria-label="Match sections"
      className="flex gap-2 overflow-x-auto pb-1"
    >
      {MATCH_TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelectTab(tab.id)}
            className={`kb-btn shrink-0 px-4 py-2 text-xs font-extrabold uppercase tracking-wider sm:text-sm ${
              isActive
                ? 'bg-[#11150C] text-[#FFC700]'
                : 'bg-white text-[#11150C]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}
