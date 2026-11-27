import { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarEvent,
  ExamGradeRecord,
  KnowledgeDoc,
  ModuleConfig,
  SystemState,
  VoiceTone,
} from "../types/jarvis";
import { formatExamsForPrompt } from "../utils/examCalculations";
import { isSleepPhrase, isWakePhrase } from "./useVoiceEngine";

interface UseLiveJarvisProps {
  tone: VoiceTone;
  voiceName: "Charon" | "Fenrir";
  calendarEvents: CalendarEvent[];
  documents: KnowledgeDoc[];
  examGrades: ExamGradeRecord[];
  modules: ModuleConfig[];
  onStateSync: (state: SystemState) => void;
  onTurnTranscript?: (userText: string, jarvisText: string) => void;
  onAddCalendarEvent?: (ev: Omit<CalendarEvent, "id">) => void;
  onDeleteCalendarEvent?: (title: string, date?: string) => void;
  onAddDocument?: (doc: Omit<KnowledgeDoc, "id" | "updatedAt">) => void;
}

function getLocalIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const WEEKDAY_NAMES_PT = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

function formatDateWithWeekday(dateStr: string): string {
  const clean = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const parsed = new Date(`${clean}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return clean;
  const weekday = parsed.toLocaleDateString("pt-BR", { weekday: "long" });
  return `${clean} (${weekday})`;
}

function getWeekdayNumber(dateStr: string): number {
  const parsed = new Date(`${dateStr.trim()}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getDay();
}

const INITIAL_BARS = new Array<number>(24).fill(0);

function floatTo16BitPcmBase64(floatSamples: Float32Array, inputSampleRate: number): string {
  // Resample to 16kHz if browser AudioContext uses a different hardware rate
  let samples = floatSamples;
  if (inputSampleRate !== 16000) {
    const ratio = inputSampleRate / 16000;
    const newLength = Math.max(1, Math.round(floatSamples.length / ratio));
    const resampled = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
      const srcIdx = i * ratio;
      const idx0 = Math.floor(srcIdx);
      const idx1 = Math.min(floatSamples.length - 1, idx0 + 1);
      const frac = srcIdx - idx0;
      resampled[i] = floatSamples[idx0] * (1 - frac) + floatSamples[idx1] * frac;
    }
    samples = resampled;
  }

  const pcmBuffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(pcmBuffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }

  const bytes = new Uint8Array(pcmBuffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.length / 2);
  const floats = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

export function useLiveJarvis({
  tone,
  voiceName,
  calendarEvents,
  documents,
  examGrades,
  modules,
  onStateSync,
  onTurnTranscript,
  onAddCalendarEvent,
  onDeleteCalendarEvent,
  onAddDocument,
}: UseLiveJarvisProps) {
  const [liveStatus, setLiveStatus] = useState<
    "disconnected" | "connecting" | "connected"
  >("disconnected");
  const [liveError, setLiveError] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [frequencyBars, setFrequencyBars] = useState<number[]>(INITIAL_BARS);
  const [isModelSpeaking, setIsModelSpeaking] = useState(false);
  const [liveUserText, setLiveUserText] = useState("");
  const [liveJarvisText, setLiveJarvisText] = useState("");

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const isReadyRef = useRef(false);

  const userTranscriptRef = useRef("");
  const jarvisTranscriptRef = useRef("");

  const onStateSyncRef = useRef(onStateSync);
  const onTurnTranscriptRef = useRef(onTurnTranscript);
  const onAddCalendarEventRef = useRef(onAddCalendarEvent);
  const onDeleteCalendarEventRef = useRef(onDeleteCalendarEvent);
  const onAddDocumentRef = useRef(onAddDocument);
  useEffect(() => {
    onStateSyncRef.current = onStateSync;
    onTurnTranscriptRef.current = onTurnTranscript;
    onAddCalendarEventRef.current = onAddCalendarEvent;
    onDeleteCalendarEventRef.current = onDeleteCalendarEvent;
    onAddDocumentRef.current = onAddDocument;
  }, [
    onStateSync,
    onTurnTranscript,
    onAddCalendarEvent,
    onDeleteCalendarEvent,
    onAddDocument,
  ]);

  const contextRef = useRef({
    tone,
    voiceName,
    calendarEvents,
    documents,
    examGrades,
    modules,
  });
  useEffect(() => {
    contextRef.current = {
      tone,
      voiceName,
      calendarEvents,
      documents,
      examGrades,
      modules,
    };
  }, [tone, voiceName, calendarEvents, documents, examGrades, modules]);

  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    setIsModelSpeaking(false);
  }, []);

  const disconnectLive = useCallback(() => {
    isReadyRef.current = false;
    setLiveStatus("disconnected");
    setAudioLevel(0);
    setFrequencyBars(INITIAL_BARS);
    stopPlayback();

    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
  }, [stopPlayback]);

  const playPcmChunk = useCallback((base64Data: string) => {
    const outCtx = outputCtxRef.current;
    if (!outCtx) return;

    if (outCtx.state === "suspended") {
      void outCtx.resume();
    }

    const floats = base64PcmToFloat32(base64Data);
    if (floats.length === 0) return;

    const audioBuffer = outCtx.createBuffer(1, floats.length, 24000);
    audioBuffer.copyToChannel(new Float32Array(floats), 0);

    const source = outCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(outCtx.destination);

    const now = outCtx.currentTime;
    const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    setIsModelSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setIsModelSpeaking(false);
      }
    };

    source.start(startAt);
  }, []);

  const connectLive = useCallback(async () => {
    if (wsRef.current) return;
    setLiveError(null);
    setLiveStatus("connecting");
    userTranscriptRef.current = "";
    jarvisTranscriptRef.current = "";
    setLiveUserText("");
    setLiveJarvisText("");

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setLiveError("Microfone indisponível neste navegador.");
      setLiveStatus("disconnected");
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

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;

      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      const outputCtx = new AudioCtx({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;

      if (inputCtx.state === "suspended") await inputCtx.resume();
      if (outputCtx.state === "suspended") await outputCtx.resume();

      const source = inputCtx.createMediaStreamSource(stream);
      const analyser = inputCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.3;
      source.connect(analyser);

      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;
      source.connect(processor);
      // Connect via silent gain node to keep onaudioprocess running without mic loopback echo
      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);

      const freqData = new Uint8Array(analyser.frequencyBinCount);
      const updateMeter = () => {
        if (!streamRef.current) return;
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) sum += freqData[i];
        const avg = sum / Math.max(1, freqData.length);
        setAudioLevel(Math.min(100, Math.round((avg / 128) * 100)));

        const bars: number[] = [];
        for (let b = 0; b < 24; b++) {
          const val = freqData[1 + b * 2] ?? 0;
          bars.push(Math.round((val / 255) * 100));
        }
        setFrequencyBars(bars);

        rafRef.current = requestAnimationFrame(updateMeter);
      };
      rafRef.current = requestAnimationFrame(updateMeter);

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/live`);
      wsRef.current = ws;

      ws.onopen = () => {
        const ctx = contextRef.current;
        const calendarSummary =
          ctx.calendarEvents.length > 0
            ? ctx.calendarEvents
                .map((ev) => {
                  const extras = `${ev.location ? ` | Local: ${ev.location}` : ""}${ev.notes ? ` | Notas: ${ev.notes}` : ""}`;
                  if (ev.recurrence === "weekly") {
                    const wd = ev.recurrenceWeekday ?? getWeekdayNumber(ev.date);
                    const wdName = WEEKDAY_NAMES_PT[wd] ?? "semana";
                    return `- [RECORRENTE TODA SEMANA — Todo(a) ${wdName} para sempre a partir de ${ev.date} às ${ev.time}] ${ev.title}${extras}`;
                  }
                  if (ev.recurrence === "daily") {
                    return `- [RECORRENTE DIÁRIO — Todos os dias para sempre a partir de ${ev.date} às ${ev.time}] ${ev.title}${extras}`;
                  }
                  return `- [${formatDateWithWeekday(ev.date)} às ${ev.time}] ${ev.title}${extras}`;
                })
                .join("\n")
            : "Nenhum compromisso cadastrado.";

        const docsSummary =
          ctx.documents.length > 0
            ? ctx.documents
                .map((d) => `### ${d.title}\n${d.content.slice(0, 3000)}`)
                .join("\n\n")
            : "Nenhum documento anexado.";

        const examsSummary = formatExamsForPrompt(ctx.examGrades);

        const modulesSummary = ctx.modules
          .map((m) => `- ${m.name}: ${m.status}`)
          .join("\n");

        const now = new Date();
        const weekday = now.toLocaleDateString("pt-BR", { weekday: "long" });
        const timeNow = now.toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        });

        ws.send(
          JSON.stringify({
            type: "init",
            context: {
              tone: ctx.tone,
              voiceName: ctx.voiceName,
              localDateTime: `${getLocalIsoDate(now)} (${weekday}), ${timeNow}`,
              calendarSummary,
              docsSummary,
              examsSummary,
              modulesSummary,
            },
          }),
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
            name?: string;
            args?: Record<string, unknown>;
          };

          if (msg.type === "ready") {
            isReadyRef.current = true;
            setLiveStatus("connected");
            return;
          }

          if (msg.type === "toolCall" && msg.name && msg.args) {
            const args = msg.args;
            if (msg.name === "addCalendarEvent") {
              const title = String(args.title ?? "").trim();
              const rawDate = String(args.date ?? "").trim();
              const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
                ? rawDate
                : getLocalIsoDate();
              const rawTime = String(args.time ?? "").trim();
              const time = /^\d{1,2}:\d{2}$/.test(rawTime)
                ? rawTime.padStart(5, "0")
                : "09:00";
              if (title) {
                const rawRec = String(args.recurrence ?? "none");
                const recurrence =
                  rawRec === "weekly" || rawRec === "daily" ? rawRec : "none";
                const rawWeekday = Number(args.recurrenceWeekday);
                const recurrenceWeekday =
                  recurrence === "weekly"
                    ? Number.isInteger(rawWeekday) && rawWeekday >= 0 && rawWeekday <= 6
                      ? rawWeekday
                      : getWeekdayNumber(date)
                    : undefined;
                onAddCalendarEventRef.current?.({
                  title,
                  date,
                  time,
                  location:
                    typeof args.location === "string" && args.location.trim()
                      ? args.location.trim()
                      : undefined,
                  category:
                    typeof args.category === "string" && args.category.trim()
                      ? args.category.trim()
                      : "Pessoal",
                  notes:
                    typeof args.notes === "string" && args.notes.trim()
                      ? args.notes.trim()
                      : undefined,
                  recurrence: recurrence !== "none" ? recurrence : undefined,
                  recurrenceWeekday,
                });
              }
            } else if (msg.name === "deleteCalendarEvent") {
              const title = String(args.title ?? "").trim();
              const date =
                typeof args.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.date.trim())
                  ? args.date.trim()
                  : undefined;
              if (title) {
                onDeleteCalendarEventRef.current?.(title, date);
              }
            } else if (msg.name === "saveKnowledgeNote") {
              const title = String(args.title ?? "").trim();
              const content = String(args.content ?? "").trim();
              const rawType = String(args.type ?? "texto");
              const docType: KnowledgeDoc["type"] =
                rawType === "tabela" || rawType === "calendario" ? rawType : "texto";
              if (title && content) {
                onAddDocumentRef.current?.({
                  title,
                  type: docType,
                  content,
                });
              }
            }
            return;
          }

          if (msg.type === "audio" && msg.data) {
            playPcmChunk(msg.data);
            return;
          }

          if (msg.type === "inputTranscript" && msg.text) {
            // New user turn starting -> reset previous assistant display if complete
            if (jarvisTranscriptRef.current) {
              jarvisTranscriptRef.current = "";
            }
            userTranscriptRef.current = `${userTranscriptRef.current}${msg.text}`;
            const currentUser = userTranscriptRef.current.trim();
            setLiveUserText(currentUser);

            if (isWakePhrase(currentUser)) {
              onStateSyncRef.current("ATIVO");
            } else if (isSleepPhrase(currentUser)) {
              onStateSyncRef.current("STANDBY");
            }
            return;
          }

          if (msg.type === "outputTranscript" && msg.text) {
            onStateSyncRef.current("ATIVO");
            jarvisTranscriptRef.current = `${jarvisTranscriptRef.current}${msg.text}`;
            setLiveJarvisText(jarvisTranscriptRef.current.trim());
            return;
          }

          if (msg.type === "interrupted") {
            stopPlayback();
            return;
          }

          if (msg.type === "turnComplete") {
            const finalU = userTranscriptRef.current.trim();
            const finalJ = jarvisTranscriptRef.current.trim();
            if (finalU || finalJ) {
              onTurnTranscriptRef.current?.(finalU, finalJ);
            }
            userTranscriptRef.current = "";
            return;
          }

          if (msg.type === "error") {
            setLiveError(
              msg.message || "Falha na sessão de conversa em tempo real.",
            );
            disconnectLive();
            return;
          }

          if (msg.type === "closed") {
            disconnectLive();
          }
        } catch {
          // Ignore malformed ws frames
        }
      };

      ws.onerror = () => {
        setLiveError("Não foi possível conectar ao canal de voz em tempo real.");
        disconnectLive();
      };

      ws.onclose = () => {
        if (isReadyRef.current) {
          disconnectLive();
        }
      };

      processor.onaudioprocess = (e) => {
        if (!isReadyRef.current || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          return;
        }
        const channelData = e.inputBuffer.getChannelData(0);
        const base64 = floatTo16BitPcmBase64(channelData, inputCtx.sampleRate);
        wsRef.current.send(JSON.stringify({ type: "audio", audio: base64 }));
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setLiveError(
        msg.includes("Permission") || msg.includes("NotAllowed")
          ? "Permissão do microfone negada. Autorize no navegador para conversar por voz."
          : "Não foi possível iniciar o microfone para conversa ao vivo.",
      );
      disconnectLive();
    }
  }, [disconnectLive, playPcmChunk, stopPlayback]);

  const sendLiveText = useCallback((text: string) => {
    const clean = text.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return false;
    }
    userTranscriptRef.current = clean;
    jarvisTranscriptRef.current = "";
    setLiveUserText(clean);
    setLiveJarvisText("");
    wsRef.current.send(JSON.stringify({ type: "text", text: clean }));
    return true;
  }, []);

  useEffect(() => {
    return () => {
      disconnectLive();
    };
  }, [disconnectLive]);

  return {
    liveStatus,
    liveError,
    audioLevel,
    frequencyBars,
    isModelSpeaking,
    liveUserText,
    liveJarvisText,
    connectLive,
    disconnectLive,
    stopPlayback,
    sendLiveText,
  };
}
