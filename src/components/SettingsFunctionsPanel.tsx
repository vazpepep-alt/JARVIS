import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageSquareShare,
  PauseCircle,
  Send,
  Settings2,
  ShieldAlert,
  Volume2,
} from "lucide-react";
import {
  CalendarEvent,
  ExamGradeRecord,
  ModuleConfig,
  ModuleStatus,
  VoiceSettings,
  VoiceTone,
} from "../types/jarvis";
import { computeExamSummary, formatGradeNumber } from "../utils/examCalculations";

interface SettingsFunctionsPanelProps {
  voiceSettings: VoiceSettings;
  availableVoices: SpeechSynthesisVoice[];
  modules: ModuleConfig[];
  calendarEvents: CalendarEvent[];
  examGrades: ExamGradeRecord[];
  onUpdateVoiceSettings: (patch: Partial<VoiceSettings>) => void;
  onTestVoice: () => void;
  onUpdateModuleStatus: (id: string, status: ModuleStatus) => void;
  onUpdateModuleConfig: (
    id: string,
    patch: Partial<ModuleConfig["customConfig"]>,
  ) => void;
  onAskJarvis: (question: string) => void;
}

const TONE_OPTIONS: Array<{ value: VoiceTone; label: string; desc: string }> = [
  {
    value: "formal",
    label: "Formal e Sofisticado",
    desc: "Calmo, refinado e prestativo ao estilo J.A.R.V.I.S.",
  },
  {
    value: "direto",
    label: "Objetivo e Direto",
    desc: "Respostas concisas, sem rodeios, focadas em fatos.",
  },
  {
    value: "didatico",
    label: "Didático e Detalhado",
    desc: "Explicações completas com passo a passo e exemplos.",
  },
];

function StatusBadge({ status }: { status: ModuleStatus }) {
  if (status === "Ativada") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
        <CheckCircle2 className="w-3.5 h-3.5" />
        <span>Ativada</span>
      </span>
    );
  }
  if (status === "Em configuração") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300">
        <Settings2 className="w-3.5 h-3.5" />
        <span>Em configuração</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
      <PauseCircle className="w-3.5 h-3.5" />
      <span>Desativada</span>
    </span>
  );
}

export function SettingsFunctionsPanel({
  voiceSettings,
  availableVoices,
  modules,
  calendarEvents,
  examGrades,
  onUpdateVoiceSettings,
  onTestVoice,
  onUpdateModuleStatus,
  onUpdateModuleConfig,
  onAskJarvis,
}: SettingsFunctionsPanelProps) {
  const [selectedModuleId, setSelectedModuleId] = useState<string>(
    modules[0]?.id ?? "whatsapp",
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "unsupported",
  );
  const [whatsappTemplateType, setWhatsappTemplateType] = useState<
    "summary" | "grades" | "custom"
  >("summary");
  const [whatsappCustomDraft, setWhatsappCustomDraft] = useState("");
  const [webhookSending, setWebhookSending] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null);

  const selectedModule =
    modules.find((m) => m.id === selectedModuleId) ?? modules[0];

  const handleCopyTemplate = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRequestNotifications = async () => {
    if (typeof Notification === "undefined") return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
  };

  const buildWhatsappMessage = (mod: ModuleConfig): string => {
    if (whatsappTemplateType === "custom") {
      return (
        whatsappCustomDraft.trim() ||
        mod.customConfig.whatsappCustomNote?.trim() ||
        "Olá! Mensagem enviada via J.A.R.V.I.S."
      );
    }

    const lines: string[] = ["*J.A.R.V.I.S. — Resumo Atualizado*"];
    const includeAgenda =
      whatsappTemplateType === "summary" &&
      mod.customConfig.whatsappIncludeAgenda !== false;
    const includeGrades =
      whatsappTemplateType === "grades" ||
      (whatsappTemplateType === "summary" &&
        mod.customConfig.whatsappIncludeGrades !== false);

    if (includeAgenda) {
      lines.push("");
      lines.push("*Agenda Pessoal:*");
      if (calendarEvents.length === 0) {
        lines.push("- Nenhum compromisso cadastrado.");
      } else {
        for (const ev of calendarEvents.slice(0, 8)) {
          lines.push(`- ${ev.date} às ${ev.time}: ${ev.title}`);
        }
      }
    }

    if (includeGrades) {
      lines.push("");
      lines.push("*Provas e Notas:*");
      if (examGrades.length === 0) {
        lines.push("- Nenhuma tabela de notas cadastrada.");
      } else {
        for (const rec of examGrades.slice(0, 6)) {
          const sum = computeExamSummary(rec);
          const maxTxt = sum.hasMaxScores
            ? ` / ${formatGradeNumber(sum.totalMaxScore)}`
            : "";
          lines.push(
            `- ${rec.subject}: Total ${formatGradeNumber(sum.totalScore)}${maxTxt} (Média ${formatGradeNumber(sum.simpleAverage)})`,
          );
        }
      }
    }

    return lines.join("\n");
  };

  const sanitizePhoneDigits = (raw?: string): string => {
    const digits = (raw ?? "").replace(/\D/g, "");
    return digits.length >= 10 && digits.length <= 15 ? digits : "";
  };

  const handleSendWhatsappWebhook = async (mod: ModuleConfig, msgText: string) => {
    const webhookUrl = mod.customConfig.whatsappWebhookUrl?.trim() ?? "";
    if (!webhookUrl) {
      setWebhookStatus("Informe uma URL HTTPS de webhook antes de disparar.");
      return;
    }
    setWebhookSending(true);
    setWebhookStatus(null);
    try {
      const res = await fetch("/api/jarvis/whatsapp-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webhookUrl,
          phone: sanitizePhoneDigits(mod.customConfig.whatsappPhone),
          message: msgText,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setWebhookStatus(data.error || "Falha ao enviar para o webhook.");
      } else {
        setWebhookStatus("Mensagem enviada com sucesso para o webhook configurado.");
      }
    } catch {
      setWebhookStatus("Erro de rede ao acionar o webhook do WhatsApp.");
    } finally {
      setWebhookSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Voice, Listening & Tone Controls */}
      <section className="bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-800/80">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Voz, Escuta e Personalidade
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Ajuste o tom de resposta, síntese de voz em português e sensibilidade do detector de palma.
            </p>
          </div>
          <button
            type="button"
            onClick={onTestVoice}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 flex items-center gap-2 whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-4 h-4" />
            <span>Testar Voz</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Tone Selection */}
          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-300">
              Tom de Comunicação
            </label>
            <div className="space-y-2">
              {TONE_OPTIONS.map((opt) => {
                const active = voiceSettings.tone === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdateVoiceSettings({ tone: opt.value })}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      active
                        ? "bg-cyan-500/12 border-cyan-400/45 text-slate-100"
                        : "bg-[#080D14] border-slate-800 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Speech Synthesis Controls */}
          <div className="space-y-4 bg-[#080D14] border border-slate-800 rounded-lg p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-200">
                Resposta por Voz (TTS)
              </span>
              <button
                type="button"
                onClick={() =>
                  onUpdateVoiceSettings({ ttsEnabled: !voiceSettings.ttsEnabled })
                }
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  voiceSettings.ttsEnabled
                    ? "bg-cyan-500 text-slate-950"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {voiceSettings.ttsEnabled ? "Ativada" : "Desativada"}
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Motor e Timbre da Voz
              </label>
              <select
                value={
                  voiceSettings.ttsEngine === "navegador"
                    ? "navegador"
                    : voiceSettings.neuralVoice
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "navegador") {
                    onUpdateVoiceSettings({ ttsEngine: "navegador" });
                  } else {
                    onUpdateVoiceSettings({
                      ttsEngine: "neural",
                      neuralVoice: val as "Charon" | "Fenrir",
                    });
                  }
                }}
                className="w-full bg-[#0D141D] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
              >
                <option value="Charon">Voz Neural J.A.R.V.I.S. — Grave e Serena (Charon)</option>
                <option value="Fenrir">Voz Neural J.A.R.V.I.S. — Grave e Firme (Fenrir)</option>
                <option value="navegador">Voz Nativa do Navegador</option>
              </select>
            </div>

            {voiceSettings.ttsEngine === "navegador" && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Voz do Sistema (Navegador)
                </label>
                <select
                  value={voiceSettings.voiceURI}
                  onChange={(e) =>
                    onUpdateVoiceSettings({ voiceURI: e.target.value })
                  }
                  className="w-full bg-[#0D141D] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-400"
                >
                  <option value="">Automática Masculina (pt-BR)</option>
                  {availableVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                <span>Velocidade da fala</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {voiceSettings.rate.toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min="0.8"
                max="1.35"
                step="0.02"
                value={voiceSettings.rate}
                onChange={(e) =>
                  onUpdateVoiceSettings({ rate: Number(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                <span>Entonação / Grave (Fallback Navegador)</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {voiceSettings.pitch.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min="0.5"
                max="1.15"
                step="0.02"
                value={voiceSettings.pitch}
                onChange={(e) =>
                  onUpdateVoiceSettings({ pitch: Number(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
            </div>
          </div>

          {/* Clap & Wake Word Controls */}
          <div className="space-y-4 bg-[#080D14] border border-slate-800 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-200">
              Detecção de Palma e Despertar
            </div>

            <div>
              <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                <span>Sensibilidade à Palma / Som Forte</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {voiceSettings.clapSensitivity}%
                </span>
              </div>
              <input
                type="range"
                min="20"
                max="95"
                step="1"
                value={voiceSettings.clapSensitivity}
                onChange={(e) =>
                  onUpdateVoiceSettings({
                    clapSensitivity: Number(e.target.value),
                  })
                }
                className="w-full accent-cyan-400"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Valores maiores detectam palmas mais suaves a distância.
              </p>
            </div>

            <div className="flex items-start justify-between gap-3 pt-2 border-t border-slate-800/80">
              <div>
                <div className="text-xs text-slate-200 font-medium">
                  Exigir palma antes de "acorde"
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Com esta opção ativa, o comando curto "acorde" só ativa após detectar som forte ("Jarvis, acorde" funciona sempre).
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateVoiceSettings({
                    requireClapBeforeWake: !voiceSettings.requireClapBeforeWake,
                  })
                }
                className={`px-3 py-1 rounded-md text-xs font-medium shrink-0 transition-colors ${
                  voiceSettings.requireClapBeforeWake
                    ? "bg-cyan-500 text-slate-950"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {voiceSettings.requireClapBeforeWake ? "Sim" : "Não"}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Modular Functions & External Services Center */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left List of Modules */}
        <div className="lg:col-span-5 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-3">
          <div className="pb-3 border-b border-slate-800/80">
            <h2 className="font-display text-base font-semibold text-slate-100">
              Central de Funções e Serviços
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Gerencie integrações como WhatsApp, lembretes e automações externas.
            </p>
          </div>

          <div className="space-y-2">
            {modules.map((mod) => {
              const isSelected = mod.id === selectedModule?.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => setSelectedModuleId(mod.id)}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                    isSelected
                      ? "bg-cyan-500/10 border-cyan-400/45"
                      : "bg-[#080D14] border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-400">{mod.category}</span>
                    <StatusBadge status={mod.status} />
                  </div>
                  <div className="text-sm font-semibold text-slate-100 mt-1">
                    {mod.name}
                  </div>
                  <p className="text-xs text-slate-400 mt-1 line-clamp-2">
                    {mod.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Detailed Configurator */}
        {selectedModule && (
          <div className="lg:col-span-7 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800/80">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{selectedModule.category}</span>
                  <span aria-hidden="true">·</span>
                  <StatusBadge status={selectedModule.status} />
                </div>
                <h3 className="font-display text-lg font-semibold text-slate-100 mt-1">
                  {selectedModule.name}
                </h3>
              </div>

              <div className="flex items-center gap-1 p-1 bg-[#080D14] border border-slate-800 rounded-lg">
                {(["Ativada", "Em configuração", "Desativada"] as ModuleStatus[]).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => onUpdateModuleStatus(selectedModule.id, st)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        selectedModule.status === st
                          ? "bg-cyan-500 text-slate-950"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {st}
                    </button>
                  ),
                )}
              </div>
            </div>

            {/* Transparency & Security Notice */}
            <div
              className={`rounded-lg p-3.5 border text-xs leading-relaxed flex items-start gap-2.5 ${
                selectedModule.requiresExternalAutomation
                  ? "bg-amber-500/8 border-amber-500/25 text-amber-200/90"
                  : "bg-cyan-500/8 border-cyan-500/25 text-cyan-100/90"
              }`}
            >
              {selectedModule.requiresExternalAutomation ? (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
              )}
              <div>
                <span className="font-semibold block mb-0.5">
                  {selectedModule.requiresExternalAutomation
                    ? "Requer ferramenta externa fora do navegador"
                    : "Execução local segura no navegador"}
                </span>
                {selectedModule.externalNote}
              </div>
            </div>

            {/* Editable Operational Parameters (no passwords/tokens) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#080D14] border border-slate-800 rounded-lg p-4">
              {selectedModule.customConfig.targetContactOrChannel !== undefined && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Canal / Grupo de Destino
                  </label>
                  <input
                    type="text"
                    value={selectedModule.customConfig.targetContactOrChannel}
                    onChange={(e) =>
                      onUpdateModuleConfig(selectedModule.id, {
                        targetContactOrChannel: e.target.value,
                      })
                    }
                    className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none"
                  />
                </div>
              )}

              {selectedModule.customConfig.scheduleTime !== undefined && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Horário Preferencial
                  </label>
                  <input
                    type="time"
                    value={selectedModule.customConfig.scheduleTime}
                    onChange={(e) =>
                      onUpdateModuleConfig(selectedModule.id, {
                        scheduleTime: e.target.value,
                      })
                    }
                    className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums focus:outline-none"
                  />
                </div>
              )}

              {selectedModule.customConfig.summaryFrequency !== undefined && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Frequência de Execução
                  </label>
                  <input
                    type="text"
                    value={selectedModule.customConfig.summaryFrequency}
                    onChange={(e) =>
                      onUpdateModuleConfig(selectedModule.id, {
                        summaryFrequency: e.target.value,
                      })
                    }
                    className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none"
                  />
                </div>
              )}

              {selectedModule.id === "lembretes" && (
                <div className="flex items-end">
                  <button
                    type="button"
                    onClick={() => void handleRequestNotifications()}
                    className="w-full px-3 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors"
                  >
                    {notifPermission === "granted"
                      ? "Notificações do navegador autorizadas"
                      : "Autorizar Notificações do Navegador"}
                  </button>
                </div>
              )}
            </div>

            {selectedModule.id === "whatsapp" && (() => {
              const phoneDigits = sanitizePhoneDigits(selectedModule.customConfig.whatsappPhone);
              const mode = selectedModule.customConfig.whatsappMode ?? "link";
              const composedMessage = buildWhatsappMessage(selectedModule);
              const waHref = phoneDigits
                ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(composedMessage)}`
                : `https://wa.me/?text=${encodeURIComponent(composedMessage)}`;

              return (
                <div className="bg-[#080D14] border border-cyan-500/25 rounded-lg p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-semibold text-slate-100">
                        Configuração Direta do WhatsApp
                      </h4>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Configure seu número e escolha abrir direto no WhatsApp ou enviar via Webhook externo.
                      </p>
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-[#0D141D] border border-slate-800 rounded-lg">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateModuleConfig("whatsapp", { whatsappMode: "link" })
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                          mode === "link"
                            ? "bg-cyan-500 text-slate-950"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        WhatsApp Direto
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateModuleConfig("whatsapp", { whatsappMode: "webhook" })
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                          mode === "webhook"
                            ? "bg-cyan-500 text-slate-950"
                            : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        Webhook Externo
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Número do WhatsApp (DDI + DDD + Número)
                      </label>
                      <input
                        type="tel"
                        value={selectedModule.customConfig.whatsappPhone ?? ""}
                        onChange={(e) =>
                          onUpdateModuleConfig("whatsapp", {
                            whatsappPhone: e.target.value,
                          })
                        }
                        placeholder="Ex: +55 11 99999-9999"
                        className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums placeholder:text-slate-500 focus:outline-none"
                      />
                    </div>

                    {mode === "webhook" ? (
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          URL HTTPS do Webhook (n8n / Make / API)
                        </label>
                        <input
                          type="url"
                          value={selectedModule.customConfig.whatsappWebhookUrl ?? ""}
                          onChange={(e) =>
                            onUpdateModuleConfig("whatsapp", {
                              whatsappWebhookUrl: e.target.value,
                            })
                          }
                          placeholder="https://seu-webhook.exemplo.com/whatsapp"
                          className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono placeholder:text-slate-500 focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="flex flex-col justify-center gap-2 pt-1">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedModule.customConfig.whatsappIncludeAgenda !== false}
                            onChange={(e) =>
                              onUpdateModuleConfig("whatsapp", {
                                whatsappIncludeAgenda: e.target.checked,
                              })
                            }
                            className="accent-cyan-400 rounded"
                          />
                          <span>Incluir compromissos da agenda</span>
                        </label>
                        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedModule.customConfig.whatsappIncludeGrades !== false}
                            onChange={(e) =>
                              onUpdateModuleConfig("whatsapp", {
                                whatsappIncludeGrades: e.target.checked,
                              })
                            }
                            className="accent-cyan-400 rounded"
                          />
                          <span>Incluir totais de provas e notas</span>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Message Composer & Live Dispatch */}
                  <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-300">
                        Prévia da Mensagem no WhatsApp
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: "summary", label: "Agenda + Notas" },
                            { id: "grades", label: "Só Notas" },
                            { id: "custom", label: "Texto Livre" },
                          ] as const
                        ).map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => setWhatsappTemplateType(tpl.id)}
                            className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                              whatsappTemplateType === tpl.id
                                ? "bg-slate-800 text-cyan-200 border border-cyan-500/35"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            {tpl.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {whatsappTemplateType === "custom" ? (
                      <textarea
                        rows={3}
                        value={whatsappCustomDraft}
                        onChange={(e) => setWhatsappCustomDraft(e.target.value)}
                        placeholder="Digite a mensagem que deseja preparar para o WhatsApp..."
                        className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                      />
                    ) : (
                      <pre className="bg-[#0D141D] border border-slate-800 rounded-lg p-3 text-[11px] text-slate-300 whitespace-pre-wrap font-sans max-h-40 overflow-y-auto">
                        {composedMessage}
                      </pre>
                    )}

                    {webhookStatus && (
                      <p className="text-xs text-cyan-200 bg-cyan-500/10 border border-cyan-400/25 rounded-lg px-3 py-2">
                        {webhookStatus}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2.5">
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>
                          {phoneDigits
                            ? "Abrir Conversa no WhatsApp"
                            : "Abrir WhatsApp com Mensagem"}
                        </span>
                      </a>

                      {mode === "webhook" && (
                        <button
                          type="button"
                          disabled={webhookSending}
                          onClick={() =>
                            void handleSendWhatsappWebhook(selectedModule, composedMessage)
                          }
                          className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-200 border border-cyan-500/30 text-xs font-medium transition-colors inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            {webhookSending ? "Enviando..." : "Disparar via Webhook"}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Permissions & Step-by-Step Guide */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <h4 className="text-xs font-semibold text-slate-200 mb-2">
                  Permissões e Dados Necessários
                </h4>
                <ul className="space-y-1.5 text-xs text-slate-400 list-disc pl-4">
                  {selectedModule.permissionsNeeded.map((perm, idx) => (
                    <li key={idx}>{perm}</li>
                  ))}
                </ul>
                <p className="text-[11px] text-slate-500 mt-3">
                  Por segurança, nunca solicitamos senhas pessoais, tokens privados ou acesso bancário nesta interface.
                </p>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-200 mb-2">
                  Passo a Passo de Configuração
                </h4>
                <ol className="space-y-1.5 text-xs text-slate-300 list-decimal pl-4">
                  {selectedModule.setupSteps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>

            {/* Ready-to-Use Template / Structure */}
            <div className="bg-[#080D14] border border-slate-800 rounded-lg p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-slate-200">
                  {selectedModule.templateLabel}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyTemplate(
                        selectedModule.id,
                        selectedModule.templateContent,
                      )
                    }
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5"
                  >
                    {copiedId === selectedModule.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copiar Estrutura</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onAskJarvis(
                        `Quero ajuda passo a passo para configurar a função "${selectedModule.name}" (status atual: ${selectedModule.status}). Me oriente com um roteiro prático.`,
                      )
                    }
                    className="px-2.5 py-1 rounded-md text-xs font-medium bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/30 flex items-center gap-1.5"
                  >
                    <MessageSquareShare className="w-3.5 h-3.5" />
                    <span>Orientar via J.A.R.V.I.S.</span>
                  </button>
                </div>
              </div>

              <pre className="text-[11px] leading-relaxed text-cyan-100/90 font-mono overflow-x-auto whitespace-pre-wrap">
                {selectedModule.templateContent}
              </pre>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
