import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSpeechRecognitionSession,
  createSpeechSynthesisController,
  DEFAULT_SPEECH_LANG,
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
} from './speechUtils.js';

export function useSpeechRecognition({
  lang = DEFAULT_SPEECH_LANG,
  onFinalTranscript = () => {},
} = {}) {
  const supported = isSpeechRecognitionSupported();
  const [status, setStatus] = useState(() => (supported ? 'idle' : 'unsupported'));
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState('');

  const sessionRef = useRef(null);
  const onFinalRef = useRef(onFinalTranscript);

  useEffect(() => {
    onFinalRef.current = onFinalTranscript;
  }, [onFinalTranscript]);

  const stopListening = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.stop();
    }
  }, []);

  const abortListening = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.abort();
      sessionRef.current = null;
    }
    setInterimTranscript('');
    setStatus(supported ? 'idle' : 'unsupported');
  }, [supported]);

  const startListening = useCallback(() => {
    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) {
      setStatus('unsupported');
      setError('Voice input is not supported in this browser.');
      return;
    }

    if (sessionRef.current) {
      sessionRef.current.abort();
      sessionRef.current = null;
    }

    setError('');
    setInterimTranscript('');
    setStatus('listening');

    let hadError = false;
    try {
      sessionRef.current = createSpeechRecognitionSession({
        SpeechRecognitionCtor,
        lang,
        onStart: () => {
          setStatus('listening');
        },
        onInterim: (text) => {
          setInterimTranscript(text);
        },
        onFinal: (text) => {
          setStatus('processing');
          setInterimTranscript('');
          onFinalRef.current(text);
        },
        onError: (message) => {
          hadError = true;
          setInterimTranscript('');
          setError(message);
          setStatus('error');
        },
        onEnd: ({ finalEmitted }) => {
          sessionRef.current = null;
          setInterimTranscript('');
          if (!hadError) {
            setStatus('idle');
            if (!finalEmitted) {
              setError((prev) => prev || '');
            }
          }
        },
      });
    } catch (err) {
      sessionRef.current = null;
      setInterimTranscript('');
      setError(err?.message || 'Unable to start voice recognition.');
      setStatus('error');
    }
  }, [lang]);

  useEffect(() => {
    return () => {
      if (sessionRef.current) {
        sessionRef.current.abort();
        sessionRef.current = null;
      }
    };
  }, []);

  return {
    supported,
    status,
    isListening: status === 'listening',
    isProcessing: status === 'processing',
    interimTranscript,
    error,
    clearError: useCallback(() => setError(''), []),
    startListening,
    stopListening,
    abortListening,
  };
}

export function useSpeechSynthesis({ lang = DEFAULT_SPEECH_LANG } = {}) {
  const supported = isSpeechSynthesisSupported();
  const [ttsState, setTtsState] = useState({
    status: 'idle',
    activeItemId: null,
    error: '',
  });
  const controllerRef = useRef(null);

  useEffect(() => {
    const controller = createSpeechSynthesisController({
      lang,
      onStateChange: (next) => setTtsState(next),
    });
    controllerRef.current = controller;

    return () => {
      controller.cleanup();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [lang]);

  const speak = useCallback((id, text) => {
    return controllerRef.current?.speak({ id, text }) ?? false;
  }, []);

  const pause = useCallback(() => {
    controllerRef.current?.pause();
  }, []);

  const resume = useCallback(() => {
    controllerRef.current?.resume();
  }, []);

  const stop = useCallback(() => {
    controllerRef.current?.stop();
  }, []);

  return {
    supported,
    status: ttsState.status,
    activeItemId: ttsState.activeItemId,
    error: ttsState.error,
    speak,
    pause,
    resume,
    stop,
  };
}
