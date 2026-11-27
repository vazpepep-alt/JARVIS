import { ExamGradeItem, ExamGradeRecord } from "../types/jarvis";

export interface ExamSummary {
  totalScore: number;
  totalMaxScore: number;
  hasMaxScores: boolean;
  simpleAverage: number;
  weightedAverage: number;
  primaryTotal: number;
  percentage: number | null;
  itemCount: number;
  remainingToPass: number | null;
  passed: boolean | null;
}

export function roundGrade(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatGradeNumber(value: number): string {
  return roundGrade(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function computeExamSummary(record: ExamGradeRecord): ExamSummary {
  const items = record.items ?? [];
  if (items.length === 0) {
    return {
      totalScore: 0,
      totalMaxScore: 0,
      hasMaxScores: false,
      simpleAverage: 0,
      weightedAverage: 0,
      primaryTotal: 0,
      percentage: null,
      itemCount: 0,
      remainingToPass:
        typeof record.passingGrade === "number" ? roundGrade(record.passingGrade) : null,
      passed: typeof record.passingGrade === "number" ? record.passingGrade <= 0 : null,
    };
  }

  let totalScore = 0;
  let totalMaxScore = 0;
  let maxCount = 0;
  let weightedSum = 0;
  let totalWeight = 0;

  for (const item of items) {
    const score = Number.isFinite(item.score) ? item.score : 0;
    totalScore += score;

    if (typeof item.maxScore === "number" && Number.isFinite(item.maxScore) && item.maxScore > 0) {
      totalMaxScore += item.maxScore;
      maxCount += 1;
    }

    const weight =
      typeof item.weight === "number" && Number.isFinite(item.weight) && item.weight > 0
        ? item.weight
        : 1;
    weightedSum += score * weight;
    totalWeight += weight;
  }

  const simpleAverage = totalScore / items.length;
  const weightedAverage = totalWeight > 0 ? weightedSum / totalWeight : simpleAverage;

  const primaryTotal =
    record.calculationMode === "average"
      ? simpleAverage
      : record.calculationMode === "weighted"
        ? weightedAverage
        : totalScore;

  const hasMaxScores = maxCount === items.length && totalMaxScore > 0;
  const percentage = hasMaxScores ? roundGrade((totalScore / totalMaxScore) * 100) : null;

  let remainingToPass: number | null = null;
  let passed: boolean | null = null;
  if (typeof record.passingGrade === "number" && Number.isFinite(record.passingGrade)) {
    const diff = record.passingGrade - primaryTotal;
    remainingToPass = diff > 0 ? roundGrade(diff) : 0;
    passed = primaryTotal >= record.passingGrade;
  }

  return {
    totalScore: roundGrade(totalScore),
    totalMaxScore: roundGrade(totalMaxScore),
    hasMaxScores,
    simpleAverage: roundGrade(simpleAverage),
    weightedAverage: roundGrade(weightedAverage),
    primaryTotal: roundGrade(primaryTotal),
    percentage,
    itemCount: items.length,
    remainingToPass,
    passed,
  };
}

function parseLocaleFloat(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function parseSimpleGradeLines(rawText: string): ExamGradeItem[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items: ExamGradeItem[] = [];

  for (const line of lines) {
    // Skip obvious header lines
    if (/^(atividade|trabalho|prova|avalia[çc][aã]o|nome|item)\b/i.test(line) && !/\d/.test(line)) {
      continue;
    }

    // Check CSV / TSV / semicolon / pipe / colon separated columns
    let parts = line.split(/\t|;|\|/);
    if (parts.length < 2 && line.includes(":")) {
      const idx = line.indexOf(":");
      parts = [line.slice(0, idx), line.slice(idx + 1)];
    }
    if (parts.length < 2 && line.includes(",")) {
      // Split only on commas that aren't decimal separators (e.g. "Trabalho 1, 8.5, 10")
      const commaParts = line.split(/,(?!\d{1,2}\b)/);
      if (commaParts.length >= 2) {
        parts = commaParts;
      }
    }

    if (parts.length >= 2) {
      const name = parts[0].trim();
      const scoreCell = parts[1].trim();
      const slashMatch = scoreCell.match(/^(-?\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);

      let score: number | null = null;
      let maxScore: number | undefined;
      let weight: number | undefined;

      if (slashMatch) {
        score = parseLocaleFloat(slashMatch[1]);
        const maxVal = parseLocaleFloat(slashMatch[2]);
        if (maxVal !== null && maxVal > 0) maxScore = maxVal;
      } else {
        score = parseLocaleFloat(scoreCell);
        if (parts[2]) {
          const third = parseLocaleFloat(parts[2]);
          if (third !== null && third > 0) maxScore = third;
        }
      }

      if (parts[3]) {
        const fourth = parseLocaleFloat(parts[3]);
        if (fourth !== null && fourth > 0) weight = fourth;
      }

      if (name && score !== null) {
        items.push({
          id: `item-${Date.now()}-${items.length}-${Math.random().toString(36).slice(2, 5)}`,
          name: name.slice(0, 200),
          score: roundGrade(score),
          ...(maxScore !== undefined ? { maxScore: roundGrade(maxScore) } : {}),
          ...(weight !== undefined ? { weight: roundGrade(weight) } : {}),
        });
      }
    }
  }

  return items;
}

export function formatExamsForPrompt(records: ExamGradeRecord[]): string {
  if (!records || records.length === 0) {
    return "Nenhuma tabela de notas ou prova cadastrada até o momento.";
  }

  return records
    .map((rec) => {
      const summary = computeExamSummary(rec);
      const modeLabel =
        rec.calculationMode === "average"
          ? "Média Simples"
          : rec.calculationMode === "weighted"
            ? "Média Ponderada"
            : "Soma Total";
      const periodLabel = rec.period ? ` (${rec.period})` : "";
      const maxSuffix = summary.hasMaxScores ? ` / ${formatGradeNumber(summary.totalMaxScore)}` : "";
      const passInfo =
        typeof rec.passingGrade === "number"
          ? ` | Meta: ${formatGradeNumber(rec.passingGrade)} (${
              summary.passed
                ? "Atingida"
                : `Faltam ${formatGradeNumber(summary.remainingToPass ?? 0)}`
            })`
          : "";

      const itemLines =
        rec.items.length > 0
          ? rec.items
              .map((it) => {
                const maxTxt =
                  typeof it.maxScore === "number" ? ` / ${formatGradeNumber(it.maxScore)}` : "";
                const weightTxt =
                  typeof it.weight === "number" && it.weight !== 1
                    ? ` (peso ${formatGradeNumber(it.weight)})`
                    : "";
                const dateTxt = it.date ? ` [${it.date}]` : "";
                const noteTxt = it.notes ? ` — ${it.notes}` : "";
                return `  - ${it.name}: ${formatGradeNumber(it.score)}${maxTxt}${weightTxt}${dateTxt}${noteTxt}`;
              })
              .join("\n")
          : "  - Nenhum item lançado ainda.";

      return `### ${rec.subject}${periodLabel} [Cálculo: ${modeLabel}]
- Soma Total Obtida: ${formatGradeNumber(summary.totalScore)}${maxSuffix} | Média Simples: ${formatGradeNumber(summary.simpleAverage)} | Média Ponderada: ${formatGradeNumber(summary.weightedAverage)}${passInfo}
${itemLines}`;
    })
    .join("\n\n");
}
