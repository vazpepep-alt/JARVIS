import { ChangeEvent, FormEvent, useMemo, useState } from "react";
import {
  Calculator,
  FileSpreadsheet,
  MessageSquareShare,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  ExamCalculationMode,
  ExamGradeItem,
  ExamGradeRecord,
} from "../types/jarvis";
import {
  computeExamSummary,
  formatGradeNumber,
  parseSimpleGradeLines,
  roundGrade,
} from "../utils/examCalculations";

interface ExamsGradesPanelProps {
  examGrades: ExamGradeRecord[];
  onAddExamRecord: (record: Omit<ExamGradeRecord, "id" | "updatedAt">) => string;
  onUpdateExamRecord: (record: ExamGradeRecord) => void;
  onDeleteExamRecord: (id: string) => void;
  onAskJarvis: (question: string) => void;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("FILE_READ_FAILED"));
    reader.readAsDataURL(file);
  });
}

function parseLocaleNum(raw: string): number | undefined {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? roundGrade(num) : undefined;
}

export function ExamsGradesPanel({
  examGrades,
  onAddExamRecord,
  onUpdateExamRecord,
  onDeleteExamRecord,
  onAskJarvis,
}: ExamsGradesPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(
    () => examGrades[0]?.id ?? null,
  );
  const [importSubject, setImportSubject] = useState("");
  const [importPeriod, setImportPeriod] = useState("");
  const [importMode, setImportMode] = useState<ExamCalculationMode>("sum");
  const [importPassing, setImportPassing] = useState("");
  const [rawTableText, setRawTableText] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add single row form
  const [newItemName, setNewItemName] = useState("");
  const [newItemScore, setNewItemScore] = useState("");
  const [newItemMax, setNewItemMax] = useState("");
  const [newItemWeight, setNewItemWeight] = useState("");

  // Inline quick ask
  const [gradeQuestion, setGradeQuestion] = useState("");

  const activeRecord = useMemo(
    () => examGrades.find((r) => r.id === selectedId) ?? examGrades[0] ?? null,
    [examGrades, selectedId],
  );

  const activeSummary = useMemo(
    () => (activeRecord ? computeExamSummary(activeRecord) : null),
    [activeRecord],
  );

  const grandTotalAllSubjects = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const rec of examGrades) {
      const s = computeExamSummary(rec);
      total += s.totalScore;
      count += s.itemCount;
    }
    return { total: roundGrade(total), count };
  }, [examGrades]);

  const createParsedRecord = (parsed: {
    subject?: string;
    period?: string;
    calculationMode?: ExamCalculationMode;
    items: ExamGradeItem[];
    sourceFileName?: string;
  }) => {
    const newId = onAddExamRecord({
      subject:
        importSubject.trim() ||
        parsed.subject?.trim() ||
        "Tabela de Notas",
      period: importPeriod.trim() || parsed.period?.trim() || undefined,
      calculationMode: parsed.calculationMode ?? importMode,
      passingGrade: parseLocaleNum(importPassing),
      sourceFileName: parsed.sourceFileName,
      items: parsed.items,
    });
    setSelectedId(newId);
    setImportSubject("");
    setImportPeriod("");
    setImportPassing("");
    setRawTableText("");
  };

  const handleFileAttach = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setErrorMsg(null);
    setFeedback(null);

    if (file.size > 6 * 1024 * 1024) {
      setErrorMsg("Arquivo acima de 6 MB. Envie uma tabela ou imagem menor.");
      return;
    }

    const lower = file.name.toLowerCase();
    const isBinaryVision =
      lower.endsWith(".png") ||
      lower.endsWith(".jpg") ||
      lower.endsWith(".jpeg") ||
      lower.endsWith(".webp") ||
      lower.endsWith(".pdf");

    setIsParsing(true);
    try {
      let bodyPayload: Record<string, unknown>;
      let textFallback = "";

      if (isBinaryVision) {
        const fileBase64 = await readFileAsBase64(file);
        bodyPayload = {
          fileName: file.name,
          mimeType: file.type || (lower.endsWith(".pdf") ? "application/pdf" : "image/png"),
          fileBase64,
          preferredSubject: importSubject.trim() || undefined,
        };
      } else {
        textFallback = await file.text();
        bodyPayload = {
          fileName: file.name,
          text: textFallback,
          preferredSubject: importSubject.trim() || undefined,
        };
      }

      const res = await fetch("/api/jarvis/parse-grades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const data = (await res.json()) as {
        subject?: string;
        period?: string;
        calculationMode?: ExamCalculationMode;
        items?: ExamGradeItem[];
        error?: string;
      };

      if (res.ok && Array.isArray(data.items) && data.items.length > 0) {
        createParsedRecord({
          subject: data.subject || file.name.replace(/\.[^/.]+$/, ""),
          period: data.period,
          calculationMode: importMode,
          items: data.items,
          sourceFileName: file.name,
        });
        setFeedback(
          `Tabela "${file.name}" importada com ${data.items.length} nota(s) e total calculado.`,
        );
        return;
      }

      if (!isBinaryVision && textFallback) {
        const localItems = parseSimpleGradeLines(textFallback);
        if (localItems.length > 0) {
          createParsedRecord({
            subject: file.name.replace(/\.[^/.]+$/, ""),
            calculationMode: importMode,
            items: localItems,
            sourceFileName: file.name,
          });
          setFeedback(
            `Tabela "${file.name}" lida localmente (${localItems.length} itens).`,
          );
          return;
        }
      }

      setErrorMsg(
        data.error ||
          "Não foi possível identificar notas nesse arquivo. Você pode colar os dados ou lançar manualmente.",
      );
    } catch {
      setErrorMsg("Falha ao processar o arquivo anexado. Tente colar o texto da tabela.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleImportOrCreate = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);

    const trimmedText = rawTableText.trim();
    const trimmedSubject = importSubject.trim();

    if (!trimmedText && !trimmedSubject) {
      setErrorMsg("Informe o nome da disciplina/prova ou cole a tabela de notas.");
      return;
    }

    if (!trimmedText) {
      const newId = onAddExamRecord({
        subject: trimmedSubject,
        period: importPeriod.trim() || undefined,
        calculationMode: importMode,
        passingGrade: parseLocaleNum(importPassing),
        items: [],
      });
      setSelectedId(newId);
      setImportSubject("");
      setImportPeriod("");
      setImportPassing("");
      setFeedback(`Tabela "${trimmedSubject}" criada. Adicione suas notas ao lado.`);
      return;
    }

    setIsParsing(true);
    try {
      const res = await fetch("/api/jarvis/parse-grades", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: trimmedText,
          preferredSubject: trimmedSubject || undefined,
        }),
      });
      const data = (await res.json()) as {
        subject?: string;
        period?: string;
        items?: ExamGradeItem[];
        error?: string;
      };

      if (res.ok && Array.isArray(data.items) && data.items.length > 0) {
        createParsedRecord({
          subject: trimmedSubject || data.subject || "Provas & Trabalhos",
          period: importPeriod.trim() || data.period,
          calculationMode: importMode,
          items: data.items,
        });
        setFeedback(
          `${data.items.length} nota(s) extraída(s) e total calculado automaticamente.`,
        );
        return;
      }

      const fallbackItems = parseSimpleGradeLines(trimmedText);
      if (fallbackItems.length > 0) {
        createParsedRecord({
          subject: trimmedSubject || "Provas & Trabalhos",
          calculationMode: importMode,
          items: fallbackItems,
        });
        setFeedback(
          `${fallbackItems.length} nota(s) extraída(s) e somada(s) na tabela.`,
        );
        return;
      }

      setErrorMsg(
        data.error ||
          "Não encontrei notas numéricas no texto colado. Use o formato 'Trabalho 1: 8,5 / 10'.",
      );
    } catch {
      const fallbackItems = parseSimpleGradeLines(trimmedText);
      if (fallbackItems.length > 0) {
        createParsedRecord({
          subject: trimmedSubject || "Provas & Trabalhos",
          calculationMode: importMode,
          items: fallbackItems,
        });
        setFeedback(`${fallbackItems.length} nota(s) extraída(s) localmente.`);
      } else {
        setErrorMsg("Erro de rede ao analisar a tabela. Tente formato 'Nome: Nota'.");
      }
    } finally {
      setIsParsing(false);
    }
  };

  const handleAddRow = (e: FormEvent) => {
    e.preventDefault();
    if (!activeRecord) return;
    const name = newItemName.trim();
    const score = parseLocaleNum(newItemScore);
    if (!name || score === undefined) return;

    const maxScore = parseLocaleNum(newItemMax);
    const weight = parseLocaleNum(newItemWeight);

    const nextItem: ExamGradeItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      score,
      ...(maxScore !== undefined && maxScore > 0 ? { maxScore } : {}),
      ...(weight !== undefined && weight > 0 ? { weight } : {}),
    };

    onUpdateExamRecord({
      ...activeRecord,
      items: [...activeRecord.items, nextItem],
    });

    setNewItemName("");
    setNewItemScore("");
    setNewItemMax("");
    setNewItemWeight("");
  };

  const handleUpdateRowScore = (itemId: string, rawVal: string) => {
    if (!activeRecord) return;
    const parsed = parseLocaleNum(rawVal);
    if (parsed === undefined) return;
    onUpdateExamRecord({
      ...activeRecord,
      items: activeRecord.items.map((it) =>
        it.id === itemId ? { ...it, score: parsed } : it,
      ),
    });
  };

  const handleDeleteRow = (itemId: string) => {
    if (!activeRecord) return;
    onUpdateExamRecord({
      ...activeRecord,
      items: activeRecord.items.filter((it) => it.id !== itemId),
    });
  };

  const handleChangeMode = (mode: ExamCalculationMode) => {
    if (!activeRecord) return;
    onUpdateExamRecord({
      ...activeRecord,
      calculationMode: mode,
    });
  };

  const handleAskQuestion = (e: FormEvent) => {
    e.preventDefault();
    const q = gradeQuestion.trim();
    if (!q) return;
    setGradeQuestion("");
    onAskJarvis(q);
  };

  return (
    <div className="space-y-6">
      {/* Header & File Attachment Strip */}
      <div className="bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-100">
            Provas, Trabalhos e Cálculo de Notas
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Anexe sua tabela de notas (.csv, .txt, imagem ou PDF) ou cole os valores para calcular o total e consultar o J.A.R.V.I.S. sobre qualquer trabalho ou prova.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {examGrades.length > 0 && (
            <div className="text-xs text-slate-400 font-mono tabular-nums px-2">
              {examGrades.length} tabela(s) · {grandTotalAllSubjects.count} notas
            </div>
          )}

          <label className="cursor-pointer px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors flex items-center gap-2 whitespace-nowrap shrink-0">
            {isParsing ? (
              <Sparkles className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{isParsing ? "Lendo Tabela..." : "Anexar Tabela de Notas"}</span>
            <input
              type="file"
              disabled={isParsing}
              accept=".csv,.tsv,.txt,.md,.json,.png,.jpg,.jpeg,.webp,.pdf"
              onChange={(e) => void handleFileAttach(e)}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {feedback && (
        <div className="bg-cyan-500/10 border border-cyan-400/30 rounded-xl px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-cyan-200">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-cyan-300 hover:text-cyan-100 underline whitespace-nowrap"
          >
            Fechar
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-rose-300">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-200 hover:text-white underline whitespace-nowrap"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Main 12-Col Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Import / Create Form + Saved Tables List */}
        <section className="lg:col-span-5 space-y-6">
          <form
            onSubmit={(e) => void handleImportOrCreate(e)}
            className="bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-4"
          >
            <div className="pb-3 border-b border-slate-800/80">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Nova Tabela ou Colar Notas
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Cole linhas do Excel, portal escolar ou cadastre uma disciplina manualmente.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={importSubject}
                onChange={(e) => setImportSubject(e.target.value)}
                placeholder="Disciplina / Prova (ex: Física)"
                className="bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <input
                type="text"
                value={importPeriod}
                onChange={(e) => setImportPeriod(e.target.value)}
                placeholder="Período (ex: 2º Bimestre)"
                className="bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <select
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as ExamCalculationMode)}
                aria-label="Modo de cálculo"
                className="bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none"
              >
                <option value="sum">Cálculo: Soma Total</option>
                <option value="average">Cálculo: Média Simples</option>
                <option value="weighted">Cálculo: Média Ponderada</option>
              </select>
              <input
                type="text"
                inputMode="decimal"
                value={importPassing}
                onChange={(e) => setImportPassing(e.target.value)}
                placeholder="Meta aprovação (opcional, ex: 60)"
                className="bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums placeholder:text-slate-500 focus:outline-none"
              />
            </div>

            <textarea
              rows={4}
              value={rawTableText}
              onChange={(e) => setRawTableText(e.target.value)}
              placeholder={"Cole sua tabela de notas aqui (opcional), por exemplo:\nTrabalho 1: 4,5 / 5,0\nSeminário de Física: 8,0 / 10,0\nProva P1: 7,5 / 10,0"}
              className="w-full bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none font-mono"
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isParsing}
                className="px-4 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 text-xs font-medium transition-colors flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
              >
                <Calculator className="w-4 h-4" />
                <span>
                  {rawTableText.trim()
                    ? "Extrair e Calcular Total"
                    : "Criar Tabela Manual"}
                </span>
              </button>
            </div>
          </form>

          {/* Saved Subjects / Grade Tables List */}
          <div className="bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-3">
            <div className="pb-3 border-b border-slate-800/80 flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Tabelas Salvas
              </h3>
              <span className="text-xs text-slate-400 font-mono tabular-nums">
                {examGrades.length} registro(s)
              </span>
            </div>

            {examGrades.length === 0 ? (
              <div className="py-8 text-center border border-dashed border-slate-800 rounded-lg px-4">
                <p className="text-sm text-slate-300 font-medium">
                  Nenhuma tabela de notas salva
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Anexe um arquivo ou cole suas notas acima para calcular o total automaticamente.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {examGrades.map((rec) => {
                  const summary = computeExamSummary(rec);
                  const isActive = activeRecord?.id === rec.id;
                  return (
                    <div
                      key={rec.id}
                      className={`p-3.5 rounded-lg border transition-colors flex items-center justify-between gap-3 ${
                        isActive
                          ? "bg-cyan-500/10 border-cyan-400/45"
                          : "bg-[#080D14] border-slate-800 hover:border-slate-700"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(rec.id)}
                        className="flex-1 text-left min-w-0"
                      >
                        <div className="flex items-center gap-2 text-xs text-slate-400">
                          <FileSpreadsheet className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                          <span className="truncate">
                            {rec.period || "Geral"} · {summary.itemCount} nota(s)
                          </span>
                        </div>
                        <div className="text-sm font-semibold text-slate-100 mt-1 truncate">
                          {rec.subject}
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <div className="text-sm font-semibold font-mono tabular-nums text-cyan-300">
                            {formatGradeNumber(summary.primaryTotal)}
                            {rec.calculationMode === "sum" && summary.hasMaxScores
                              ? ` / ${formatGradeNumber(summary.totalMaxScore)}`
                              : ""}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {rec.calculationMode === "average"
                              ? "Média"
                              : rec.calculationMode === "weighted"
                                ? "Ponderada"
                                : "Total"}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteExamRecord(rec.id)}
                          aria-label={`Excluir tabela ${rec.subject}`}
                          className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Active Table, Calculator KPIs, Rows & Ask J.A.R.V.I.S. */}
        <section className="lg:col-span-7 bg-[#0D141D] border border-cyan-500/20 rounded-xl p-5 space-y-5">
          {!activeRecord || !activeSummary ? (
            <div className="py-20 text-center space-y-2 px-4">
              <p className="font-display text-base font-semibold text-slate-200">
                Selecione ou anexe uma tabela de notas
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Assim que você anexar uma tabela ou criar uma disciplina à esquerda, o J.A.R.V.I.S. calculará a soma total, a média e responderá perguntas sobre qualquer prova ou trabalho.
              </p>
            </div>
          ) : (
            <>
              {/* Active Table Header */}
              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800/80">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span>{activeRecord.period || "Período Geral"}</span>
                    {activeRecord.sourceFileName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeRecord.sourceFileName}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {activeSummary.itemCount} item(ns)
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-semibold text-slate-100 mt-1">
                    {activeRecord.subject}
                  </h3>
                </div>

                {/* Calculation Mode Selector */}
                <div className="flex items-center gap-1 p-1 bg-[#080D14] border border-slate-800 rounded-lg">
                  {(
                    [
                      { id: "sum", label: "Soma Total" },
                      { id: "average", label: "Média Simples" },
                      { id: "weighted", label: "Média Ponderada" },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => handleChangeMode(mode.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        activeRecord.calculationMode === mode.id
                          ? "bg-cyan-500 text-slate-950"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Clean Metric Summary Strip (tabular-nums) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#080D14] border border-slate-800 rounded-lg px-3.5 py-3">
                  <div className="text-[11px] text-slate-400">Soma Total</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-cyan-300 mt-0.5">
                    {formatGradeNumber(activeSummary.totalScore)}
                    {activeSummary.hasMaxScores && (
                      <span className="text-xs text-slate-400 font-normal">
                        {" "}
                        / {formatGradeNumber(activeSummary.totalMaxScore)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="bg-[#080D14] border border-slate-800 rounded-lg px-3.5 py-3">
                  <div className="text-[11px] text-slate-400">Média Simples</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                    {formatGradeNumber(activeSummary.simpleAverage)}
                  </div>
                </div>

                <div className="bg-[#080D14] border border-slate-800 rounded-lg px-3.5 py-3">
                  <div className="text-[11px] text-slate-400">Média Ponderada</div>
                  <div className="text-lg font-semibold font-mono tabular-nums text-slate-100 mt-0.5">
                    {formatGradeNumber(activeSummary.weightedAverage)}
                  </div>
                </div>

                <div className="bg-[#080D14] border border-slate-800 rounded-lg px-3.5 py-3">
                  <div className="text-[11px] text-slate-400">
                    {activeRecord.passingGrade !== undefined
                      ? `Meta (${formatGradeNumber(activeRecord.passingGrade)})`
                      : "Aproveitamento"}
                  </div>
                  <div
                    className={`text-sm font-semibold font-mono tabular-nums mt-1 ${
                      activeSummary.passed === true
                        ? "text-emerald-300"
                        : activeSummary.passed === false
                          ? "text-amber-300"
                          : "text-slate-100"
                    }`}
                  >
                    {activeRecord.passingGrade !== undefined
                      ? activeSummary.passed
                        ? "Meta atingida"
                        : `Faltam ${formatGradeNumber(activeSummary.remainingToPass ?? 0)}`
                      : activeSummary.percentage !== null
                        ? `${formatGradeNumber(activeSummary.percentage)}%`
                        : "Sem teto definido"}
                  </div>
                </div>
              </div>

              {/* Grade Items Table */}
              <div className="overflow-x-auto border border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#080D14] border-b border-slate-800 text-slate-400">
                      <th className="py-2.5 px-3 font-medium">Prova / Trabalho</th>
                      <th className="py-2.5 px-3 font-medium text-right">Nota</th>
                      <th className="py-2.5 px-3 font-medium text-right">Valor Máx.</th>
                      <th className="py-2.5 px-3 font-medium text-right">Peso</th>
                      <th className="py-2.5 px-3 font-medium text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {activeRecord.items.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-400">
                          Nenhuma nota lançada nesta tabela. Adicione a primeira linha abaixo.
                        </td>
                      </tr>
                    ) : (
                      activeRecord.items.map((item) => (
                        <tr
                          key={item.id}
                          className="hover:bg-slate-900/40 transition-colors"
                        >
                          <td className="py-2.5 px-3 text-slate-100 font-medium">
                            <div>{item.name}</div>
                            {(item.date || item.notes) && (
                              <div className="text-[11px] text-slate-400 font-normal">
                                {[item.date, item.notes].filter(Boolean).join(" · ")}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <input
                              type="text"
                              inputMode="decimal"
                              defaultValue={String(item.score)}
                              key={`${item.id}-${item.score}`}
                              onBlur={(e) => handleUpdateRowScore(item.id, e.target.value)}
                              aria-label={`Nota de ${item.name}`}
                              className="w-20 text-right bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded px-2 py-1 text-cyan-200 focus:outline-none"
                            />
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                            {typeof item.maxScore === "number"
                              ? formatGradeNumber(item.maxScore)
                              : "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                            {typeof item.weight === "number"
                              ? formatGradeNumber(item.weight)
                              : "1"}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  onAskJarvis(
                                    `Quanto eu tirei em "${item.name}" na matéria ${activeRecord.subject} e qual é o meu total acumulado até agora?`,
                                  )
                                }
                                title="Perguntar ao J.A.R.V.I.S. sobre esta nota"
                                className="px-2 py-1 rounded text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/15 transition-colors"
                              >
                                Consultar
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteRow(item.id)}
                                aria-label={`Remover ${item.name}`}
                                className="p-1 text-slate-500 hover:text-rose-400 rounded transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {activeRecord.items.length > 0 && (
                    <tfoot>
                      <tr className="bg-[#080D14] border-t border-slate-700/80 font-semibold text-slate-100">
                        <td className="py-2.5 px-3">Total Acumulado</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-cyan-300">
                          {formatGradeNumber(activeSummary.totalScore)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                          {activeSummary.hasMaxScores
                            ? formatGradeNumber(activeSummary.totalMaxScore)
                            : "—"}
                        </td>
                        <td colSpan={2} className="py-2.5 px-3 text-right text-[11px] text-slate-400 font-normal">
                          Média: <span className="font-mono tabular-nums text-slate-200">{formatGradeNumber(activeSummary.simpleAverage)}</span>
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* Add Grade Row Form */}
              <form
                onSubmit={handleAddRow}
                className="bg-[#080D14] border border-slate-800 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center"
              >
                <input
                  type="text"
                  required
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="Nome (ex: Trabalho 2, Prova P2)"
                  className="sm:col-span-5 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
                <input
                  type="text"
                  required
                  inputMode="decimal"
                  value={newItemScore}
                  onChange={(e) => setNewItemScore(e.target.value)}
                  placeholder="Nota (ex: 8,5)"
                  className="sm:col-span-2 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums placeholder:text-slate-500 focus:outline-none"
                />
                <input
                  type="text"
                  inputMode="decimal"
                  value={newItemMax}
                  onChange={(e) => setNewItemMax(e.target.value)}
                  placeholder="Máx (opc.)"
                  className="sm:col-span-2 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono tabular-nums placeholder:text-slate-500 focus:outline-none"
                />
                <input
                  type="text"
                  inputMode="decimal"
                  value={newItemWeight}
                  onChange={(e) => setNewItemWeight(e.target.value)}
                  placeholder="Peso (1)"
                  className="sm:col-span-1 bg-[#0D141D] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-2 py-2 text-xs text-slate-100 font-mono tabular-nums placeholder:text-slate-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 text-xs font-medium transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar</span>
                </button>
              </form>

              {/* Quick Ask J.A.R.V.I.S. About Grades */}
              <form
                onSubmit={handleAskQuestion}
                className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
              >
                <input
                  type="text"
                  value={gradeQuestion}
                  onChange={(e) => setGradeQuestion(e.target.value)}
                  placeholder='Pergunte ao J.A.R.V.I.S. (ex: "Quanto eu tirei no Trabalho 1?")'
                  className="flex-1 bg-[#080D14] border border-slate-700/80 focus:border-cyan-400 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!gradeQuestion.trim()}
                  className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <MessageSquareShare className="w-3.5 h-3.5" />
                  <span>Perguntar ao J.A.R.V.I.S.</span>
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
