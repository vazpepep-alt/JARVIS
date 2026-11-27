import { ChangeEvent, FormEvent, useMemo, useState } from "react";
import {
  CalendarPlus,
  Cloud,
  CloudOff,
  FilePlus2,
  FileText,
  LogOut,
  MessageSquareShare,
  Repeat,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { CalendarEvent, KnowledgeDoc, RecurrenceRule } from "../types/jarvis";

interface KnowledgeBasePanelProps {
  calendarEvents: CalendarEvent[];
  documents: KnowledgeDoc[];
  cloudUserEmail: string | null;
  cloudAuthLoading: boolean;
  cloudSyncError: string | null;
  onCloudSignIn: () => void;
  onCloudSignOut: () => void;
  onAddEvent: (event: Omit<CalendarEvent, "id">) => void;
  onDeleteEvent: (id: string) => void;
  onAddDocument: (doc: Omit<KnowledgeDoc, "id" | "updatedAt">) => void;
  onDeleteDocument: (id: string) => void;
  onAskJarvis: (question: string) => void;
}

function parseIcsToEvents(icsText: string): Array<Omit<CalendarEvent, "id">> {
  const blocks = icsText.split(/BEGIN:VEVENT/i).slice(1);
  const parsed: Array<Omit<CalendarEvent, "id">> = [];

  for (const block of blocks) {
    const endIdx = block.search(/END:VEVENT/i);
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;

    const getField = (name: string) => {
      const match = body.match(new RegExp(`^${name}[^:]*:(.+)$`, "im"));
      return match ? match[1].trim().replace(/\\n/g, " ") : "";
    };

    const summary = getField("SUMMARY") || "Compromisso importado";
    const dtStart = getField("DTSTART");
    const location = getField("LOCATION");
    const description = getField("DESCRIPTION");

    let date = new Date().toISOString().slice(0, 10);
    let time = "09:00";

    const dateMatch = dtStart.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    if (dateMatch) {
      date = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
      if (dateMatch[4] && dateMatch[5]) {
        time = `${dateMatch[4]}:${dateMatch[5]}`;
      }
    }

    parsed.push({
      title: summary,
      date,
      time,
      location: location || undefined,
      notes: description || undefined,
      category: "Importado (.ics)",
    });
  }

  return parsed;
}

export function KnowledgeBasePanel({
  calendarEvents,
  documents,
  cloudUserEmail,
  cloudAuthLoading,
  cloudSyncError,
  onCloudSignIn,
  onCloudSignOut,
  onAddEvent,
  onDeleteEvent,
  onAddDocument,
  onDeleteDocument,
  onAskJarvis,
}: KnowledgeBasePanelProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [uploadFeedback, setUploadFeedback] = useState<string | null>(null);

  // New calendar event form
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState("09:00");
  const [location, setLocation] = useState("");
  const [category, setCategory] = useState("Reunião");
  const [notes, setNotes] = useState("");
  const [recurrence, setRecurrence] = useState<RecurrenceRule>("none");

  // New text/table document form
  const [docTitle, setDocTitle] = useState("");
  const [docType, setDocType] = useState<KnowledgeDoc["type"]>("texto");
  const [docContent, setDocContent] = useState("");

  const sortedEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...calendarEvents]
      .filter((ev) => {
        if (!q) return true;
        return (
          ev.title.toLowerCase().includes(q) ||
          ev.date.includes(q) ||
          (ev.location ?? "").toLowerCase().includes(q) ||
          (ev.notes ?? "").toLowerCase().includes(q) ||
          (ev.category ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
  }, [calendarEvents, searchQuery]);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.content.toLowerCase().includes(q) ||
        (doc.fileName ?? "").toLowerCase().includes(q),
    );
  }, [documents, searchQuery]);

  const handleCreateEvent = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !date) return;
    const parsedStart = new Date(`${date}T12:00:00`);
    const weekdayNum = Number.isNaN(parsedStart.getTime())
      ? undefined
      : parsedStart.getDay();
    onAddEvent({
      title: title.trim(),
      date,
      time: time || "09:00",
      location: location.trim() || undefined,
      category: category.trim() || "Geral",
      notes: notes.trim() || undefined,
      recurrence: recurrence !== "none" ? recurrence : undefined,
      recurrenceWeekday: recurrence === "weekly" ? weekdayNum : undefined,
    });
    setTitle("");
    setLocation("");
    setNotes("");
    setRecurrence("none");
    setUploadFeedback(
      recurrence === "weekly"
        ? "Compromisso recorrente semanal adicionado para todas as semanas."
        : recurrence === "daily"
          ? "Compromisso recorrente diário adicionado para todos os dias."
          : "Compromisso adicionado ao calendário pessoal.",
    );
  };

  const handleCreateDoc = (e: FormEvent) => {
    e.preventDefault();
    if (!docTitle.trim() || !docContent.trim()) return;
    onAddDocument({
      title: docTitle.trim(),
      type: docType,
      content: docContent.trim(),
    });
    setDocTitle("");
    setDocContent("");
    setUploadFeedback("Registro salvo na Base de Dados Pessoal.");
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    let addedDocs = 0;
    let addedEvents = 0;

    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        const lower = file.name.toLowerCase();

        if (lower.endsWith(".ics")) {
          const events = parseIcsToEvents(text);
          if (events.length > 0) {
            events.forEach((ev) => onAddEvent(ev));
            addedEvents += events.length;
          } else {
            onAddDocument({
              title: file.name,
              type: "calendario",
              fileName: file.name,
              content: text,
            });
            addedDocs += 1;
          }
        } else {
          const detectedType: KnowledgeDoc["type"] = lower.endsWith(".csv")
            ? "tabela"
            : "arquivo";
          onAddDocument({
            title: file.name.replace(/\.[^/.]+$/, ""),
            type: detectedType,
            fileName: file.name,
            content: text,
          });
          addedDocs += 1;
        }
      } catch {
        setUploadFeedback(`Não foi possível ler o arquivo ${file.name}.`);
      }
    }

    if (addedEvents > 0 || addedDocs > 0) {
      const parts: string[] = [];
      if (addedEvents > 0) parts.push(`${addedEvents} compromisso(s) importado(s)`);
      if (addedDocs > 0) parts.push(`${addedDocs} arquivo(s) indexado(s)`);
      setUploadFeedback(`${parts.join(" e ")} na base pessoal.`);
    }

    e.target.value = "";
  };

  return (
    <div className="space-y-6">
      {/* Top Filter & Upload Strip */}
      <div className="bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-100">
            Base de Dados Pessoal e Calendário
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Envie arquivos (.txt, .csv, .md, .json, .ics), cole tabelas ou cadastre compromissos para o J.A.R.V.I.S. consultar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar agenda ou arquivos..."
              className="bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none w-56"
            />
          </div>

          <label className="cursor-pointer px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-medium text-xs transition-colors flex items-center gap-2 whitespace-nowrap shrink-0">
            <Upload className="w-4 h-4" />
            <span>Importar Arquivo</span>
            <input
              type="file"
              multiple
              accept=".txt,.md,.csv,.json,.ics,.log"
              onChange={(e) => void handleFileUpload(e)}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {/* Cloud Sync Persistence Strip */}
      <div className="bg-[#0D141D] border border-cyan-500/20 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {cloudUserEmail ? (
            <Cloud className="w-4 h-4 text-cyan-300 shrink-0" />
          ) : (
            <CloudOff className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-200 truncate">
              {cloudUserEmail
                ? `Agenda e base sincronizadas na nuvem (${cloudUserEmail})`
                : "Modo local — conecte sua conta Google para salvar sua agenda permanentemente na nuvem"}
            </p>
            {cloudSyncError && (
              <p className="text-[11px] text-rose-400 mt-0.5">{cloudSyncError}</p>
            )}
          </div>
        </div>

        <div className="shrink-0">
          {cloudUserEmail ? (
            <button
              type="button"
              onClick={onCloudSignOut}
              disabled={cloudAuthLoading}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium transition-colors flex items-center gap-1.5 disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Desconectar Nuvem</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onCloudSignIn}
              disabled={cloudAuthLoading}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 text-xs font-medium transition-colors disabled:opacity-50"
            >
              {cloudAuthLoading ? "Conectando..." : "Conectar Google Nuvem"}
            </button>
          )}
        </div>
      </div>

      {uploadFeedback && (
        <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-cyan-200">
          <span>{uploadFeedback}</span>
          <button
            type="button"
            onClick={() => setUploadFeedback(null)}
            className="text-cyan-300 hover:text-cyan-100 underline"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Main Two-Column Grid: Calendar + Documents */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Calendar Column */}
        <section className="lg:col-span-6 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Calendário Pessoal
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {sortedEvents.length} compromisso(s) registrado(s)
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onAskJarvis(
                  "Consulte meu calendário pessoal e liste meus próximos compromissos com data, horário e detalhes.",
                )
              }
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-cyan-200 hover:bg-slate-700 border border-cyan-500/25 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <MessageSquareShare className="w-3.5 h-3.5" />
              <span>Consultar Agenda</span>
            </button>
          </div>

          {/* Add Calendar Event Form */}
          <form onSubmit={handleCreateEvent} className="space-y-3 bg-[#080D14] border border-slate-800 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <CalendarPlus className="w-3.5 h-3.5 text-cyan-300" />
              <span>Novo Compromisso</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Título do compromisso"
                className="sm:col-span-2 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums focus:outline-none"
              />
              <input
                type="time"
                required
                value={time}
                onChange={(e) => setTime(e.target.value)}
                className="bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums focus:outline-none"
              />
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Local ou link (opcional)"
                className="bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Categoria (ex: Reunião, Saúde)"
                className="bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Observações ou pauta (opcional)"
                className="sm:col-span-2 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <select
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as RecurrenceRule)}
                aria-label="Repetição do compromisso"
                className="sm:col-span-2 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none"
              >
                <option value="none">Evento único (não repete)</option>
                <option value="weekly">Toda semana neste dia (para sempre)</option>
                <option value="daily">Todos os dias (para sempre)</option>
              </select>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 text-xs font-medium transition-colors whitespace-nowrap"
              >
                Adicionar ao Calendário
              </button>
            </div>
          </form>

          {/* Events List */}
          {sortedEvents.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-slate-800 rounded-lg px-4">
              <p className="text-sm text-slate-300 font-medium">
                Nenhum compromisso cadastrado
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                Adicione um compromisso acima ou importe um arquivo .ics para que o J.A.R.V.I.S. responda com datas e horários exatos.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 border-t border-slate-800/80 max-h-[380px] overflow-y-auto pr-1">
              {sortedEvents.map((ev) => {
                const weekdayNames = [
                  "domingo",
                  "segunda-feira",
                  "terça-feira",
                  "quarta-feira",
                  "quinta-feira",
                  "sexta-feira",
                  "sábado",
                ];
                const parsedDt = new Date(`${ev.date}T12:00:00`);
                const wdIndex =
                  ev.recurrenceWeekday ??
                  (Number.isNaN(parsedDt.getTime()) ? 0 : parsedDt.getDay());
                const recurrenceLabel =
                  ev.recurrence === "weekly"
                    ? `Todo(a) ${weekdayNames[wdIndex] ?? "semana"}`
                    : ev.recurrence === "daily"
                      ? "Todos os dias"
                      : null;

                return (
                  <div
                    key={ev.id}
                    className="py-3 flex items-start justify-between gap-3 hover:bg-slate-900/40 px-2 rounded-md transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-cyan-300 font-mono tabular-nums">
                        <span>{ev.date}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ev.time}</span>
                        {recurrenceLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans text-cyan-200 inline-flex items-center gap-1">
                              <Repeat className="w-3 h-3" />
                              {recurrenceLabel}
                            </span>
                          </>
                        )}
                        {ev.category && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans text-slate-400">{ev.category}</span>
                          </>
                        )}
                      </div>
                      <p className="text-sm font-medium text-slate-100 mt-0.5 truncate">
                        {ev.title}
                      </p>
                      {(ev.location || ev.notes) && (
                        <p className="text-xs text-slate-400 mt-1">
                          {[ev.location, ev.notes].filter(Boolean).join(" · ")}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteEvent(ev.id)}
                      aria-label={`Remover ${ev.title}`}
                      className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Knowledge Documents & Tables Column */}
        <section className="lg:col-span-6 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Arquivos, Tabelas e Notas
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                {filteredDocs.length} registro(s) disponível(is) na memória
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                onAskJarvis(
                  "Analise os arquivos e tabelas na minha base pessoal e me diga os principais pontos.",
                )
              }
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 text-cyan-200 hover:bg-slate-700 border border-cyan-500/25 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <MessageSquareShare className="w-3.5 h-3.5" />
              <span>Analisar Base</span>
            </button>
          </div>

          {/* Add Text / Table Form */}
          <form onSubmit={handleCreateDoc} className="space-y-3 bg-[#080D14] border border-slate-800 rounded-lg p-4">
            <div className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
              <FilePlus2 className="w-3.5 h-3.5 text-cyan-300" />
              <span>Colar Texto, Tabela ou Cronograma</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                placeholder="Nome do registro (ex: Cronograma Q4)"
                className="sm:col-span-2 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as KnowledgeDoc["type"])}
                className="bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none"
              >
                <option value="texto">Texto / Nota</option>
                <option value="tabela">Tabela / CSV</option>
                <option value="calendario">Cronograma</option>
              </select>
            </div>

            <textarea
              required
              rows={4}
              value={docContent}
              onChange={(e) => setDocContent(e.target.value)}
              placeholder="Cole aqui listas de tarefas, horários, planilhas CSV, trechos de estudos ou mensagens para análise..."
              className="w-full bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none font-mono"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 text-xs font-medium transition-colors whitespace-nowrap"
              >
                Salvar na Base Pessoal
              </button>
            </div>
          </form>

          {/* Documents List */}
          {filteredDocs.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-slate-800 rounded-lg px-4">
              <p className="text-sm text-slate-300 font-medium">
                Nenhum documento anexado
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                Use "Importar Arquivo" acima ou cole textos e tabelas no formulário para alimentar o conhecimento pessoal do J.A.R.V.I.S.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 border-t border-slate-800/80 max-h-[380px] overflow-y-auto pr-1">
              {filteredDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="py-3 px-2 hover:bg-slate-900/40 rounded-md transition-colors space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                        <span className="capitalize text-cyan-300">{doc.type}</span>
                        {doc.fileName && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{doc.fileName}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{doc.updatedAt}</span>
                      </div>
                      <p className="text-sm font-medium text-slate-100 mt-0.5 truncate">
                        {doc.title}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onAskJarvis(`Com base no documento "${doc.title}", resuma os detalhes principais.`)
                        }
                        className="px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/15 rounded-md transition-colors"
                      >
                        Consultar
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteDocument(doc.id)}
                        aria-label={`Remover ${doc.title}`}
                        className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-slate-400 font-mono line-clamp-2 whitespace-pre-wrap">
                    {doc.content}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
