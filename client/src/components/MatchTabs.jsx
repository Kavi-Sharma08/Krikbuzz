const MATCH_TABS = [
  { id: 'commentary', label: 'Commentary' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predictions', label: 'Predictions' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask the Match' },
];

export function MatchTabs({ activeTab, onSelectTab }) {
  function handleKeyDown(event, index) {
    let nextIndex = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % MATCH_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + MATCH_TABS.length) % MATCH_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = MATCH_TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = MATCH_TABS[nextIndex];
      onSelectTab(targetTab.id);
      const btn = document.getElementById(`tab-${targetTab.id}`);
      btn?.focus();
    }
  }

  return (
    <div
      role="tablist"
      aria-label="Match sections"
      className="flex gap-2 overflow-x-auto pb-1"
    >
      {MATCH_TABS.map((tab, index) => {
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            id={`tab-${tab.id}`}
            role="tab"
            type="button"
            aria-selected={isActive}
            aria-controls={`tabpanel-${tab.id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onSelectTab(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`kb-btn shrink-0 px-3.5 py-2 text-xs font-extrabold uppercase tracking-wider sm:px-4 sm:text-sm ${
              isActive
                ? 'bg-[#11150C] text-[#FFC700]'
                : 'bg-white text-[#11150C]'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
