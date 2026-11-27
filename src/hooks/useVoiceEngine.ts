import { useCallback, useEffect, useRef, useState } from "react";
import { SystemState, VoiceSettings } from "../types/jarvis";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: new () => SpeechRecognitionInstance;
  webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
}

interface UseVoiceEngineProps {
  systemState: SystemState;
  settings: VoiceSettings;
  bypassClapRequirement?: boolean;
  onWakeDetected: (source: "palma-acorde" | "voz", remainder?: string) => void;
  onSleepDetected: () => void;
  onVoiceCommand: (transcript: string) => void;
}

export function normalizeCommandText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isWakePhrase(text: string): boolean {
  const norm = normalizeCommandText(text);
  return (
    norm === "acorde" ||
    norm === "acorda" ||
    norm === "acordar" ||
    /\b(acorde|acorda|acordar)\s+(jarvis|jarves)\b/.test(norm) ||
    /\b(jarvis|jarves)\s+(acorde|acorda|acordar)\b/.test(norm) ||
    /\b(ei|ola|bom dia|boa tarde|boa noite)\s+(jarvis|jarves)\b/.test(norm) ||
    norm === "jarvis" ||
    /\b(acorde|acorda)\b/.test(norm)
  );
}

export function extractCommandAfterWake(text: string): string {
  return text
    .replace(/^(ei|olá|ola)[,\s]*/i, "")
    .replace(/^(jarvis|jarves)[,\s]+(acorde|acorda|acordar)[,\s]*/i, "")
    .replace(/^(acorde|acorda|acordar)[,\s]+(jarvis|jarves)[,\s]*/i, "")
    .replace(/^(acorde|acorda|acordar|jarvis|jarves)[,\s]*/i, "")
    .trim();
}

export function isSleepPhrase(text: string): boolean {
  const norm = normalizeCommandText(text);
  return (
    norm.includes("entrar em espera") ||
    norm.includes("entre em espera") ||
    norm.includes("modo de espera") ||
    norm.includes("modo standby") ||
    norm === "standby" ||
    norm === "dormir" ||
    norm.includes("jarvis dormir") ||
    norm.includes("dormir jarvis") ||
    norm.includes("pode dormir") ||
    norm.includes("descanse")
  );
}

const INITIAL_BARS = new Array<number>(24).fill(0);

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Falha ao ler áudio"));
    reader.readAsDataURL(blob);
  });
}

export function useVoiceEngine({
  systemState,
  settings,
  bypassClapRequirement = false,
  onWakeDetected,
  onSleepDetected,
  onVoiceCommand,
}: UseVoiceEngineProps) {
  const [audioLevel, setAudioLevel] = useState(0);
  const [frequencyBars, setFrequencyBars] = useState<number[]>(INITIAL_BARS);
  const [clapArmedUntil, setClapArmedUntil] = useState<number>(0);
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const systemStateRef = useRef(systemState);
  const settingsRef = useRef(settings);
  const bypassClapRef = useRef(bypassClapRequirement);
  const clapArmedUntilRef = useRef(clapArmedUntil);
  const onWakeRef = useRef(onWakeDetected);
  const onSleepRef = useRef(onSleepDetected);
  const onCommandRef = useRef(onVoiceCommand);

  const isSpeakingRef = useRef(false);
  const speakEndCooldownUntilRef = useRef(0);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    systemStateRef.current = systemState;
  }, [systemState]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    bypassClapRef.current = bypassClapRequirement;
  }, [bypassClapRequirement]);

  useEffect(() => {
    clapArmedUntilRef.current = clapArmedUntil;
  }, [clapArmedUntil]);

  useEffect(() => {
    onWakeRef.current = onWakeDetected;
    onSleepRef.current = onSleepDetected;
    onCommandRef.current = onVoiceCommand;
  }, [onWakeDetected, onSleepDetected, onVoiceCommand]);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const shouldKeepListeningRef = useRef(false);
  const lastClapTimeRef = useRef(0);
  const previousRmsRef = useRef(0);

  // Speech commit & debounce refs
  const silenceCommitTimerRef = useRef<number | null>(null);
  const pendingInterimRef = useRef("");
  const lastCommittedTextRef = useRef("");
  const lastCommittedAtRef = useRef(0);
  const lastSpeechResultAtRef = useRef(0);
  const speechEngineFailedRef = useRef(false);

  // VAD + MediaRecorder fallback refs
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const vadSpeechActiveRef = useRef(false);
  const vadSpeechStartRef = useRef(0);
  const vadLastVoiceAtRef = useRef(0);

  // Load browser TTS voices
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return;
    }

    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      const sorted = [...voices].sort((a, b) => {
        const aPt = a.lang.toLowerCase().startsWith("pt") ? 0 : 1;
        const bPt = b.lang.toLowerCase().startsWith("pt") ? 0 : 1;
        if (aPt !== bPt) return aPt - bPt;
        return a.name.localeCompare(b.name);
      });
      setAvailableVoices(sorted);
    };

    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
    };
  }, []);

  useEffect(() => {
    const w = window as SpeechRecognitionWindow;
    setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);

  useEffect(() => {
    if (!clapArmedUntil) return;
    const remaining = clapArmedUntil - Date.now();
    if (remaining <= 0) {
      setClapArmedUntil(0);
      return;
    }
    const timer = window.setTimeout(() => {
      setClapArmedUntil(0);
    }, remaining + 50);
    return () => window.clearTimeout(timer);
  }, [clapArmedUntil]);

  const dispatchRecognizedText = useCallback((rawText: string) => {
    const clean = rawText.trim();
    if (!clean) return;

    const now = Date.now();
    // Prevent echo/duplicate commit within 1.8s
    if (
      normalizeCommandText(clean) === normalizeCommandText(lastCommittedTextRef.current) &&
      now - lastCommittedAtRef.current < 1800
    ) {
      return;
    }
    // Ignore recognition if JARVIS is currently speaking or just finished (<350ms)
    if (isSpeakingRef.current || now < speakEndCooldownUntilRef.current) {
      return;
    }

    lastCommittedTextRef.current = clean;
    lastCommittedAtRef.current = now;
    pendingInterimRef.current = "";
    setInterimTranscript("");

    if (systemStateRef.current === "STANDBY") {
      if (isWakePhrase(clean)) {
        const hadRecentClap = clapArmedUntilRef.current > now;
        const norm = normalizeCommandText(clean);
        const explicitJarvisWake = norm.includes("jarvis") || norm.includes("jarves");
        if (
          bypassClapRef.current ||
          !settingsRef.current.requireClapBeforeWake ||
          hadRecentClap ||
          explicitJarvisWake
        ) {
          setClapArmedUntil(0);
          const remainder = extractCommandAfterWake(clean);
          onWakeRef.current(
            hadRecentClap ? "palma-acorde" : "voz",
            remainder || undefined,
          );
        }
      }
      return;
    }

    if (isSleepPhrase(clean)) {
      onSleepRef.current();
      return;
    }

    onCommandRef.current(clean);
  }, []);

  const transcribeRecordedAudio = useCallback(
    async (blob: Blob) => {
      if (blob.size < 1800 || isSpeakingRef.current) return;
      setIsTranscribing(true);
      try {
        const base64 = await blobToBase64(blob);
        const res = await fetch("/api/jarvis/transcribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audioBase64: base64,
            mimeType: blob.type || "audio/webm",
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { text?: string };
        const text = (data.text ?? "").trim();
        if (text) {
          dispatchRecognizedText(text);
        }
      } catch {
        // Ignore transient transcription error
      } finally {
        setIsTranscribing(false);
      }
    },
    [dispatchRecognizedText],
  );

  const startNewRecorderSegment = useCallback((stream: MediaStream) => {
    if (typeof MediaRecorder === "undefined") return;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    recordedChunksRef.current = [];
    const mimeCandidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
      "audio/mp4",
    ];
    const supportedMime = mimeCandidates.find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
    try {
      const recorder = supportedMime
        ? new MediaRecorder(stream, { mimeType: supportedMime })
        : new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };
      recorder.start(250);
      recorderRef.current = recorder;
    } catch {
      recorderRef.current = null;
    }
  }, []);

  const flushAudioNow = useCallback(() => {
    if (pendingInterimRef.current.trim()) {
      const text = pendingInterimRef.current.trim();
      if (silenceCommitTimerRef.current !== null) {
        window.clearTimeout(silenceCommitTimerRef.current);
        silenceCommitTimerRef.current = null;
      }
      dispatchRecognizedText(text);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Will auto-restart in onend
        }
      }
      return;
    }

    const recorder = recorderRef.current;
    const stream = streamRef.current;
    if (recorder && recorder.state !== "inactive" && stream) {
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        recordedChunksRef.current = [];
        if (shouldKeepListeningRef.current) {
          startNewRecorderSegment(stream);
        }
        void transcribeRecordedAudio(blob);
      };
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
  }, [dispatchRecognizedText, startNewRecorderSegment, transcribeRecordedAudio]);

  const stopListening = useCallback(() => {
    shouldKeepListeningRef.current = false;
    setMicActive(false);
    setInterimTranscript("");
    setAudioLevel(0);
    setFrequencyBars(INITIAL_BARS);
    pendingInterimRef.current = "";

    if (silenceCommitTimerRef.current !== null) {
      window.clearTimeout(silenceCommitTimerRef.current);
      silenceCommitTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      } catch {
        // Ignore
      }
      recorderRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }, []);

  const startListening = useCallback(async () => {
    if (shouldKeepListeningRef.current) return;
    setMicError(null);
    speechEngineFailedRef.current = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError("Microfone indisponível neste navegador.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      shouldKeepListeningRef.current = true;
      setMicActive(true);

      // Start VAD backup MediaRecorder
      startNewRecorderSegment(stream);

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.25;
      source.connect(analyser);

      const timeData = new Float32Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);

      const monitorAudio = () => {
        if (!shouldKeepListeningRef.current) return;
        analyser.getFloatTimeDomainData(timeData);
        analyser.getByteFrequencyData(freqData);

        let sumSquares = 0;
        let peak = 0;
        for (let i = 0; i < timeData.length; i++) {
          const val = Math.abs(timeData[i]);
          sumSquares += val * val;
          if (val > peak) peak = val;
        }
        const rms = Math.sqrt(sumSquares / timeData.length);
        const normalizedLevel = Math.min(100, Math.round(rms * 380));
        setAudioLevel(normalizedLevel);

        const bars: number[] = [];
        const binStep = 4;
        for (let b = 0; b < 24; b++) {
          const idx = 2 + b * binStep;
          const v = freqData[idx] ?? 0;
          bars.push(Math.round((v / 255) * 100));
        }
        setFrequencyBars(bars);

        const now = Date.now();

        // Clap detection
        const sensitivity = settingsRef.current.clapSensitivity;
        const peakThreshold = 0.58 - (sensitivity / 100) * 0.42;
        const prevRms = previousRmsRef.current;

        if (
          !isSpeakingRef.current &&
          peak > peakThreshold &&
          rms > prevRms * 1.8 &&
          now - lastClapTimeRef.current > 900
        ) {
          lastClapTimeRef.current = now;
          if (systemStateRef.current === "STANDBY") {
            const armedUntil = now + 9000;
            clapArmedUntilRef.current = armedUntil;
            setClapArmedUntil(armedUntil);
          }
        }
        previousRmsRef.current = rms * 0.7 + prevRms * 0.3;

        // VAD Speech-End Detection (fallback when Web Speech API is unavailable or hangs)
        if (!isSpeakingRef.current && now >= speakEndCooldownUntilRef.current) {
          if (normalizedLevel >= 5) {
            if (!vadSpeechActiveRef.current) {
              vadSpeechActiveRef.current = true;
              vadSpeechStartRef.current = now;
            }
            vadLastVoiceAtRef.current = now;
          } else if (
            vadSpeechActiveRef.current &&
            now - vadLastVoiceAtRef.current > 950
          ) {
            const speechDuration = vadLastVoiceAtRef.current - vadSpeechStartRef.current;
            vadSpeechActiveRef.current = false;

            const webSpeechSilent =
              speechEngineFailedRef.current ||
              !recognitionRef.current ||
              now - lastSpeechResultAtRef.current > 1800;

            if (speechDuration >= 260 && webSpeechSilent && !pendingInterimRef.current) {
              const recorder = recorderRef.current;
              const currentStream = streamRef.current;
              if (recorder && recorder.state !== "inactive" && currentStream) {
                recorder.onstop = () => {
                  const blob = new Blob(recordedChunksRef.current, {
                    type: recorder.mimeType || "audio/webm",
                  });
                  recordedChunksRef.current = [];
                  if (shouldKeepListeningRef.current) {
                    startNewRecorderSegment(currentStream);
                  }
                  void transcribeRecordedAudio(blob);
                };
                try {
                  recorder.stop();
                } catch {
                  // Ignore
                }
              }
            } else if (recordedChunksRef.current.length > 24 && streamRef.current) {
              // Keep rolling buffer compact when SpeechRecognition already handled it
              startNewRecorderSegment(streamRef.current);
            }
          }
        } else {
          vadSpeechActiveRef.current = false;
        }

        rafRef.current = requestAnimationFrame(monitorAudio);
      };
      rafRef.current = requestAnimationFrame(monitorAudio);

      // Web Speech API primary streaming listener with 1.15s silence auto-commit
      const w = window as SpeechRecognitionWindow;
      const RecognitionCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (RecognitionCtor) {
        const startRecognition = () => {
          if (!shouldKeepListeningRef.current) return;
          const recognition = new RecognitionCtor();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = "pt-BR";

          recognition.onresult = (event) => {
            if (isSpeakingRef.current || Date.now() < speakEndCooldownUntilRef.current) {
              return;
            }

            lastSpeechResultAtRef.current = Date.now();
            let interim = "";
            let finalText = "";
            for (let i = event.resultIndex; i < event.results.length; i++) {
              const result = event.results[i];
              const transcript = result[0]?.transcript ?? "";
              if (result.isFinal) {
                finalText += `${transcript} `;
              } else {
                interim += transcript;
              }
            }

            const cleanFinal = finalText.trim();
            const cleanInterim = interim.trim();

            if (cleanFinal) {
              if (silenceCommitTimerRef.current !== null) {
                window.clearTimeout(silenceCommitTimerRef.current);
                silenceCommitTimerRef.current = null;
              }
              dispatchRecognizedText(cleanFinal);
              // Reset recognition segment cleanly so Chrome doesn't stall
              try {
                recognition.stop();
              } catch {
                // Ignore
              }
              return;
            }

            if (cleanInterim) {
              pendingInterimRef.current = cleanInterim;
              setInterimTranscript(cleanInterim);

              if (silenceCommitTimerRef.current !== null) {
                window.clearTimeout(silenceCommitTimerRef.current);
              }
              // Auto-commit interim text after 1.15s of silence so it NEVER hangs listening infinitely
              silenceCommitTimerRef.current = window.setTimeout(() => {
                silenceCommitTimerRef.current = null;
                const toCommit = pendingInterimRef.current.trim();
                if (toCommit && shouldKeepListeningRef.current) {
                  dispatchRecognizedText(toCommit);
                  try {
                    recognition.stop();
                  } catch {
                    // Ignore
                  }
                }
              }, 1150);
            }
          };

          recognition.onerror = (err) => {
            if (err.error === "not-allowed" || err.error === "service-not-allowed") {
              setMicError("Permissão de microfone negada no navegador.");
              stopListening();
              return;
            }
            if (err.error === "network" || err.error === "aborted") {
              speechEngineFailedRef.current = true;
            }
          };

          recognition.onend = () => {
            if (shouldKeepListeningRef.current) {
              window.setTimeout(() => {
                if (shouldKeepListeningRef.current) {
                  try {
                    startRecognition();
                  } catch {
                    // Ignore restart error
                  }
                }
              }, 200);
            }
          };

          recognitionRef.current = recognition;
          try {
            recognition.start();
          } catch {
            speechEngineFailedRef.current = true;
          }
        };

        startRecognition();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao acessar microfone.";
      setMicError(
        msg.includes("Permission") || msg.includes("NotAllowed")
          ? "Acesso ao microfone negado. Você pode ativar nas configurações do navegador ou usar comandos de texto."
          : "Não foi possível inicializar o microfone neste dispositivo.",
      );
      stopListening();
    }
  }, [
    dispatchRecognizedText,
    startNewRecorderSegment,
    stopListening,
    transcribeRecordedAudio,
  ]);

  useEffect(() => {
    return () => {
      stopListening();
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (activeAudioRef.current) {
        activeAudioRef.current.pause();
        activeAudioRef.current = null;
      }
    };
  }, [stopListening]);

  const speakWithBrowserFallback = useCallback((text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "pt-BR";
    utterance.rate = settingsRef.current.rate;
    // Lower pitch for deeper voice
    utterance.pitch = settingsRef.current.pitch;

    const voices = window.speechSynthesis.getVoices();
    if (settingsRef.current.voiceURI) {
      const matched = voices.find((v) => v.voiceURI === settingsRef.current.voiceURI);
      if (matched) utterance.voice = matched;
    } else {
      const malePtKeywords = ["daniel", "antonio", "ricardo", "felipe", "luciano", "male"];
      const ptVoices = voices.filter((v) =>
        v.lang.toLowerCase().startsWith("pt"),
      );
      const deepMalePt = ptVoices.find((v) =>
        malePtKeywords.some((kw) => v.name.toLowerCase().includes(kw)),
      );
      const chosen =
        deepMalePt ||
        ptVoices.find((v) => v.lang.toLowerCase() === "pt-br") ||
        ptVoices[0];
      if (chosen) utterance.voice = chosen;
    }

    utterance.onstart = () => {
      isSpeakingRef.current = true;
      setIsSpeaking(true);
    };
    utterance.onend = () => {
      isSpeakingRef.current = false;
      speakEndCooldownUntilRef.current = Date.now() + 350;
      setIsSpeaking(false);
    };
    utterance.onerror = () => {
      isSpeakingRef.current = false;
      speakEndCooldownUntilRef.current = Date.now() + 250;
      setIsSpeaking(false);
    };

    window.speechSynthesis.speak(utterance);
  }, []);

  const stopSpeaking = useCallback(() => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current.currentTime = 0;
      activeAudioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    isSpeakingRef.current = false;
    speakEndCooldownUntilRef.current = Date.now() + 250;
    setIsSpeaking(false);
  }, []);

  const speak = useCallback(
    async (text: string) => {
      if (!settingsRef.current.ttsEnabled) return;
      const clean = text.trim();
      if (!clean) return;

      stopSpeaking();

      if (settingsRef.current.ttsEngine === "navegador") {
        speakWithBrowserFallback(clean);
        return;
      }

      isSpeakingRef.current = true;
      setIsSpeaking(true);

      const cacheKey = `${settingsRef.current.neuralVoice}:${clean}`;
      let dataUrl = ttsCacheRef.current.get(cacheKey);

      if (!dataUrl) {
        try {
          const res = await fetch("/api/jarvis/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: clean.slice(0, 2400),
              voiceName: settingsRef.current.neuralVoice || "Charon",
            }),
          });
          if (!res.ok) {
            throw new Error("TTS_FAILED");
          }
          const json = (await res.json()) as {
            audioBase64?: string;
            mimeType?: string;
          };
          if (!json.audioBase64) {
            throw new Error("TTS_EMPTY");
          }
          dataUrl = `data:${json.mimeType || "audio/wav"};base64,${json.audioBase64}`;
          if (clean.length < 180) {
            ttsCacheRef.current.set(cacheKey, dataUrl);
          }
        } catch {
          speakWithBrowserFallback(clean);
          return;
        }
      }

      // Check if stopped while fetching
      if (!isSpeakingRef.current) return;

      try {
        const audio = new Audio(dataUrl);
        audio.playbackRate = Math.max(0.85, Math.min(1.25, settingsRef.current.rate));
        activeAudioRef.current = audio;
        audio.onended = () => {
          activeAudioRef.current = null;
          isSpeakingRef.current = false;
          speakEndCooldownUntilRef.current = Date.now() + 350;
          setIsSpeaking(false);
        };
        audio.onerror = () => {
          activeAudioRef.current = null;
          speakWithBrowserFallback(clean);
        };
        await audio.play();
      } catch {
        speakWithBrowserFallback(clean);
      }
    },
    [speakWithBrowserFallback, stopSpeaking],
  );

  return {
    audioLevel,
    frequencyBars,
    clapArmed: clapArmedUntil > Date.now(),
    micActive,
    micError,
    interimTranscript,
    isTranscribing,
    speechSupported,
    availableVoices,
    isSpeaking,
    startListening,
    stopListening,
    flushAudioNow,
    speak,
    stopSpeaking,
  };
}
