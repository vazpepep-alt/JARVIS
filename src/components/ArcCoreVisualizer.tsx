import { Activity, Ear, Moon, ShieldCheck, Volume2 } from "lucide-react";
import { SystemState } from "../types/jarvis";

interface ArcCoreVisualizerProps {
  systemState: SystemState;
  audioLevel: number;
  micActive: boolean;
  clapArmed: boolean;
  isSpeaking: boolean;
  isProcessing: boolean;
}

export function ArcCoreVisualizer({
  systemState,
  audioLevel,
  micActive,
  clapArmed,
  isSpeaking,
  isProcessing,
}: ArcCoreVisualizerProps) {
  const isActive = systemState === "ATIVO";
  const dynamicScale = isActive
    ? 1 + Math.min(0.08, (audioLevel / 100) * 0.08 + (isSpeaking ? 0.03 : 0))
    : clapArmed
      ? 1.03
      : 1;

  return (
    <div className="flex flex-col items-center justify-center py-4 select-none">
      <div className="relative w-56 h-56 sm:w-64 sm:h-64 flex items-center justify-center">
        {/* Ambient radial core illumination */}
        <div
          className="absolute inset-4 rounded-full transition-opacity duration-500 pointer-events-none"
          style={{
            background: isActive
              ? "radial-gradient(circle, rgba(34,211,238,0.22) 0%, rgba(6,182,212,0.06) 52%, transparent 74%)"
              : clapArmed
                ? "radial-gradient(circle, rgba(245,158,11,0.20) 0%, rgba(245,158,11,0.04) 55%, transparent 74%)"
                : "radial-gradient(circle, rgba(148,163,184,0.08) 0%, transparent 68%)",
            opacity: isActive ? 1 : 0.7,
          }}
        />

        {/* Outer rotating segmented ring */}
        <svg
          viewBox="0 0 240 240"
          className={`absolute inset-0 w-full h-full transition-opacity duration-500 ${
            isActive ? "hud-rotate-slow opacity-95" : "opacity-35"
          }`}
          aria-hidden="true"
        >
          <circle
            cx="120"
            cy="120"
            r="110"
            fill="none"
            stroke={isActive ? "#22D3EE" : clapArmed ? "#F59E0B" : "#64748B"}
            strokeWidth="1.25"
            strokeDasharray="18 10 4 10"
            strokeOpacity="0.65"
          />
          <circle
            cx="120"
            cy="120"
            r="98"
            fill="none"
            stroke={isActive ? "#06B6D4" : "#475569"}
            strokeWidth="0.75"
            strokeDasharray="2 6"
            strokeOpacity="0.55"
          />
        </svg>

        {/* Inner counter-rotating telemetry arc */}
        <svg
          viewBox="0 0 240 240"
          className={`absolute inset-0 w-full h-full transition-opacity duration-500 ${
            isActive || isProcessing ? "hud-rotate-reverse opacity-90" : "opacity-30"
          }`}
          aria-hidden="true"
        >
          <circle
            cx="120"
            cy="120"
            r="80"
            fill="none"
            stroke={isActive ? "#38BDF8" : clapArmed ? "#F59E0B" : "#64748B"}
            strokeWidth="2.5"
            strokeDasharray="48 28 16 28"
            strokeLinecap="round"
            strokeOpacity={isActive ? "0.85" : "0.4"}
          />
          <circle
            cx="120"
            cy="120"
            r="64"
            fill="none"
            stroke={isActive ? "#22D3EE" : "#475569"}
            strokeWidth="1"
            strokeOpacity="0.4"
          />
        </svg>

        {/* Reactive center nucleus */}
        <div
          className="relative z-10 w-28 h-28 rounded-full flex flex-col items-center justify-center border transition-all duration-200"
          style={{
            transform: `scale(${dynamicScale})`,
            borderColor: isActive
              ? "rgba(34, 211, 238, 0.55)"
              : clapArmed
                ? "rgba(245, 158, 11, 0.55)"
                : "rgba(100, 116, 139, 0.3)",
            backgroundColor: isActive
              ? "rgba(8, 22, 34, 0.92)"
              : "rgba(11, 16, 24, 0.92)",
            boxShadow: isActive
              ? "inset 0 0 24px rgba(34, 211, 238, 0.18), 0 0 28px rgba(34, 211, 238, 0.14)"
              : "inset 0 0 16px rgba(15, 23, 42, 0.6)",
          }}
        >
          {isProcessing ? (
            <Activity className="w-6 h-6 text-cyan-300 mb-1" />
          ) : isSpeaking ? (
            <Volume2 className="w-6 h-6 text-cyan-300 mb-1" />
          ) : isActive ? (
            <ShieldCheck className="w-6 h-6 text-cyan-300 mb-1" />
          ) : clapArmed ? (
            <Ear className="w-6 h-6 text-amber-400 mb-1" />
          ) : (
            <Moon className="w-6 h-6 text-slate-400 mb-1" />
          )}

          <span
            className={`font-display text-xs font-semibold tracking-[0.18em] ${
              isActive
                ? "text-cyan-200"
                : clapArmed
                  ? "text-amber-300"
                  : "text-slate-400"
            }`}
          >
            {isActive ? "ATIVO" : "STANDBY"}
          </span>
        </div>
      </div>

      {/* Explicit state descriptor */}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
        <span className={isActive ? "text-cyan-300 font-medium" : "text-slate-300 font-medium"}>
          {isActive
            ? isProcessing
              ? "Processando solicitação"
              : isSpeaking
                ? "Respondendo por voz"
                : "Sistemas online"
            : clapArmed
              ? "Palma detectada — diga 'acorde'"
              : "Em espera"}
        </span>
        <span aria-hidden="true">·</span>
        <span>{micActive ? "Microfone em escuta" : "Escuta manual"}</span>
      </div>
    </div>
  );
}
