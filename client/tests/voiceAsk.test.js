import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createApiClient } from '../src/api/apiClient.js';
import {
  createSpeechRecognitionSession,
  createSpeechSynthesisController,
  extractRecognitionTranscript,
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapSpeechRecognitionError,
  selectPreferredVoice,
} from '../src/voice/speechUtils.js';

describe('Voice Ask the Match — Speech-to-Text and Text-to-Speech', () => {
  test('detects Web Speech API and SpeechSynthesis availability safely', () => {
    class FakeRecognition {}
    class FakeUtterance {}

    assert.equal(isSpeechRecognitionSupported({}), false);
    assert.equal(
      getSpeechRecognitionConstructor({ SpeechRecognition: FakeRecognition }),
      FakeRecognition
    );
    assert.equal(
      getSpeechRecognitionConstructor({ webkitSpeechRecognition: FakeRecognition }),
      FakeRecognition
    );
    assert.equal(
      isSpeechRecognitionSupported({ webkitSpeechRecognition: FakeRecognition }),
      true
    );

    assert.equal(isSpeechSynthesisSupported({}), false);
    assert.equal(
      isSpeechSynthesisSupported({
        speechSynthesis: { speak() {}, cancel() {} },
        SpeechSynthesisUtterance: FakeUtterance,
      }),
      true
    );
  });

  test('extractRecognitionTranscript separates interim and final transcripts and handles empty results', () => {
    assert.deepEqual(extractRecognitionTranscript([]), {
      finalTranscript: '',
      interimTranscript: '',
    });

    const results = [
      { isFinal: true, 0: { transcript: 'Who scored' } },
      { isFinal: false, 0: { transcript: 'the most runs' } },
    ];
    assert.deepEqual(extractRecognitionTranscript(results), {
      finalTranscript: 'Who scored',
      interimTranscript: 'the most runs',
    });
  });

  test('createSpeechRecognitionSession configures en-IN, handles interim/final, permission denial, errors, and cleanup', () => {
    const instances = [];
    class MockRecognition {
      constructor() {
        this.continuous = true;
        this.interimResults = false;
        this.lang = '';
        this.started = false;
        this.stopped = false;
        this.aborted = false;
        instances.push(this);
      }
      start() {
        this.started = true;
        this.onstart?.();
      }
      stop() {
        this.stopped = true;
        this.onend?.();
      }
      abort() {
        this.aborted = true;
        this.onend?.();
      }
    }

    const events = [];
    const session = createSpeechRecognitionSession({
      SpeechRecognitionCtor: MockRecognition,
      lang: 'en-IN',
      onStart: () => events.push(['start']),
      onInterim: (t) => events.push(['interim', t]),
      onFinal: (t) => events.push(['final', t]),
      onError: (msg, code) => events.push(['error', code, msg]),
      onEnd: (meta) => events.push(['end', meta]),
    });

    const rec = instances[0];
    assert.equal(rec.started, true);
    assert.equal(rec.continuous, false);
    assert.equal(rec.interimResults, true);
    assert.equal(rec.lang, 'en-IN');

    rec.onresult({
      results: [{ isFinal: false, 0: { transcript: 'Who scored' } }],
    });
    rec.onresult({
      results: [{ isFinal: true, 0: { transcript: 'Who scored the most runs?' } }],
    });
    rec.stop();

    assert.deepEqual(events[0], ['start']);
    assert.deepEqual(events[1], ['interim', 'Who scored']);
    assert.deepEqual(events[2], ['final', 'Who scored the most runs?']);
    assert.deepEqual(events[3], [
      'end',
      { finalEmitted: true, finalTranscript: 'Who scored the most runs?' },
    ]);

    // Permission denial & error mapping
    assert.match(mapSpeechRecognitionError('not-allowed'), /permission was denied/i);
    assert.match(mapSpeechRecognitionError('no-speech'), /No speech/i);
    assert.equal(mapSpeechRecognitionError('aborted'), '');

    // Abort suppresses subsequent callbacks
    const afterAbort = [];
    const session2 = createSpeechRecognitionSession({
      SpeechRecognitionCtor: MockRecognition,
      onFinal: (t) => afterAbort.push(t),
      onError: (m) => afterAbort.push(m),
    });
    session2.abort();
    instances[1].onresult({
      results: [{ isFinal: true, 0: { transcript: 'late' } }],
    });
    instances[1].onerror({ error: 'network' });
    assert.equal(instances[1].aborted, true);
    assert.equal(afterAbort.length, 0);
    session.abort();
  });

  test('selectPreferredVoice prefers en-IN, then any English voice, then default', () => {
    const voices = [
      { name: 'French', lang: 'fr-FR', default: true },
      { name: 'US English', lang: 'en-US', default: false },
      { name: 'Indian English', lang: 'en-IN', default: false },
    ];
    assert.equal(selectPreferredVoice(voices, 'en-IN').name, 'Indian English');
    assert.equal(
      selectPreferredVoice(voices.slice(0, 2), 'en-IN').name,
      'US English'
    );
    assert.equal(selectPreferredVoice([voices[0]], 'en-IN').name, 'French');
    assert.equal(selectPreferredVoice([], 'en-IN'), null);
  });

  test('createSpeechSynthesisController supports play, pause, resume, stop, and cleanup', () => {
    const spoken = [];
    let cancelledCount = 0;
    let pausedCount = 0;
    let resumedCount = 0;

    class MockUtterance {
      constructor(text) {
        this.text = text;
        this.lang = '';
        this.voice = null;
      }
    }

    const mockSynth = {
      getVoices: () => [{ name: 'Indian English', lang: 'en-IN' }],
      speak(u) {
        spoken.push(u);
        u.onstart?.();
      },
      pause() {
        pausedCount += 1;
        spoken[spoken.length - 1]?.onpause?.();
      },
      resume() {
        resumedCount += 1;
        spoken[spoken.length - 1]?.onresume?.();
      },
      cancel() {
        cancelledCount += 1;
      },
    };

    const states = [];
    const tts = createSpeechSynthesisController({
      speechSynthesis: mockSynth,
      UtteranceCtor: MockUtterance,
      lang: 'en-IN',
      onStateChange: (s) => states.push(s),
    });

    assert.equal(tts.supported, true);
    assert.equal(tts.speak({ id: 'a1', text: 'India are 142/3.' }), true);
    assert.equal(tts.getState().status, 'speaking');
    assert.equal(spoken[0].voice.lang, 'en-IN');

    tts.pause();
    assert.equal(pausedCount, 1);
    assert.equal(tts.getState().status, 'paused');

    tts.resume();
    assert.equal(resumedCount, 1);
    assert.equal(tts.getState().status, 'speaking');

    tts.stop();
    assert.equal(tts.getState().status, 'idle');
    assert.ok(cancelledCount >= 2);

    tts.cleanup();
    assert.ok(cancelledCount >= 3);

    // Unsupported browser fails gracefully
    const unsupportedTts = createSpeechSynthesisController({
      speechSynthesis: null,
      UtteranceCtor: null,
    });
    assert.equal(unsupportedTts.supported, false);
    assert.equal(unsupportedTts.speak({ id: 'a2', text: 'Hello' }), false);
    assert.equal(unsupportedTts.getState().status, 'error');
  });

  test('submits recognized question through existing apiClient.askMatch and handles errors', async () => {
    const requests = [];
    const api = createApiClient({
      baseUrl: 'http://localhost:5000/api',
      getToken: () => 'jwt-voice-test',
      fetchImpl: async (url, options) => {
        requests.push({ url, options });
        if (JSON.parse(options.body).question === 'fail') {
          return new Response(
            JSON.stringify({ success: false, error: { message: 'Rate limit exceeded' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              answer: 'Virat Kohli has scored 68 runs.',
              supported: true,
              sources: ['BATTING_SCORECARD'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    const ok = await api.askMatch('match-1', {
      question: 'Who scored the most runs in this match?',
    });
    assert.equal(ok.supported, true);
    assert.equal(ok.answer, 'Virat Kohli has scored 68 runs.');
    assert.ok(requests[0].url.endsWith('/api/matches/match-1/ask'));
    assert.equal(requests[0].options.headers.Authorization, 'Bearer jwt-voice-test');

    await assert.rejects(
      () => api.askMatch('match-1', { question: 'fail' }),
      /Rate limit exceeded/
    );
  });
});
