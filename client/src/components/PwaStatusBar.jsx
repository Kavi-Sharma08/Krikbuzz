export function PwaStatusBar({
  isOnline,
  justReconnected,
  showUpdateBanner,
  onApplyUpdate,
  onDismissUpdate,
  showIosHelp,
  onCloseIosHelp,
}) {
  return (
    <div className="mx-auto max-w-5xl space-y-2 px-4 pt-3">
      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="kb-card-sm flex flex-wrap items-center justify-between gap-2 bg-[#E63946] px-4 py-2 text-xs font-extrabold text-white"
        >
          <span>
            You are offline. Cached scorecards remain available; live updates and interactive actions are paused.
          </span>
        </div>
      )}

      {isOnline && justReconnected && (
        <div
          role="status"
          aria-live="polite"
          className="kb-card-sm flex flex-wrap items-center justify-between gap-2 bg-[#1FAE54] px-4 py-2 text-xs font-extrabold text-white"
        >
          <span>
            Connection restored — refreshing live match data (API availability may vary).
          </span>
        </div>
      )}

      {showUpdateBanner && (
        <div
          role="status"
          aria-live="polite"
          className="kb-card-sm flex flex-wrap items-center justify-between gap-3 bg-[#FFC700] px-4 py-2.5 text-xs font-extrabold text-[#11150C]"
        >
          <span>A new version of Krikbuzz Live is available.</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onApplyUpdate}
              className="kb-btn bg-[#11150C] px-3 py-1 text-xs font-extrabold uppercase text-[#FFC700]"
            >
              Update
            </button>
            <button
              type="button"
              onClick={onDismissUpdate}
              className="kb-btn bg-white px-3 py-1 text-xs font-extrabold uppercase text-[#11150C]"
            >
              Later
            </button>
          </div>
        </div>
      )}

      {showIosHelp && (
        <div
          role="dialog"
          aria-label="Install Krikbuzz Live on iOS"
          className="kb-card-sm flex flex-wrap items-center justify-between gap-3 bg-[#FFF7DB] px-4 py-2.5 text-xs font-bold text-[#11150C]"
        >
          <span>
            To install on iOS Safari: tap the Share button, then choose &ldquo;Add to Home Screen&rdquo;.
          </span>
          <button
            type="button"
            onClick={onCloseIosHelp}
            className="kb-btn bg-white px-2.5 py-1 text-[11px] font-extrabold uppercase"
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
