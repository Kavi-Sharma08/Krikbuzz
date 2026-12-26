import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/useAuth.js';
import { useSpeechRecognition, useSpeechSynthesis } from '../voice/useVoiceAsk.js';

const SUGGESTED_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'How many extras have been conceded?',
  'What happened in the last over?',
];

export function AskMatchPanel({ matchId }) {
  const { api } = useAuth();
  const [question, setQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);
  const [autoReadEnabled, setAutoReadEnabled] = useState(false);
  const nextEntryIdRef = useRef(0);

  const handleFinalTranscript = useCallback((transcript) => {
    const clean = String(transcript || '').trim();
    if (clean) {
      setQuestion(clean);
    }
  }, []);

  const {
    supported: sttSupported,
    isListening,
    isProcessing,
    interimTranscript,
    error: sttError,
    clearError: clearSttError,
    startListening,
    stopListening,
    abortListening,
  } = useSpeechRecognition({
    lang: 'en-IN',
    onFinalTranscript: handleFinalTranscript,
  });

  const {
    supported: ttsSupported,
    status: ttsStatus,
    activeItemId,
    error: ttsError,
    speak,
    pause,
    resume,
    stop: stopSpeaking,
  } = useSpeechSynthesis({ lang: 'en-IN' });

  // Ensure switching matches or unmounting cancels active voice/audio sessions
  useEffect(() => {
    return () => {
      abortListening();
      stopSpeaking();
    };
  }, [matchId, abortListening, stopSpeaking]);

  async function submitQuestion(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed || submitting) {
      return;
    }

    if (isListening) {
      abortListening();
    }

    setError('');
    clearSttError();
    setSubmitting(true);
    try {
      const response = await api.askMatch(matchId, { question: trimmed });
      nextEntryIdRef.current += 1;
      const entry = {
        id: `ask-${nextEntryIdRef.current}`,
        question: trimmed,
        answer: response.answer,
        supported: Boolean(response.supported),
        sources: Array.isArray(response.sources) ? response.sources : [],
      };
      setHistory((prev) => [entry, ...prev]);
      setQuestion('');

      if (autoReadEnabled && ttsSupported && entry.answer) {
        speak(entry.id, entry.answer);
      }
    } catch (err) {
      setError(err.message || 'Unable to answer right now. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    submitQuestion(question);
  }

  function handleMicToggle() {
    if (submitting) return;
    if (isListening) {
      stopListening();
    } else {
      setError('');
      startListening();
    }
  }

  return (
    <section className="space-y-4">
      <div className="kb-card bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-extrabold uppercase tracking-tight">
              Ask the Match
            </h2>
            <p className="text-xs font-medium text-[#11150C]/70">
              Grounded answers from persisted match scores, ball events, and player stats only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ttsSupported && (
              <button
                type="button"
                onClick={() => {
                  const next = !autoReadEnabled;
                  setAutoReadEnabled(next);
                  if (!next) {
                    stopSpeaking();
                  }
                }}
                aria-pressed={autoReadEnabled}
                className={`border-2 border-[#11150C] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider transition ${
                  autoReadEnabled
                    ? 'bg-[#1FAE54] text-white'
                    : 'bg-[#FFF7DB] text-[#11150C]'
                }`}
              >
                {autoReadEnabled ? 'Voice Replies: On' : 'Voice Replies: Off'}
              </button>
            )}
            <span className="border-2 border-[#11150C] bg-[#FFC700] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#11150C]">
              Fact-Checked AI
            </span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={submitting}
              onClick={() => submitQuestion(q)}
              className="border-2 border-[#11150C] bg-[#FFF7DB] px-2.5 py-1 text-xs font-bold text-[#11150C] transition hover:bg-[#FFC700] disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={300}
            placeholder="Ask about score, top scorer, wickets, overs, or extras..."
            aria-label="Ask a question about this match"
            className="flex-1 border-[3px] border-[#11150C] bg-[#FFF7DB] px-3 py-2 text-sm font-medium text-[#11150C] placeholder:text-[#11150C]/50 focus:bg-white focus:outline-none"
          />
          <div className="flex gap-2">
            {sttSupported && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleMicToggle}
                aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                aria-pressed={isListening}
                className={`kb-btn px-3.5 py-2 text-sm font-extrabold uppercase tracking-wide disabled:opacity-50 ${
                  isListening
                    ? 'bg-[#E63946] text-white'
                    : 'bg-[#FFC700] text-[#11150C]'
                }`}
              >
                {isListening ? 'Stop Mic' : 'Voice Ask'}
              </button>
            )}
            <button
              type="submit"
              disabled={submitting || !question.trim()}
              className="kb-btn-primary flex-1 px-5 py-2 text-sm font-extrabold uppercase tracking-wide disabled:opacity-50 sm:flex-none"
            >
              {submitting ? 'Checking…' : 'Ask'}
            </button>
          </div>
        </form>

        {isListening && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 border-[3px] border-[#11150C] bg-[#FFC700] px-3 py-2 text-xs font-bold text-[#11150C]"
          >
            <div className="flex items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 border border-[#11150C] bg-[#E63946]" />
              <span>Listening… Speak your cricket question, then review or click Ask.</span>
            </div>
            {interimTranscript && (
              <p className="mt-1.5 border-t-2 border-[#11150C]/20 pt-1.5 font-medium text-[#11150C]">
                Live transcript: &ldquo;{interimTranscript}&rdquo;
              </p>
            )}
          </div>
        )}

        {isProcessing && !isListening && (
          <div
            role="status"
            className="mt-3 border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2 text-xs font-bold text-[#11150C]"
          >
            Processing recognized speech…
          </div>
        )}

        {!sttSupported && (
          <p className="mt-3 border-2 border-[#11150C] bg-[#FFF7DB] px-3 py-2 text-xs font-bold text-[#11150C]/80">
            Voice input is unavailable in this browser. You can still type any question above.
          </p>
        )}

        {(error || sttError || ttsError) && (
          <div
            role="alert"
            className="mt-3 border-[3px] border-[#11150C] bg-[#E63946] px-3 py-2 text-xs font-bold text-white"
          >
            {error || sttError || ttsError}
          </div>
        )}
      </div>

      {history.length === 0 && !submitting && (
        <div className="kb-card bg-white p-6 text-center text-sm font-medium text-[#11150C]/70">
          Ask any question about the current score, batting, bowling, extras, or recent deliveries.
          Questions outside the persisted match record will be clearly declined.
        </div>
      )}

      {history.map((item) => {
        const isItemActive = activeItemId === item.id;
        const isSpeakingItem = isItemActive && ttsStatus === 'speaking';
        const isPausedItem = isItemActive && ttsStatus === 'paused';

        return (
          <article
            key={item.id}
            className={`kb-card p-4 ${
              item.supported ? 'bg-white' : 'bg-[#FFF7DB]'
            }`}
          >
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#11150C]/60">
              Question
            </p>
            <p className="mt-0.5 text-sm font-bold text-[#11150C]">{item.question}</p>

            <div className="mt-3 border-t-2 border-[#11150C]/15 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`border-2 border-[#11150C] px-2 py-0.5 text-[11px] font-extrabold uppercase ${
                      item.supported
                        ? 'bg-[#1FAE54] text-white'
                        : 'bg-[#FFC700] text-[#11150C]'
                    }`}
                  >
                    {item.supported ? 'Grounded Answer' : 'Unsupported Question'}
                  </span>
                  {item.sources.map((src, idx) => {
                    const label =
                      typeof src === 'string'
                        ? src
                        : [
                            src?.type,
                            src?.inningsNumber ? `inn ${src.inningsNumber}` : null,
                            src?.overNumber !== undefined ? `over ${src.overNumber}` : null,
                          ]
                            .filter(Boolean)
                            .join(':');
                    return (
                      <span
                        key={`${label}-${idx}`}
                        className="border border-[#11150C]/40 bg-[#FFF7DB] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#11150C]/80"
                      >
                        {label}
                      </span>
                    );
                  })}
                </div>

                {ttsSupported && item.answer && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isSpeakingItem && !isPausedItem && (
                      <button
                        type="button"
                        onClick={() => speak(item.id, item.answer)}
                        className="border-2 border-[#11150C] bg-[#FFF7DB] px-2.5 py-0.5 text-[11px] font-extrabold uppercase text-[#11150C] transition hover:bg-[#FFC700]"
                      >
                        Play Answer
                      </button>
                    )}
                    {isSpeakingItem && (
                      <button
                        type="button"
                        onClick={pause}
                        className="border-2 border-[#11150C] bg-[#FFC700] px-2.5 py-0.5 text-[11px] font-extrabold uppercase text-[#11150C]"
                      >
                        Pause
                      </button>
                    )}
                    {isPausedItem && (
                      <button
                        type="button"
                        onClick={resume}
                        className="border-2 border-[#11150C] bg-[#1FAE54] px-2.5 py-0.5 text-[11px] font-extrabold uppercase text-white"
                      >
                        Resume
                      </button>
                    )}
                    {(isSpeakingItem || isPausedItem) && (
                      <button
                        type="button"
                        onClick={stopSpeaking}
                        className="border-2 border-[#11150C] bg-[#E63946] px-2.5 py-0.5 text-[11px] font-extrabold uppercase text-white"
                      >
                        Stop
                      </button>
                    )}
                  </div>
                )}
              </div>
              <p className="mt-2 text-sm font-medium leading-relaxed text-[#11150C]">
                {item.answer}
              </p>
            </div>
          </article>
        );
      })}
    </section>
  );
}
