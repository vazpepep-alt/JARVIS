import { FormEvent, useEffect, useRef, useState } from "react";
import {
  Hand,
  Mic,
  MicOff,
  Power,
  Send,
  Sparkles,
  VolumeX,
} from "lucide-react";
import { ChatMessage, SystemState } from "../types/jarvis";
import { ArcCoreVisualizer } from "./ArcCoreVisualizer";

interface HudPanelProps {
  systemState: SystemState;
  messages: ChatMessage[];
  isProcessing: boolean;
  audioLevel: number;
  micActive: boolean;
  micError: string | null;
  clapArmed: boolean;
  interimTranscript: string;
  isTranscribing: boolean;
  speechSupported: boolean;
  isSpeaking: boolean;
  calendarCount: number;
  documentsCount: number;
  onToggleMic: () => void;
  onSimulateClapWake: () => void;
  onToggleSystemState: () => void;
  onSendMessage: (
    text: string,
    trigger?: ChatMessage["trigger"],
  ) => Promise<void> | void;
  onStopSpeaking: () => void;
  onNavigateTab: (tab: "exams" | "database" | "settings") => void;
}

const QUICK_COMMANDS = [
  { label: "Agenda de hoje", prompt: "Quais são os meus compromissos para hoje?", trigger: "comando-rapido" as const },
  { label: "Minhas provas e notas", prompt: "Qual é o resumo e o total das minhas provas e trabalhos cadastrados?", trigger: "comando-rapido" as const },
  { label: "Resumir base pessoal", prompt: "Faça um resumo dos documentos e dados que tenho na base pessoal.", trigger: "comando-rapido" as const },
  { label: "Configurar WhatsApp", prompt: "Como configurar e ativar a função do WhatsApp no J.A.R.V.I.S.?", trigger: "comando-rapido" as const },
  { label: "Entrar em espera", prompt: "J.A.R.V.I.S., entrar em espera.", trigger: "comando-rapido" as const },
];

export function HudPanel({
  systemState,
  messages,
  isProcessing,
  audioLevel,
  micActive,
  micError,
  clapArmed,
  interimTranscript,
  isTranscribing,
  speechSupported,
  isSpeaking,
  calendarCount,
  documentsCount,
  onToggleMic,
  onSimulateClapWake,
  onToggleSystemState,
  onSendMessage,
  onStopSpeaking,
  onNavigateTab,
}: HudPanelProps) {
  const [inputValue, setInputValue] = useState("");
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isProcessing]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isProcessing) return;
    setInputValue("");
    void onSendMessage(trimmed, "texto");
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      {/* Left Column: HUD Core & Voice / Clap Trigger Console */}
      <section className="lg:col-span-5 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Núcleo de Escuta e Ativação
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {systemState === "STANDBY"
                  ? "Bata palma e diga \"acorde\" para ativar."
                  : "Pronto para comandos de voz ou texto."}
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleSystemState}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                systemState === "ATIVO"
                  ? "bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700"
                  : "bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 border border-cyan-400/35"
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{systemState === "ATIVO" ? "Dormir" : "Acordar"}</span>
            </button>
          </div>

          <ArcCoreVisualizer
            systemState={systemState}
            audioLevel={audioLevel}
            micActive={micActive}
            clapArmed={clapArmed}
            isSpeaking={isSpeaking}
            isProcessing={isProcessing}
          />

          {/* Real-time Audio Level Meter & Controls */}
          <div className="mt-2 pt-4 border-t border-slate-800/80 space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <span>Nível acústico do microfone</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {micActive ? `${audioLevel}%` : "Desligado"}
                </span>
              </div>
              <div className="h-2 w-full bg-slate-900 rounded-full overflow-hidden border border-slate-800">
                <div
                  className={`h-full transition-all duration-100 ${
                    clapArmed
                      ? "bg-amber-400"
                      : audioLevel > 65
                        ? "bg-cyan-300"
                        : "bg-cyan-500"
                  }`}
                  style={{ width: `${micActive ? Math.max(4, audioLevel) : 0}%` }}
                />
              </div>
            </div>

            {micError && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
                {micError}
              </p>
            )}

            {!speechSupported && micActive && (
              <p className="text-xs text-slate-400 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2">
                Escuta automática ativa: basta falar e pausar brevemente que o J.A.R.V.I.S. responde sozinho.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onToggleMic}
                className={`px-4 py-2.5 rounded-lg text-xs font-medium transition-colors flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  micActive
                    ? "bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                    : "bg-slate-800/90 text-slate-200 hover:bg-slate-800 border border-slate-700"
                }`}
              >
                {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span>{micActive ? "Parar Escuta" : "Ativar Microfone"}</span>
              </button>

              <button
                type="button"
                onClick={onSimulateClapWake}
                className="px-4 py-2.5 rounded-lg text-xs font-medium bg-cyan-500/12 text-cyan-200 hover:bg-cyan-500/20 border border-cyan-400/30 transition-colors flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <Hand className="w-4 h-4" />
                <span>Simular Palma + Acorde</span>
              </button>
            </div>
          </div>
        </div>

        {/* Memory & Shortcut Footer */}
        <div className="mt-5 pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="tabular-nums text-slate-300 font-medium">
              {calendarCount} eventos
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-slate-300 font-medium">
              {documentsCount} arquivos na base
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigateTab("exams")}
              className="text-cyan-300 hover:text-cyan-200 underline-offset-4 hover:underline whitespace-nowrap"
            >
              Provas & Notas
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab("database")}
              className="text-cyan-300 hover:text-cyan-200 underline-offset-4 hover:underline whitespace-nowrap"
            >
              Base
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab("settings")}
              className="text-cyan-300 hover:text-cyan-200 underline-offset-4 hover:underline whitespace-nowrap"
            >
              WhatsApp & Funções
            </button>
          </div>
        </div>
      </section>

      {/* Right Column: Dialogue & Command Terminal */}
      <section className="lg:col-span-7 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 flex flex-col min-h-[540px] max-h-[680px]">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              Canal de Comunicação J.A.R.V.I.S.
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Conhecimento geral, consulta à agenda e suporte de configuração.
            </p>
          </div>

          {isSpeaking && (
            <button
              type="button"
              onClick={onStopSpeaking}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-cyan-200 hover:bg-slate-700 border border-cyan-500/30 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Silenciar Voz</span>
            </button>
          )}
        </div>

        {/* Message List */}
        <div className="flex-1 overflow-y-auto py-4 pr-1 space-y-4">
          {messages.map((msg) => {
            const isUser = msg.role === "user";
            const isSystem = msg.role === "system";

            if (isSystem) {
              return (
                <div
                  key={msg.id}
                  className="text-center text-xs text-slate-400 py-1.5 border-y border-slate-800/60"
                >
                  <span>{msg.content}</span>
                  <span className="mx-2" aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{msg.timestamp}</span>
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
              >
                <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1 px-1">
                  <span className={isUser ? "text-slate-300 font-medium" : "text-cyan-300 font-medium"}>
                    {isUser ? "Você" : "J.A.R.V.I.S."}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{msg.timestamp}</span>
                  {msg.trigger === "palma-acorde" && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-300">Palma + Acorde</span>
                    </>
                  )}
                  {msg.trigger === "voz" && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-cyan-300">Voz</span>
                    </>
                  )}
                </div>

                <div
                  className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    isUser
                      ? "bg-slate-800/90 text-slate-100 border border-slate-700/80"
                      : "bg-[#111B27] text-slate-100 border border-cyan-500/20"
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            );
          })}

          {interimTranscript && (
            <div className="flex flex-col items-end">
              <div className="max-w-[85%] rounded-xl px-4 py-2.5 text-sm text-cyan-200/80 bg-cyan-950/30 border border-cyan-500/20 italic">
                Ouvindo: "{interimTranscript}..."
              </div>
            </div>
          )}

          {isTranscribing && (
            <div className="flex flex-col items-end">
              <div className="max-w-[85%] rounded-xl px-4 py-2.5 text-sm text-cyan-300 bg-cyan-950/30 border border-cyan-500/20">
                Transcrevendo áudio...
              </div>
            </div>
          )}

          {isProcessing && (
            <div className="flex flex-col items-start">
              <div className="text-[11px] text-cyan-300 font-medium mb-1 px-1">
                J.A.R.V.I.S.
              </div>
              <div className="rounded-xl px-4 py-3 text-sm text-slate-300 bg-[#111B27] border border-cyan-500/20 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-cyan-300 animate-spin" />
                <span>Analisando base e formulando resposta...</span>
              </div>
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Quick Command Suggestions */}
        <div className="pt-3 pb-2.5 border-t border-slate-800/80 flex items-center gap-2 overflow-x-auto">
          {QUICK_COMMANDS.map((cmd) => (
            <button
              key={cmd.label}
              type="button"
              disabled={isProcessing}
              onClick={() => void onSendMessage(cmd.prompt, cmd.trigger)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-slate-300 hover:text-cyan-200 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/30 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {cmd.label}
            </button>
          ))}
        </div>

        {/* Input Form */}
        <form onSubmit={handleSubmit} className="mt-1 flex items-center gap-2.5">
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder={
              systemState === "STANDBY"
                ? "Digite 'acorde' para ativar ou envie um comando..."
                : "Pergunte ao J.A.R.V.I.S. sobre sua agenda, arquivos ou qualquer assunto..."
            }
            className="flex-1 bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!inputValue.trim() || isProcessing}
            className="px-4 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-medium text-sm transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <Send className="w-4 h-4" />
            <span>Enviar</span>
          </button>
        </form>
      </section>
    </div>
  );
}
