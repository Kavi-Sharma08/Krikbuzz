export const DEFAULT_SPEECH_LANG = 'en-IN';

export function getSpeechRecognitionConstructor(win = globalThis) {
  if (!win) {
    return null;
  }
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(win = globalThis) {
  return typeof getSpeechRecognitionConstructor(win) === 'function';
}

export function isSpeechSynthesisSupported(win = globalThis) {
  if (!win || !win.speechSynthesis) {
    return false;
  }
  return (
    typeof win.speechSynthesis.speak === 'function' &&
    typeof win.speechSynthesis.cancel === 'function' &&
    typeof win.SpeechSynthesisUtterance === 'function'
  );
}

export function mapSpeechRecognitionError(errorCode) {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your browser settings to use voice input.';
    case 'no-speech':
      return 'No speech was detected. Please try speaking closer to your microphone.';
    case 'audio-capture':
      return 'No working microphone was found on this device.';
    case 'network':
      return 'Speech recognition network error. Please check your connection and try again.';
    case 'aborted':
      return '';
    default:
      return 'Voice recognition failed. Please try again or type your question.';
  }
}

export function extractRecognitionTranscript(results) {
  if (!results || typeof results.length !== 'number') {
    return { finalTranscript: '', interimTranscript: '' };
  }

  let finalTranscript = '';
  let interimTranscript = '';

  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    const alternative = result?.[0];
    const transcript = typeof alternative?.transcript === 'string' ? alternative.transcript : '';
    if (!transcript) {
      continue;
    }
    if (result.isFinal) {
      finalTranscript += `${transcript} `;
    } else {
      interimTranscript += `${transcript} `;
    }
  }

  return {
    finalTranscript: finalTranscript.trim(),
    interimTranscript: interimTranscript.trim(),
  };
}

export function selectPreferredVoice(voices = [], lang = DEFAULT_SPEECH_LANG) {
  if (!Array.isArray(voices) || voices.length === 0) {
    return null;
  }

  const normalizedLang = String(lang || DEFAULT_SPEECH_LANG).toLowerCase();
  const exact = voices.find(
    (v) => typeof v?.lang === 'string' && v.lang.toLowerCase() === normalizedLang
  );
  if (exact) {
    return exact;
  }

  const english = voices.find(
    (v) => typeof v?.lang === 'string' && v.lang.toLowerCase().startsWith('en')
  );
  if (english) {
    return english;
  }

  return voices.find((v) => v?.default) || voices[0] || null;
}

export function createSpeechRecognitionSession({
  SpeechRecognitionCtor,
  lang = DEFAULT_SPEECH_LANG,
  onStart = () => {},
  onInterim = () => {},
  onFinal = () => {},
  onError = () => {},
  onEnd = () => {},
} = {}) {
  if (typeof SpeechRecognitionCtor !== 'function') {
    throw new Error('Speech recognition is not supported in this browser.');
  }

  const recognition = new SpeechRecognitionCtor();
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.lang = lang;

  let disposed = false;
  let finalEmitted = false;
  let lastFinal = '';

  recognition.onstart = () => {
    if (!disposed) {
      onStart();
    }
  };

  recognition.onresult = (event) => {
    if (disposed) return;
    const { finalTranscript, interimTranscript } = extractRecognitionTranscript(
      event?.results
    );

    if (interimTranscript) {
      onInterim(interimTranscript);
    }
    if (finalTranscript) {
      lastFinal = finalTranscript;
      finalEmitted = true;
      onFinal(finalTranscript);
    }
  };

  recognition.onerror = (event) => {
    if (disposed) return;
    const message = mapSpeechRecognitionError(event?.error);
    if (message) {
      onError(message, event?.error || 'unknown');
    }
  };

  recognition.onend = () => {
    if (!disposed) {
      onEnd({ finalEmitted, finalTranscript: lastFinal });
    }
  };

  recognition.start();

  return {
    stop() {
      if (disposed) return;
      try {
        if (typeof recognition.stop === 'function') {
          recognition.stop();
        }
      } catch {
        // Ignore stop errors if recognition already ended.
      }
    },
    abort() {
      if (disposed) return;
      disposed = true;
      try {
        if (typeof recognition.abort === 'function') {
          recognition.abort();
        } else if (typeof recognition.stop === 'function') {
          recognition.stop();
        }
      } catch {
        // Ignore abort errors during cleanup.
      }
    },
  };
}

export function createSpeechSynthesisController({
  speechSynthesis = globalThis?.speechSynthesis,
  UtteranceCtor = globalThis?.SpeechSynthesisUtterance,
  lang = DEFAULT_SPEECH_LANG,
  onStateChange = () => {},
} = {}) {
  const supported = Boolean(
    speechSynthesis &&
      typeof speechSynthesis.speak === 'function' &&
      typeof speechSynthesis.cancel === 'function' &&
      typeof UtteranceCtor === 'function'
  );

  let state = {
    status: 'idle',
    activeItemId: null,
    error: '',
  };
  let disposed = false;

  function emit(nextState) {
    if (disposed) return;
    state = nextState;
    onStateChange(state);
  }

  function speak({ id, text }) {
    const cleanText = String(text || '').trim();
    if (!supported) {
      emit({
        status: 'error',
        activeItemId: null,
        error: 'Text-to-speech is not supported in this browser.',
      });
      return false;
    }
    if (!cleanText) {
      return false;
    }

    try {
      speechSynthesis.cancel();
    } catch {
      // Ignore cancel errors before starting new speech.
    }

    const utterance = new UtteranceCtor(cleanText);
    utterance.lang = lang;

    if (typeof speechSynthesis.getVoices === 'function') {
      const voice = selectPreferredVoice(speechSynthesis.getVoices(), lang);
      if (voice) {
        utterance.voice = voice;
      }
    }

    utterance.onstart = () => {
      emit({ status: 'speaking', activeItemId: id, error: '' });
    };
    utterance.onpause = () => {
      emit({ status: 'paused', activeItemId: id, error: '' });
    };
    utterance.onresume = () => {
      emit({ status: 'speaking', activeItemId: id, error: '' });
    };
    utterance.onend = () => {
      emit({ status: 'idle', activeItemId: null, error: '' });
    };
    utterance.onerror = (event) => {
      if (event?.error === 'interrupted' || event?.error === 'canceled') {
        emit({ status: 'idle', activeItemId: null, error: '' });
        return;
      }
      emit({
        status: 'error',
        activeItemId: null,
        error: 'Unable to play audio for this answer.',
      });
    };

    emit({ status: 'speaking', activeItemId: id, error: '' });
    speechSynthesis.speak(utterance);
    return true;
  }

  function pause() {
    if (!supported || state.status !== 'speaking') return;
    if (typeof speechSynthesis.pause === 'function') {
      speechSynthesis.pause();
    }
    emit({ ...state, status: 'paused' });
  }

  function resume() {
    if (!supported || state.status !== 'paused') return;
    if (typeof speechSynthesis.resume === 'function') {
      speechSynthesis.resume();
    }
    emit({ ...state, status: 'speaking' });
  }

  function stop() {
    if (!supported) return;
    try {
      speechSynthesis.cancel();
    } catch {
      // Ignore cancel errors.
    }
    emit({ status: 'idle', activeItemId: null, error: '' });
  }

  function cleanup() {
    disposed = true;
    if (!supported) return;
    try {
      speechSynthesis.cancel();
    } catch {
      // Ignore cancel errors during unmount.
    }
  }

  return {
    supported,
    getState: () => state,
    speak,
    pause,
    resume,
    stop,
    cleanup,
  };
}
