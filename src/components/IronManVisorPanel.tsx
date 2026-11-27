import { FormEvent, useEffect, useRef, useState } from "react";
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  PhoneOff,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
} from "lucide-react";
import { SystemState } from "../types/jarvis";

interface IronManVisorPanelProps {
  systemState: SystemState;
  liveStatus: "disconnected" | "connecting" | "connected";
  liveError: string | null;
  audioLevel: number;
  frequencyBars: number[];
  isModelSpeaking: boolean;
  liveUserText: string;
  liveJarvisText: string;
  onConnectLive: () => Promise<void> | void;
  onDisconnectLive: () => void;
  onStopPlayback: () => void;
  onSendLiveText: (text: string) => boolean;
  onFallbackTextMessage: (text: string) => Promise<void> | void;
}

export function IronManVisorPanel({
  systemState,
  liveStatus,
  liveError,
  audioLevel,
  frequencyBars,
  isModelSpeaking,
  liveUserText,
  liveJarvisText,
  onConnectLive,
  onDisconnectLive,
  onStopPlayback,
  onSendLiveText,
  onFallbackTextMessage,
}: IronManVisorPanelProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  );
  const [commandInput, setCommandInput] = useState("");
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(
        new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const isConnected = liveStatus === "connected";
  const isConnecting = liveStatus === "connecting";
  const isActive = isConnected || systemState === "ATIVO";

  const handleCoreClick = () => {
    if (liveStatus === "disconnected") {
      void onConnectLive();
      return;
    }
    if (isModelSpeaking) {
      onStopPlayback();
    }
  };

  const handleToggleExpand = async () => {
    const next = !isExpanded;
    setIsExpanded(next);
    try {
      if (next && containerRef.current && document.fullscreenEnabled) {
        await containerRef.current.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback to CSS overlay if native fullscreen is blocked
    }
  };

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsExpanded(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = commandInput.trim();
    if (!clean) return;
    setCommandInput("");
    if (!onSendLiveText(clean)) {
      void onFallbackTextMessage(clean);
    }
  };

  const coreScale = isConnected
    ? 1 + Math.min(0.11, (audioLevel / 100) * 0.1 + (isModelSpeaking ? 0.04 : 0))
    : 1;

  return (
    <div
      ref={containerRef}
      className={
        isExpanded
          ? "fixed inset-0 z-50 bg-[#04070C] p-5 sm:p-8 flex flex-col justify-between overflow-hidden"
          : "relative min-h-[calc(100vh-7.5rem)] bg-[#04070C] border border-cyan-500/25 rounded-2xl p-5 sm:p-8 flex flex-col justify-between overflow-hidden"
      }
    >
      {/* Ambient radial HUD illumination */}
      <div
        className="pointer-events-none absolute inset-0 transition-opacity duration-700"
        style={{
          background: isConnected
            ? "radial-gradient(circle at 50% 44%, rgba(34,211,238,0.18) 0%, rgba(6,182,212,0.05) 44%, transparent 74%)"
            : "radial-gradient(circle at 50% 44%, rgba(148,163,184,0.08) 0%, transparent 60%)",
        }}
      />

      {/* Corner HUD Reticle Brackets */}
      <svg className="pointer-events-none absolute top-4 left-4 w-10 h-10" viewBox="0 0 40 40" aria-hidden="true">
        <path d="M2 16 L2 2 L16 2" fill="none" stroke={isConnected ? "#22D3EE" : "#475569"} strokeWidth="1.5" strokeOpacity={isConnected ? "0.75" : "0.45"} />
      </svg>
      <svg className="pointer-events-none absolute top-4 right-4 w-10 h-10" viewBox="0 0 40 40" aria-hidden="true">
        <path d="M24 2 L38 2 L38 16" fill="none" stroke={isConnected ? "#22D3EE" : "#475569"} strokeWidth="1.5" strokeOpacity={isConnected ? "0.75" : "0.45"} />
      </svg>
      <svg className="pointer-events-none absolute bottom-4 left-4 w-10 h-10" viewBox="0 0 40 40" aria-hidden="true">
        <path d="M2 24 L2 38 L16 38" fill="none" stroke={isConnected ? "#22D3EE" : "#475569"} strokeWidth="1.5" strokeOpacity={isConnected ? "0.75" : "0.45"} />
      </svg>
      <svg className="pointer-events-none absolute bottom-4 right-4 w-10 h-10" viewBox="0 0 40 40" aria-hidden="true">
        <path d="M24 38 L38 38 L38 24" fill="none" stroke={isConnected ? "#22D3EE" : "#475569"} strokeWidth="1.5" strokeOpacity={isConnected ? "0.75" : "0.45"} />
      </svg>

      {/* Top Visor Telemetry & Live Session Toggle */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <span className="font-mono tabular-nums text-cyan-200">{clock}</span>
          <span aria-hidden="true">·</span>
          <span className={isConnected ? "text-cyan-300 font-medium" : "text-slate-300 font-medium"}>
            {isConnecting
              ? "Conectando canal de voz ao vivo..."
              : isConnected
                ? isModelSpeaking
                  ? "J.A.R.V.I.S. respondendo"
                  : "Conversa ao Vivo — Fale naturalmente"
                : "Visor em Espera"}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {isConnected ? `Áudio ${audioLevel}%` : "Desconectado"}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {liveStatus === "disconnected" ? (
            <button
              type="button"
              onClick={() => void onConnectLive()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Iniciar Conversa ao Vivo</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onDisconnectLive}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-rose-200 border border-rose-500/30 transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span>Encerrar Sessão</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleToggleExpand()}
            aria-label={isExpanded ? "Reduzir visor" : "Expandir em tela cheia"}
            className="p-2 rounded-lg bg-slate-900/90 text-slate-300 hover:text-cyan-200 border border-slate-800 transition-colors"
          >
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Center Stage: Iron Man Arc Visor + Live Conversation */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center py-6 gap-6">
        <button
          type="button"
          onClick={handleCoreClick}
          className="group relative w-64 h-64 sm:w-80 sm:h-80 flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer"
          aria-label={
            liveStatus === "disconnected"
              ? "Iniciar conversa ao vivo com Jarvis"
              : isModelSpeaking
                ? "Interromper fala do Jarvis"
                : "Conversa ao vivo ativa"
          }
        >
          {/* 24-Bar Radial Audio Spectrum Ring */}
          <svg viewBox="0 0 320 320" className="absolute inset-0 w-full h-full" aria-hidden="true">
            {frequencyBars.map((val, idx) => {
              const angleDeg = idx * 15;
              const barLen = isConnected
                ? 8 + Math.round((val / 100) * 28) + (isModelSpeaking ? 6 : 0)
                : 4;
              const rad = (angleDeg * Math.PI) / 180;
              const r1 = 126;
              const r2 = r1 + barLen;
              return (
                <line
                  key={idx}
                  x1={160 + r1 * Math.cos(rad)}
                  y1={160 + r1 * Math.sin(rad)}
                  x2={160 + r2 * Math.cos(rad)}
                  y2={160 + r2 * Math.sin(rad)}
                  stroke={isConnected ? "#22D3EE" : "#64748B"}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeOpacity={isConnected ? 0.88 : 0.35}
                />
              );
            })}
          </svg>

          {/* Outer Rotating Segmented Reticle */}
          <svg
            viewBox="0 0 320 320"
            className={`absolute inset-0 w-full h-full transition-opacity duration-500 ${
              isConnected ? "hud-rotate-slow opacity-95" : "opacity-35"
            }`}
            aria-hidden="true"
          >
            <circle
              cx="160"
              cy="160"
              r="118"
              fill="none"
              stroke={isConnected ? "#22D3EE" : "#64748B"}
              strokeWidth="1.25"
              strokeDasharray="24 12 6 12"
            />
            <circle
              cx="160"
              cy="160"
              r="104"
              fill="none"
              stroke={isConnected ? "#38BDF8" : "#475569"}
              strokeWidth="0.75"
              strokeDasharray="2 7"
            />
          </svg>

          {/* Inner Counter-Rotating Arc */}
          <svg
            viewBox="0 0 320 320"
            className={`absolute inset-0 w-full h-full transition-opacity duration-500 ${
              isConnected || isConnecting ? "hud-rotate-reverse opacity-90" : "opacity-30"
            }`}
            aria-hidden="true"
          >
            <circle
              cx="160"
              cy="160"
              r="88"
              fill="none"
              stroke={isConnected ? "#22D3EE" : "#64748B"}
              strokeWidth="3"
              strokeDasharray="58 30 20 30"
              strokeLinecap="round"
            />
          </svg>

          {/* Center Interactive Nucleus */}
          <div
            className="relative z-10 w-36 h-36 rounded-full flex flex-col items-center justify-center border transition-all duration-150"
            style={{
              transform: `scale(${coreScale})`,
              borderColor: isConnected
                ? "rgba(34, 211, 238, 0.75)"
                : "rgba(100, 116, 139, 0.35)",
              backgroundColor: isConnected
                ? "rgba(6, 22, 36, 0.92)"
                : "rgba(10, 15, 23, 0.94)",
              boxShadow: isConnected
                ? "inset 0 0 32px rgba(34, 211, 238, 0.25), 0 0 44px rgba(34, 211, 238, 0.22)"
                : "inset 0 0 20px rgba(15, 23, 42, 0.7)",
            }}
          >
            {isModelSpeaking ? (
              <Volume2 className="w-7 h-7 text-cyan-300 mb-1.5" />
            ) : isConnected ? (
              <ShieldCheck className="w-7 h-7 text-cyan-300 mb-1.5" />
            ) : liveStatus === "connecting" ? (
              <Mic className="w-7 h-7 text-cyan-300 animate-pulse mb-1.5" />
            ) : (
              <MicOff className="w-7 h-7 text-slate-300 group-hover:text-cyan-300 transition-colors mb-1.5" />
            )}

            <span
              className={`font-display text-sm font-semibold tracking-[0.22em] ${
                isActive ? "text-cyan-200" : "text-slate-300"
              }`}
            >
              J.A.R.V.I.S.
            </span>

            <span className="text-[11px] text-slate-400 mt-1">
              {isConnecting
                ? "Conectando..."
                : isModelSpeaking
                  ? "Falando..."
                  : isConnected
                    ? "Ouvindo ao vivo"
                    : "Toque p/ Iniciar"}
            </span>
          </div>
        </button>

        {/* Live Subtitles */}
        <div className="w-full max-w-2xl text-center space-y-3 px-2">
          {liveError && (
            <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2 inline-block">
              {liveError}
            </p>
          )}

          {liveStatus === "disconnected" && !liveError && (
            <div className="space-y-1.5">
              <p className="font-display text-lg sm:text-xl text-slate-200">
                Toque no núcleo para iniciar a conversa contínua
              </p>
              <p className="text-xs text-slate-400">
                Igual ao modo ao vivo: basta falar "Acorde Jarvis" e parar de falar — ele responde automaticamente em voz alta.
              </p>
            </div>
          )}

          {isConnected && !liveUserText && !liveJarvisText && (
            <div className="space-y-1">
              <p className="font-display text-lg text-cyan-100">
                Canal aberto. Pode falar agora, como "Acorde Jarvis".
              </p>
              <p className="text-xs text-slate-400">
                Quando você parar de falar, o J.A.R.V.I.S. responde na hora sem precisar clicar em nada.
              </p>
            </div>
          )}

          {(liveUserText || liveJarvisText) && (
            <div className="space-y-2.5">
              {liveUserText && (
                <p className="text-xs text-slate-400">
                  Você: <span className="text-slate-200">"{liveUserText}"</span>
                </p>
              )}

              {liveJarvisText && (
                <p className="font-display text-base sm:text-xl text-cyan-100 leading-relaxed max-w-2xl mx-auto">
                  {liveJarvisText}
                </p>
              )}

              {isModelSpeaking && (
                <button
                  type="button"
                  onClick={onStopPlayback}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium bg-slate-900 text-cyan-200 border border-cyan-500/30 hover:bg-slate-800"
                >
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>Interromper Fala</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Discreet Direct Input */}
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-2xl mx-auto flex items-center gap-2.5"
      >
        <input
          type="text"
          value={commandInput}
          onChange={(e) => setCommandInput(e.target.value)}
          placeholder="Fale naturalmente no microfone ou digite um comando aqui..."
          className="flex-1 bg-[#080E16]/95 border border-cyan-500/25 focus:border-cyan-400 rounded-lg px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!commandInput.trim()}
          className="px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-medium text-sm transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>Enviar</span>
        </button>
      </form>
    </div>
  );
}
