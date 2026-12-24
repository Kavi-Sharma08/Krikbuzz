import { useState } from 'react';
import { useAuth } from '../auth/useAuth.js';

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

  async function submitQuestion(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed || submitting) {
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const response = await api.askMatch(matchId, { question: trimmed });
      setHistory((prev) => [
        {
          id: `${Date.now()}-${prev.length}`,
          question: trimmed,
          answer: response.answer,
          supported: Boolean(response.supported),
          sources: Array.isArray(response.sources) ? response.sources : [],
        },
        ...prev,
      ]);
      setQuestion('');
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
          <span className="border-2 border-[#11150C] bg-[#FFC700] px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-[#11150C]">
            Fact-Checked AI
          </span>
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
          <button
            type="submit"
            disabled={submitting || !question.trim()}
            className="kb-btn-primary px-5 py-2 text-sm font-extrabold uppercase tracking-wide disabled:opacity-50"
          >
            {submitting ? 'Checking…' : 'Ask'}
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="mt-3 border-[3px] border-[#11150C] bg-[#E63946] px-3 py-2 text-xs font-bold text-white"
          >
            {error}
          </div>
        )}
      </div>

      {history.length === 0 && !submitting && (
        <div className="kb-card bg-white p-6 text-center text-sm font-medium text-[#11150C]/70">
          Ask any question about the current score, batting, bowling, extras, or recent deliveries.
          Questions outside the persisted match record will be clearly declined.
        </div>
      )}

      {history.map((item) => (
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
            <p className="mt-2 text-sm font-medium leading-relaxed text-[#11150C]">
              {item.answer}
            </p>
          </div>
        </article>
      ))}
    </section>
  );
}
