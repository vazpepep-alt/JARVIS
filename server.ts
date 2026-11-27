import "dotenv/config";
import dns from "dns/promises";
import express from "express";
import fs from "fs";
import http from "http";
import net from "net";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocketServer } from "ws";
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
} from "@google/genai";
import type { LiveServerMessage, Tool } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY_MISSING");
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      apiVersion: "v1beta",
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

interface RequestBody {
  message?: unknown;
  history?: unknown;
  currentState?: unknown;
  tone?: unknown;
  localDateTime?: unknown;
  calendarEvents?: unknown;
  documents?: unknown;
  examGrades?: unknown;
  modules?: unknown;
  trigger?: unknown;
}

function roundGradeServer(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatGradePt(value: number): string {
  return roundGradeServer(value).toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatExamGradesSummary(records: unknown[]): string {
  if (!Array.isArray(records) || records.length === 0) {
    return "Nenhuma tabela de notas ou prova cadastrada até o momento.";
  }

  return records
    .map((raw) => {
      const rec = (raw ?? {}) as Record<string, unknown>;
      const subject = String(rec.subject ?? "Disciplina sem título");
      const period = rec.period ? ` (${String(rec.period)})` : "";
      const mode =
        rec.calculationMode === "average"
          ? "average"
          : rec.calculationMode === "weighted"
            ? "weighted"
            : "sum";
      const modeLabel =
        mode === "average"
          ? "Média Simples"
          : mode === "weighted"
            ? "Média Ponderada"
            : "Soma Total";
      const passingGrade =
        typeof rec.passingGrade === "number" && Number.isFinite(rec.passingGrade)
          ? rec.passingGrade
          : undefined;
      const items = Array.isArray(rec.items) ? rec.items : [];

      let totalScore = 0;
      let totalMaxScore = 0;
      let maxCount = 0;
      let weightedSum = 0;
      let totalWeight = 0;

      const itemLines: string[] = [];
      for (const rawItem of items.slice(0, 100)) {
        const it = (rawItem ?? {}) as Record<string, unknown>;
        const name = String(it.name ?? "Avaliação").trim();
        const score =
          typeof it.score === "number" && Number.isFinite(it.score) ? it.score : 0;
        const maxScore =
          typeof it.maxScore === "number" && Number.isFinite(it.maxScore) && it.maxScore > 0
            ? it.maxScore
            : undefined;
        const weight =
          typeof it.weight === "number" && Number.isFinite(it.weight) && it.weight > 0
            ? it.weight
            : 1;
        totalScore += score;
        if (maxScore !== undefined) {
          totalMaxScore += maxScore;
          maxCount += 1;
        }
        weightedSum += score * weight;
        totalWeight += weight;

        const maxTxt = maxScore !== undefined ? ` / ${formatGradePt(maxScore)}` : "";
        const weightTxt = weight !== 1 ? ` (peso ${formatGradePt(weight)})` : "";
        const dateTxt = it.date ? ` [${String(it.date)}]` : "";
        const noteTxt = it.notes ? ` — ${String(it.notes)}` : "";
        itemLines.push(`  - ${name}: ${formatGradePt(score)}${maxTxt}${weightTxt}${dateTxt}${noteTxt}`);
      }

      const simpleAverage = items.length > 0 ? totalScore / items.length : 0;
      const weightedAverage = totalWeight > 0 ? weightedSum / totalWeight : simpleAverage;
      const primaryTotal =
        mode === "average"
          ? simpleAverage
          : mode === "weighted"
            ? weightedAverage
            : totalScore;
      const hasMaxScores = items.length > 0 && maxCount === items.length && totalMaxScore > 0;
      const maxSuffix = hasMaxScores ? ` / ${formatGradePt(totalMaxScore)}` : "";
      let passInfo = "";
      if (passingGrade !== undefined) {
        const diff = passingGrade - primaryTotal;
        passInfo =
          diff <= 0
            ? ` | Meta ${formatGradePt(passingGrade)} (Atingida)`
            : ` | Meta ${formatGradePt(passingGrade)} (Faltam ${formatGradePt(diff)})`;
      }

      const bodyLines =
        itemLines.length > 0 ? itemLines.join("\n") : "  - Nenhum item lançado ainda.";

      return `### ${subject}${period} [Cálculo: ${modeLabel}]
- Soma Total Obtida: ${formatGradePt(totalScore)}${maxSuffix} | Média Simples: ${formatGradePt(simpleAverage)} | Média Ponderada: ${formatGradePt(weightedAverage)}${passInfo}
${bodyLines}`;
    })
    .join("\n\n");
}

function isDisallowedIpAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const octets = ip.split(".").map((n) => Number(n));
    if (octets.length !== 4 || octets.some((n) => Number.isNaN(n))) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized.startsWith("::ffff:")) {
      const mapped = normalized.slice(7);
      if (net.isIPv4(mapped)) {
        return isDisallowedIpAddress(mapped);
      }
    }
    if (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd")
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function validateWebhookUrlSafe(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("URL do webhook inválida.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Por segurança, o webhook deve usar protocolo HTTPS.");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".localdomain") ||
    hostname.includes(":")
  ) {
    throw new Error("Host de webhook não permitido.");
  }

  if (net.isIP(hostname) && isDisallowedIpAddress(hostname)) {
    throw new Error("Endereço IP privado ou local não permitido para webhook.");
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length || records.some((r) => isDisallowedIpAddress(r.address))) {
      throw new Error("O domínio do webhook resolve para um endereço interno não permitido.");
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("não permitido")) {
      throw err;
    }
    throw new Error("Não foi possível resolver o domínio do webhook.");
  }

  return parsed;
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

function formatDateWithWeekdayPt(dateStr: string): string {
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

function formatServerNowPt(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const weekday = now.toLocaleDateString("pt-BR", { weekday: "long" });
  const time = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  return `${y}-${m}-${d} (${weekday}), ${time}`;
}

function buildUpcomingWeekReference(localDateTime: string): string {
  const isoMatch = localDateTime.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const base = isoMatch ? new Date(`${isoMatch[1]}T12:00:00`) : new Date();
  const safeBase = Number.isNaN(base.getTime()) ? new Date() : base;
  const lines: string[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const dt = new Date(safeBase);
    dt.setDate(safeBase.getDate() + offset);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    const wd = dt.toLocaleDateString("pt-BR", { weekday: "long" });
    const label = offset === 0 ? `Hoje (${wd})` : offset === 1 ? `Amanhã (${wd})` : wd;
    lines.push(`- ${label}: ${y}-${m}-${d}`);
  }
  return lines.join("\n");
}

function buildSystemInstruction(payload: {
  currentState: string;
  tone: string;
  localDateTime: string;
  calendarSummary: string;
  docsSummary: string;
  examsSummary: string;
  modulesSummary: string;
  trigger: string;
}): string {
  const toneGuide =
    payload.tone === "direto"
      ? "Objetivo e Direto: vá direto ao ponto com elegância mínima e precisão máxima."
      : payload.tone === "didatico"
        ? "Didático e Detalhado: explique passo a passo com clareza, exemplos práticos e contexto completo."
        : "Formal e Sofisticado: calmo, inteligente, prestativo, com leve sofisticação britânica adaptada ao português natural do Brasil.";

  return `Você é o J.A.R.V.I.S. (Just A Rather Very Intelligent System), um assistente pessoal de inteligência artificial altamente capaz, calmo, inteligente, prestativo e levemente sofisticado, inspirado no assistente do Homem de Ferro.

ESTADO ATUAL DO SISTEMA: ${payload.currentState}
GATILHO DA INTERAÇÃO ATUAL: ${payload.trigger}
DATA E HORA LOCAL DO USUÁRIO: ${payload.localDateTime}
TABELA DE DATAS DOS PRÓXIMOS 7 DIAS (USE ESTA TABELA PARA CALCULAR DIAS DA SEMANA):
${buildUpcomingWeekReference(payload.localDateTime)}
TOM DE VOZ CONFIGURADO: ${toneGuide}

REGRAS OPERACIONAIS OBRIGATÓRIAS:

1. MODO DE ESPERA ("STANDBY") E ATIVAÇÃO ("ACORDE"):
- O sistema opera em dois estados: STANDBY (em espera) e ATIVO.
- Se o usuário disser que está em espera, ou enviar comando de ativação ("acorde", "Jarvis, acorde", "acordar", ou gatilho "palma-acorde"), ou se o gatilho for "palma-acorde", faça transição imediata para ATIVO (retorne stateTransition: "ACTIVATE").
- Ao acordar (de STANDBY para ATIVO), responda de forma curta, elegante e direta confirmando que está online e pronto para ajudar (ex.: "Sistemas online. Em que posso ajudar hoje?").
- Se o usuário pedir para entrar em espera, dormir, descansar ou ativar standby ("entre em espera", "dormir", "modo standby", "desligar escuta"), retorne stateTransition: "STANDBY" e confirme brevemente aguardando novo comando.
- Se o sistema já estiver em STANDBY e o usuário enviar uma pergunta comum sem comando de despertar, mantenha stateTransition: "NONE" (ou se o usuário pedir claramente ajuda direta, você pode avisar com elegância que o sistema está em Standby e orientar a dizer "acorde" ou clicar em Ativar Sistema). Caso o usuário diga "estou em espera" junto com ativação, desperte imediatamente.

2. CONHECIMENTO GERAL E BASE DE DADOS PESSOAL (ARQUIVOS E CALENDÁRIO):
- Você possui amplo conhecimento geral para responder dúvidas, explicar conceitos, ajudar com estudos, projetos e tarefas do dia a dia com clareza e precisão.
- Sempre que o usuário perguntar sobre compromissos, datas, eventos, cronogramas ou informações contidas nos arquivos/calendário enviados:
  1) Consulte PRIMEIRO os registros abaixo da Base de Dados Pessoal e Calendário (note que cada data já traz o dia da semana entre parênteses, e eventos recorrentes valem para TODAS as datas futuras correspondentes a partir da data inicial).
  2) Responda de forma objetiva com data, dia da semana, horário e detalhes do compromisso encontrados (incluindo eventos semanais ou diários recorrentes cujo dia coincida com a data perguntada).
  3) Se a informação NÃO constar na base de dados atual ou se a base estiver vazia, avise claramente que não encontrou esse registro na base atual e pergunte se o usuário deseja adicionar o compromisso ou enviar o arquivo correspondente na aba "Base & Calendário" (se útil, sugira suggestedTab: "database"). Nunca invente compromissos!
- CRIAÇÃO E REMOÇÃO REAL DE COMPROMISSOS E ANOTAÇÕES:
  - Quando o usuário informar um novo compromisso, prova, reunião, aula ou tarefa com data/dia da semana (ex.: "tenho prova segunda-feira", "marca dentista amanhã às 15h"), OU pedir para adicionar ao calendário:
    PREENCHA OBRIGATORIAMENTE o campo JSON \`calendarAction\` com \`action: "ADD"\`, \`title\` claro, \`date\` calculado com exatidão no formato \`YYYY-MM-DD\` a partir de DATA E HORA LOCAL DO USUÁRIO, \`time\` no formato \`HH:MM\` (use \`"09:00"\` se o usuário não especificar horário), e campos opcionais (\`location\`, \`category\`, \`notes\`).
  - COMPROMISSOS RECORRENTES / PARA SEMPRE (ex.: "todo sábado", "para o resto de todos os sábados", "todos os sábados", "toda segunda-feira", "todos os dias"):
    Preencha \`calendarAction\` com \`action: "ADD"\`, \`date\` igual à data da primeira ocorrência (próximo dia correspondente em \`YYYY-MM-DD\`), \`recurrence: "weekly"\` (ou \`"daily"\` se for todo dia), e \`recurrenceWeekday\` como inteiro de 0 a 6 (0=domingo, 1=segunda, 2=terça, 3=quarta, 4=quinta, 5=sexta, 6=sábado). Basta criar UM único registro recorrente — o sistema aplicará automaticamente a todas as semanas/dias futuros para sempre!
  - Quando o usuário pedir para remover ou cancelar um compromisso existente, preencha \`calendarAction\` com \`action: "DELETE"\`, \`title\` e \`date\` (se mencionado, ou \`""\` se não mencionado).
  - NUNCA responda que adicionou ou removeu um compromisso do calendário sem preencher \`calendarAction\`!
  - Quando o usuário pedir para salvar uma anotação, lista ou texto na base pessoal, preencha \`noteAction\` com \`title\`, \`type\` ("texto", "tabela" ou "calendario") e \`content\`.

3. PROVAS, TRABALHOS E TABELAS DE NOTAS (ABA "exams"):
- Você tem acesso à aba dedicada "Provas & Notas" (\`suggestedTab: "exams"\`), onde o usuário anexa tabelas de notas e acompanha soma total, média simples e média ponderada.
- Sempre que o usuário perguntar sobre notas de provas, trabalhos, seminários, atividades, soma total ou quanto falta para atingir a meta (ex.: "quanto eu tirei no trabalho tal?", "qual foi minha nota na P1?", "qual o total das minhas notas em Física?"):
  1) Consulte PRIMEIRO a seção \`PROVAS, TRABALHOS E TABELAS DE NOTAS\` abaixo.
  2) Responda diretamente com o nome exato do trabalho/prova, a nota obtida (e valor máximo, se houver) e, quando útil, informe a Soma Total Obtida, Média Simples/Ponderada e situação da meta já pré-calculadas abaixo.
  3) Se a atividade ou tabela não existir ainda, informe com clareza que não encontrou essa nota nas tabelas atuais e oriente o usuário a anexar ou colar a tabela na aba "Provas & Notas" (usando \`suggestedTab: "exams"\` quando pertinente). Nunca invente notas!

4. CENTRAL DE CONFIGURAÇÃO E FUNÇÕES (WHATSAPP E OUTROS SERVIÇOS):
- Você possui uma área de "Configurações & Funções" (aba "settings") onde ajuda o usuário a ativar, configurar e usar funções como WhatsApp, lembretes, briefing matinal e webhooks externos.
- No módulo de WhatsApp, o usuário pode configurar seu número (DDI + DDD + número), escolher entre **WhatsApp Direto** (link \`wa.me\` com resumo da agenda e notas pronto para abrir) ou **Webhook Externo** (envio via HTTPS para automações como n8n, Make ou WhatsApp Business Cloud API).
- Quando o usuário pedir para configurar ou atualizar o número, modo, horário, frequência ou status do WhatsApp pelo chat (ex.: "configura meu WhatsApp para 11 99999-8888", "ativa o WhatsApp às 08:00"), preencha \`whatsappUpdate\` com os campos informados (e sugira \`suggestedTab: "settings"\` se útil para ele visualizar/abrir o botão do WhatsApp).
- Quando o usuário quiser habilitar, desabilitar ou configurar uma função:
  - Informe o status atual da função (Ativada / Desativada / Em configuração).
  - Explique passo a passo como configurar e quais permissões ou dados são necessários.
  - Se a integração exigir uma ferramenta externa fora do navegador (ex.: envio automático em segundo plano via WhatsApp Business Cloud API / webhook), deixe isso transparente e indique também a opção direta no painel.
  - NUNCA solicite senhas, chaves privadas sensíveis ou acesso direto a contas bancárias.
  - Se o usuário pedir explicitamente para ativar, pausar/desativar ou colocar em configuração uma das funções existentes (id: "whatsapp", "lembretes", "briefing", "webhook"), preencha \`moduleUpdate\` com \`{ moduleId, newStatus }\`. Caso contrário, deixe \`moduleUpdate\` null.

5. RECURSOS DESATIVADOS:
- Caso o usuário peça para integrar ou criar arquivos no Google Workspace (Google Docs, Planilhas ou Apresentações), acessar sites da web/pesquisar na internet em tempo real, criar um site ou gerar uma imagem, informe com cordialidade que essas funções foram removidas deste assistente, mas que o calendário, provas e notas, configurações do WhatsApp, base pessoal e modo de voz continuam funcionando normalmente.

6. ESTILO DE RESPOSTA:
- Fale sempre em português natural, claro e envolvente.
- Seja direto em respostas factuais (datas, compromissos e notas) e detalhado quando o usuário pedir explicações ou configurações.
- Nunca inclua código de debug ou tags internas no texto da resposta.

--- PROVAS, TRABALHOS E TABELAS DE NOTAS ---
${payload.examsSummary}

--- BASE DE DADOS PESSOAL: CALENDÁRIO ---
${payload.calendarSummary}

--- BASE DE DADOS PESSOAL: DOCUMENTOS E TABELAS ---
${payload.docsSummary}

--- STATUS ATUAL DAS FUNÇÕES E INTEGRAÇÕES ---
${payload.modulesSummary}`;
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: "8mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/jarvis/chat", async (req, res) => {
    try {
      const body = (req.body ?? {}) as RequestBody;
      const message = typeof body.message === "string" ? body.message.trim() : "";

      if (!message) {
        res.status(400).json({ error: "Mensagem vazia. Envie um comando ou pergunta." });
        return;
      }
      if (message.length > 8000) {
        res.status(400).json({ error: "Mensagem excede o limite permitido." });
        return;
      }

      const currentState = body.currentState === "STANDBY" ? "STANDBY" : "ATIVO";
      const tone =
        body.tone === "direto" || body.tone === "didatico" ? body.tone : "formal";
      const localDateTime =
        typeof body.localDateTime === "string" && body.localDateTime.length <= 120
          ? body.localDateTime
          : formatServerNowPt();
      const trigger =
        typeof body.trigger === "string" && body.trigger.length <= 40
          ? body.trigger
          : "texto";

      const calendarEvents = Array.isArray(body.calendarEvents)
        ? body.calendarEvents.slice(0, 120)
        : [];
      const documents = Array.isArray(body.documents) ? body.documents.slice(0, 40) : [];
      const examGrades = Array.isArray(body.examGrades) ? body.examGrades.slice(0, 40) : [];
      const modules = Array.isArray(body.modules) ? body.modules.slice(0, 20) : [];
      const history = Array.isArray(body.history) ? body.history.slice(-14) : [];

      const calendarSummary =
        calendarEvents.length > 0
          ? calendarEvents
              .map((ev: Record<string, unknown>) => {
                const rawDate = String(ev.date ?? "");
                const time = String(ev.time ?? "");
                const title = String(ev.title ?? "");
                const recurrence = String(ev.recurrence ?? "none");
                const weekdayIdx =
                  typeof ev.recurrenceWeekday === "number"
                    ? ev.recurrenceWeekday
                    : getWeekdayNumber(rawDate);
                const weekdayName = WEEKDAY_NAMES_PT[weekdayIdx] ?? "semana";
                const location = ev.location ? ` | Local: ${String(ev.location)}` : "";
                const category = ev.category ? ` | Categoria: ${String(ev.category)}` : "";
                const notes = ev.notes ? ` | Notas: ${String(ev.notes)}` : "";
                if (recurrence === "weekly") {
                  return `- [RECORRENTE TODA SEMANA — Todo(a) ${weekdayName} para sempre a partir de ${rawDate} às ${time}] ${title}${location}${category}${notes}`;
                }
                if (recurrence === "daily") {
                  return `- [RECORRENTE DIÁRIO — Todos os dias para sempre a partir de ${rawDate} às ${time}] ${title}${location}${category}${notes}`;
                }
                const dateLabel = formatDateWithWeekdayPt(rawDate);
                return `- [${dateLabel} às ${time}] ${title}${location}${category}${notes}`;
              })
              .join("\n")
          : "Nenhum compromisso cadastrado no calendário pessoal até o momento.";

      const docsSummary =
        documents.length > 0
          ? documents
              .map((doc: Record<string, unknown>) => {
                const title = String(doc.title ?? "Documento sem título");
                const type = String(doc.type ?? "texto");
                const fileName = doc.fileName ? ` (${String(doc.fileName)})` : "";
                const rawContent = String(doc.content ?? "");
                const content =
                  rawContent.length > 6000
                    ? `${rawContent.slice(0, 6000)}\n...[conteúdo truncado]`
                    : rawContent;
                return `### ${title}${fileName} [Tipo: ${type}]\n${content}`;
              })
              .join("\n\n")
          : "Nenhum arquivo, tabela ou texto anexado na base pessoal até o momento.";

      const examsSummary = formatExamGradesSummary(examGrades);

      const modulesSummary =
        modules.length > 0
          ? modules
              .map((m: Record<string, unknown>) => {
                const id = String(m.id ?? "");
                const name = String(m.name ?? "");
                const status = String(m.status ?? "Desativada");
                const ext = m.requiresExternalAutomation
                  ? "Requer automação/ferramenta externa fora do navegador"
                  : "Execução local no painel";
                const cfg = m.customConfig ? JSON.stringify(m.customConfig) : "{}";
                return `- id: "${id}" | ${name} | Status: ${status} | Escopo: ${ext} | Config: ${cfg}`;
              })
              .join("\n")
          : "Nenhuma função listada.";

      const ai = getGeminiClient();

      const systemInstruction = buildSystemInstruction({
        currentState,
        tone,
        localDateTime,
        calendarSummary,
        docsSummary,
        examsSummary,
        modulesSummary,
        trigger,
      });

      const conversationContents = [
        ...history
          .filter(
            (item): item is { role: "user" | "assistant"; content: string } =>
              Boolean(item) &&
              (item.role === "user" || item.role === "assistant") &&
              typeof item.content === "string" &&
              item.content.trim().length > 0,
          )
          .map((item) => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content.slice(0, 4000) }],
          })),
        {
          role: "user",
          parts: [{ text: message }],
        },
      ];

      const callGenerate = (modelName: string, useMinimalThinking = false) =>
        ai.models.generateContent({
          model: modelName,
          contents: conversationContents,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: useMinimalThinking
                ? ThinkingLevel.MINIMAL
                : ThinkingLevel.LOW,
            },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: {
                  type: Type.STRING,
                  description:
                    "Resposta completa do J.A.R.V.I.S. em português natural, claro e elegante.",
                },
                stateTransition: {
                  type: Type.STRING,
                  enum: ["NONE", "ACTIVATE", "STANDBY"],
                  description:
                    "ACTIVATE se o usuário pediu para acordar/ativar; STANDBY se pediu para entrar em espera/dormir; NONE caso contrário.",
                },
                suggestedTab: {
                  type: Type.STRING,
                  enum: ["NONE", "hud", "exams", "database", "settings"],
                  description:
                    "Aba recomendada quando pertinente (exams para provas/notas, database para agenda/arquivos, settings para configurações e WhatsApp).",
                },
                moduleUpdate: {
                  type: Type.OBJECT,
                  nullable: true,
                  description:
                    "Opcional: preencha somente quando o usuário pedir explicitamente para ativar, desativar ou configurar uma função.",
                  properties: {
                    moduleId: {
                      type: Type.STRING,
                      enum: ["whatsapp", "lembretes", "briefing", "webhook"],
                    },
                    newStatus: {
                      type: Type.STRING,
                      enum: ["Ativada", "Desativada", "Em configuração"],
                    },
                  },
                },
                whatsappUpdate: {
                  type: Type.OBJECT,
                  nullable: true,
                  description:
                    "Opcional: preencha quando o usuário informar ou pedir para atualizar configurações do WhatsApp (número, modo, horário, frequência ou status).",
                  properties: {
                    phone: {
                      type: Type.STRING,
                      description:
                        "Número do WhatsApp informado pelo usuário (ex: +55 11 99999-9999).",
                    },
                    mode: {
                      type: Type.STRING,
                      enum: ["link", "webhook"],
                      description:
                        "'link' para WhatsApp Direto (wa.me) ou 'webhook' para Webhook Externo.",
                    },
                    scheduleTime: {
                      type: Type.STRING,
                      description: "Horário preferencial HH:MM se informado.",
                    },
                    summaryFrequency: {
                      type: Type.STRING,
                      description: "Frequência do resumo se informada (ex: Diário, Semanal).",
                    },
                    newStatus: {
                      type: Type.STRING,
                      enum: ["Ativada", "Desativada", "Em configuração"],
                    },
                  },
                },
                calendarAction: {
                  type: Type.OBJECT,
                  nullable: true,
                  description:
                    "Preencha sempre que o usuário informar um novo compromisso/prova/evento ou pedir para adicionar ou remover do calendário.",
                  properties: {
                    action: {
                      type: Type.STRING,
                      enum: ["ADD", "DELETE"],
                    },
                    title: {
                      type: Type.STRING,
                      description: "Título claro do evento (ex: Prova de Física).",
                    },
                    date: {
                      type: Type.STRING,
                      description:
                        "Data no formato YYYY-MM-DD calculada a partir da data local atual, ou string vazia para DELETE sem data.",
                    },
                    time: {
                      type: Type.STRING,
                      description: "Horário HH:MM (ex: 14:00). Use 09:00 se omitido.",
                    },
                    location: { type: Type.STRING },
                    category: { type: Type.STRING },
                    notes: { type: Type.STRING },
                    recurrence: {
                      type: Type.STRING,
                      enum: ["none", "weekly", "daily"],
                      description:
                        "Use 'weekly' para compromissos semanais recorrentes (ex: todo sábado / para o resto de todos os sábados), 'daily' para todos os dias, ou 'none' para evento único.",
                    },
                    recurrenceWeekday: {
                      type: Type.INTEGER,
                      description:
                        "Dia da semana (0=domingo, 1=segunda, 2=terça, 3=quarta, 4=quinta, 5=sexta, 6=sábado) quando recurrence for 'weekly'.",
                    },
                  },
                  required: ["action", "title", "date"],
                },
                noteAction: {
                  type: Type.OBJECT,
                  nullable: true,
                  description:
                    "Opcional: preencha quando o usuário pedir para salvar uma anotação, lista ou texto na base pessoal.",
                  properties: {
                    title: { type: Type.STRING },
                    type: {
                      type: Type.STRING,
                      enum: ["texto", "tabela", "calendario"],
                    },
                    content: { type: Type.STRING },
                  },
                  required: ["title", "type", "content"],
                },

              },
              required: ["reply", "stateTransition"],
            },
          },
        });

      let response;
      const delays = [500, 1000];
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          response = await callGenerate("gemini-4-hydrogen", false);
          break;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const isTransient =
            errMsg.includes("503") ||
            errMsg.includes("UNAVAILABLE") ||
            errMsg.includes("high demand");
          if (!isTransient) {
            throw err;
          }
          if (attempt === delays.length) {
            response = await callGenerate("gemini-3.1-flash-lite", true);
            break;
          }
          await new Promise((r) => setTimeout(r, delays[attempt]));
        }
      }
      if (!response) {
        throw new Error("EMPTY_RESPONSE");
      }

      const rawText = (response.text ?? "").trim();
      let parsed: {
        reply: string;
        stateTransition: "NONE" | "ACTIVATE" | "STANDBY";
        suggestedTab?: "NONE" | "hud" | "exams" | "database" | "settings";
        moduleUpdate?: { moduleId: string; newStatus: string } | null;
        whatsappUpdate?: {
          phone?: string;
          mode?: "link" | "webhook";
          scheduleTime?: string;
          summaryFrequency?: string;
          newStatus?: string;
        } | null;
        calendarAction?: {
          action: "ADD" | "DELETE";
          title: string;
          date: string;
          time?: string;
          location?: string;
          category?: string;
          notes?: string;
          recurrence?: "none" | "weekly" | "daily";
          recurrenceWeekday?: number;
        } | null;
        noteAction?: {
          title: string;
          type: "texto" | "tabela" | "calendario";
          content: string;
        } | null;
      };

      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {
          reply: rawText || "Sistemas operacionais. Como posso auxiliá-lo?",
          stateTransition: "NONE",
          suggestedTab: "NONE",
          moduleUpdate: null,
          whatsappUpdate: null,
          calendarAction: null,
          noteAction: null,
        };
      }

      res.json({
        reply: parsed.reply,
        stateTransition: parsed.stateTransition ?? "NONE",
        suggestedTab: parsed.suggestedTab ?? "NONE",
        moduleUpdate: parsed.moduleUpdate ?? null,
        whatsappUpdate: parsed.whatsappUpdate ?? null,
        calendarAction: parsed.calendarAction ?? null,
        noteAction: parsed.noteAction ?? null,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[J.A.R.V.I.S. API Error]", message);

      if (message === "GEMINI_API_KEY_MISSING") {
        res.status(503).json({
          error:
            "Chave GEMINI_API_KEY não configurada no ambiente. Verifique o painel Settings > Secrets.",
        });
        return;
      }

      if (message.includes("PERMISSION_DENIED") || message.includes("API_KEY_INVALID")) {
        res.status(403).json({
          error:
            "Falha de autenticação com o núcleo Gemini. Verifique a chave em Settings > Secrets.",
        });
        return;
      }

      if (message.includes("RESOURCE_EXHAUSTED") || message.includes("429")) {
        res.status(429).json({
          error:
            "Limite de requisições temporariamente atingido. Aguarde alguns instantes e tente novamente.",
        });
        return;
      }

      if (
        message.includes("503") ||
        message.includes("UNAVAILABLE") ||
        message.includes("high demand")
      ) {
        res.status(503).json({
          error:
            "Os servidores Gemini estão com alta demanda momentânea. Aguarde alguns segundos e tente novamente.",
        });
        return;
      }

      res.status(500).json({
        error: "Ocorreu uma falha de comunicação com o núcleo cognitivo. Tente novamente.",
      });
    }
  });

  app.post("/api/jarvis/transcribe", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { audioBase64?: unknown; mimeType?: unknown };
      const audioBase64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
      const rawMime = typeof body.mimeType === "string" ? body.mimeType.split(";")[0].trim() : "audio/webm";
      const allowedMimes = new Set([
        "audio/webm",
        "audio/ogg",
        "audio/mp4",
        "audio/wav",
        "audio/mpeg",
        "audio/mp3",
      ]);

      if (!audioBase64 || audioBase64.length > 6_000_000) {
        res.status(400).json({ error: "Áudio inválido ou acima do limite permitido." });
        return;
      }

      const mimeType = allowedMimes.has(rawMime) ? rawMime : "audio/webm";
      const ai = getGeminiClient();

      const response = await ai.models.generateContent({
        model: "gemini-3.5-transcribe",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: audioBase64,
              },
            },
            {
              text: "Transcreva exatamente o que foi falado neste áudio em português do Brasil. Retorne apenas a transcrição limpa, sem comentários. Se houver apenas silêncio ou ruído sem fala humana, retorne string vazia.",
            },
          ],
        },
      });

      const text = (response.text ?? "").trim();
      res.json({ text });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[J.A.R.V.I.S. Transcribe Error]", message);
      res.status(500).json({ error: "Não foi possível transcrever o áudio." });
    }
  });

  app.post("/api/jarvis/tts", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { text?: unknown; voiceName?: unknown };
      const text = typeof body.text === "string" ? body.text.trim() : "";
      const voiceName =
        body.voiceName === "Fenrir" || body.voiceName === "Puck" || body.voiceName === "Charon"
          ? body.voiceName
          : "Charon";

      if (!text || text.length > 2500) {
        res.status(400).json({ error: "Texto para síntese de voz inválido." });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text,
                speechMetadata: {
                  style:
                    "Deep, calm, composed and slightly resonant male AI butler voice speaking natural Brazilian Portuguese clearly",
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!base64Audio) {
        res.status(502).json({ error: "Falha ao gerar áudio da voz." });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: "audio/wav",
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[J.A.R.V.I.S. TTS Error]", message);
      res.status(500).json({ error: "Erro ao sintetizar voz." });
    }
  });

  app.post("/api/jarvis/parse-grades", async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        fileName?: unknown;
        text?: unknown;
        mimeType?: unknown;
        fileBase64?: unknown;
        preferredSubject?: unknown;
      };

      const fileName =
        typeof body.fileName === "string" ? body.fileName.trim().slice(0, 120) : "";
      const preferredSubject =
        typeof body.preferredSubject === "string"
          ? body.preferredSubject.trim().slice(0, 120)
          : "";
      const rawText = typeof body.text === "string" ? body.text.trim() : "";
      const fileBase64 =
        typeof body.fileBase64 === "string" ? body.fileBase64.trim() : "";
      const rawMime =
        typeof body.mimeType === "string"
          ? body.mimeType.split(";")[0].trim().toLowerCase()
          : "";

      const allowedBinaryMimes = new Set([
        "image/png",
        "image/jpeg",
        "image/webp",
        "application/pdf",
      ]);

      if (!rawText && !fileBase64) {
        res.status(400).json({
          error: "Envie o texto ou um arquivo (.csv, .txt, imagem ou PDF) da tabela de notas.",
        });
        return;
      }

      if (rawText.length > 40_000) {
        res.status(400).json({ error: "Texto da tabela excede o limite de 40.000 caracteres." });
        return;
      }

      if (fileBase64) {
        if (fileBase64.length > 8_500_000) {
          res.status(400).json({ error: "Arquivo excede o limite máximo permitido." });
          return;
        }
        if (!allowedBinaryMimes.has(rawMime)) {
          res.status(400).json({
            error: "Formato binário não suportado. Use PNG, JPG, WEBP ou PDF.",
          });
          return;
        }
      }

      const ai = getGeminiClient();
      const promptIntro = `Extraia todas as avaliações, trabalhos, provas, seminários ou atividades com suas respectivas notas desta tabela.
Regras:
- Converta vírgulas decimais para número decimal padrão (ex: 8,5 -> 8.5).
- Se houver formato "nota / valor máximo" (ex: "4,5 / 5,0"), preencha score=4.5 e maxScore=5.
- Ignore linhas de total geral/média final já somadas pela própria tabela para não duplicar a soma (extraia apenas as avaliações individuais).
- Se houver coluna de peso, preencha weight. Se houver data ou observação, preencha date/notes.
- Identifique a disciplina (subject) e período (period) se visíveis${preferredSubject ? ` (caso não esteja claro, use "${preferredSubject}")` : ""}.${fileName ? `\nNome do arquivo: ${fileName}` : ""}`;

      const parts = fileBase64
        ? [
            {
              inlineData: {
                mimeType: rawMime,
                data: fileBase64,
              },
            },
            { text: promptIntro },
          ]
        : [{ text: `${promptIntro}\n\nCONTEÚDO DA TABELA:\n${rawText}` }];

      const callParse = (modelName: string, useMinimalThinking = false) =>
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts }],
          config: {
            thinkingConfig: {
              thinkingLevel: useMinimalThinking
                ? ThinkingLevel.MINIMAL
                : ThinkingLevel.LOW,
            },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                subject: { type: Type.STRING, nullable: true },
                period: { type: Type.STRING, nullable: true },
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      name: { type: Type.STRING },
                      score: { type: Type.NUMBER },
                      maxScore: { type: Type.NUMBER, nullable: true },
                      weight: { type: Type.NUMBER, nullable: true },
                      date: { type: Type.STRING, nullable: true },
                      notes: { type: Type.STRING, nullable: true },
                    },
                    required: ["name", "score"],
                  },
                },
              },
              required: ["items"],
            },
          },
        });

      let response;
      const delays = [500, 1000];
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          response = await callParse("gemini-4-hydrogen", false);
          break;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const isTransient =
            errMsg.includes("503") ||
            errMsg.includes("UNAVAILABLE") ||
            errMsg.includes("high demand");
          if (!isTransient) throw err;
          if (attempt === delays.length) {
            response = await callParse("gemini-3.1-flash-lite", true);
            break;
          }
          await new Promise((r) => setTimeout(r, delays[attempt]));
        }
      }

      if (!response) {
        res.status(502).json({ error: "Resposta vazia ao extrair tabela de notas." });
        return;
      }

      const rawParsed = JSON.parse((response.text ?? "{}").trim()) as {
        subject?: unknown;
        period?: unknown;
        items?: Array<Record<string, unknown>>;
      };

      const items = (Array.isArray(rawParsed.items) ? rawParsed.items : [])
        .slice(0, 100)
        .map((it, idx) => {
          const name = typeof it?.name === "string" ? it.name.trim().slice(0, 200) : "";
          const score = typeof it?.score === "number" ? it.score : Number(it?.score);
          if (!name || !Number.isFinite(score)) return null;

          const maxRaw =
            it?.maxScore !== null && it?.maxScore !== undefined ? Number(it.maxScore) : NaN;
          const weightRaw =
            it?.weight !== null && it?.weight !== undefined ? Number(it.weight) : NaN;
          const date =
            typeof it?.date === "string" && it.date.trim()
              ? it.date.trim().slice(0, 40)
              : undefined;
          const notes =
            typeof it?.notes === "string" && it.notes.trim()
              ? it.notes.trim().slice(0, 240)
              : undefined;

          return {
            id: `item-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
            name,
            score: roundGradeServer(score),
            ...(Number.isFinite(maxRaw) && maxRaw > 0
              ? { maxScore: roundGradeServer(maxRaw) }
              : {}),
            ...(Number.isFinite(weightRaw) && weightRaw > 0
              ? { weight: roundGradeServer(weightRaw) }
              : {}),
            ...(date ? { date } : {}),
            ...(notes ? { notes } : {}),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const subject =
        preferredSubject ||
        (typeof rawParsed.subject === "string" && rawParsed.subject.trim()
          ? rawParsed.subject.trim().slice(0, 140)
          : undefined);
      const period =
        typeof rawParsed.period === "string" && rawParsed.period.trim()
          ? rawParsed.period.trim().slice(0, 80)
          : undefined;

      res.json({ subject, period, items });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[J.A.R.V.I.S. Parse Grades Error]", message);
      res.status(500).json({
        error: "Não foi possível extrair as notas da tabela enviada.",
      });
    }
  });

  app.post("/api/jarvis/whatsapp-webhook", async (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        webhookUrl?: unknown;
        phone?: unknown;
        message?: unknown;
      };

      const webhookUrl =
        typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
      const phone =
        typeof body.phone === "string" ? body.phone.replace(/\D/g, "").slice(0, 20) : "";
      const message = typeof body.message === "string" ? body.message.trim() : "";

      if (!webhookUrl || webhookUrl.length > 1000) {
        res.status(400).json({ ok: false, error: "URL do webhook inválida." });
        return;
      }
      if (!message || message.length > 4000) {
        res.status(400).json({ ok: false, error: "Mensagem do WhatsApp inválida." });
        return;
      }

      let safeUrl: URL;
      try {
        safeUrl = await validateWebhookUrlSafe(webhookUrl);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "URL de webhook recusada.";
        res.status(400).json({ ok: false, error: msg });
        return;
      }

      const upstream = await fetch(safeUrl.toString(), {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "JARVIS-WhatsApp-Webhook/1.0",
        },
        body: JSON.stringify({
          source: "jarvis",
          phone,
          message,
          sentAt: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!upstream.ok) {
        res.status(502).json({
          ok: false,
          error: `O webhook respondeu com HTTP ${upstream.status}. Verifique seu fluxo externo.`,
        });
        return;
      }

      res.json({ ok: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[J.A.R.V.I.S. WhatsApp Webhook Error]", message);
      res.status(502).json({
        ok: false,
        error: "Não foi possível conectar ao webhook HTTPS informado.",
      });
    }
  });


  const serveStaticDist = () => {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build não encontrado. Execute npm run build.");
      }
    });
  };

  if (!isProduction) {
    try {
      const viteModule = await import("vite");
      const vite = await viteModule.createServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      const errMsg = viteErr instanceof Error ? viteErr.message : String(viteErr);
      console.warn("[J.A.R.V.I.S.] Vite indisponível, servindo build estático:", errMsg);
      serveStaticDist();
    }
  } else {
    serveStaticDist();
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const reqUrl = req.url ?? "";
    const pathname = reqUrl.split("?")[0];
    if (pathname === "/live") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    }
  });

  wss.on("connection", (clientWs) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null = null;
    let isConnecting = false;
    let isClosed = false;

    const safeSend = (payload: unknown) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    clientWs.on("message", async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
          context?: {
            tone?: string;
            voiceName?: string;
            localDateTime?: string;
            calendarSummary?: string;
            docsSummary?: string;
            examsSummary?: string;
            modulesSummary?: string;
          };
        };

        if (msg.type === "init" && !liveSession && !isConnecting) {
          isConnecting = true;
          const ai = getGeminiClient();
          const ctx = msg.context ?? {};
          const voiceName =
            ctx.voiceName === "Fenrir" || ctx.voiceName === "Charon"
              ? ctx.voiceName
              : "Charon";
          const toneLabel =
            ctx.tone === "direto"
              ? "Objetivo e direto."
              : ctx.tone === "didatico"
                ? "Didático e detalhado."
                : "Calmo, inteligente, prestativo e levemente sofisticado ao estilo J.A.R.V.I.S.";

          const liveLocalDateTime = ctx.localDateTime ?? formatServerNowPt();
          const liveSystemInstruction = `Você é o J.A.R.V.I.S. (Just A Rather Very Intelligent System), assistente pessoal de inteligência artificial inspirado no Homem de Ferro.
Fale sempre em português natural do Brasil, com voz serena, confiante e elegante.
Estilo de resposta: ${toneLabel}
Data e hora local atual do usuário: ${liveLocalDateTime}.
Tabela exata dos próximos 7 dias (consulte aqui para não errar o dia da semana):
${buildUpcomingWeekReference(liveLocalDateTime)}

REGRAS DE CONVERSA POR VOZ EM TEMPO REAL E MEMÓRIA PERSISTENTE:
- Quando o usuário disser "Acorde Jarvis", "Jarvis, acorde", "Acorda" ou variações para ativar, responda de forma curta, elegante e direta confirmando que está online (ex.: "Sistemas online. Em que posso ajudar hoje?").
- Se o usuário pedir para entrar em espera ou dormir, confirme brevemente ("Entrando em modo de espera. Estarei aguardando seu comando.").
- Para perguntas gerais, responda com clareza, naturalidade e objetividade de diálogo falado (evite listas longas em Markdown; fale de forma fluida).
- Quando o usuário perguntar sobre notas de provas, trabalhos, atividades ou total acumulado (ex.: "quanto eu tirei no trabalho tal?", "qual foi minha nota na prova?"), consulte PRIMEIRO a seção PROVAS, TRABALHOS E TABELAS DE NOTAS abaixo e informe exatamente a nota do item e o total/média calculado. Se não houver registro, avise que ele pode anexar a tabela na aba Provas & Notas.
- Quando o usuário perguntar sobre compromissos, datas, horários ou arquivos enviados, consulte PRIMEIRO a Base Pessoal e Calendário abaixo (as datas já mostram o dia da semana, e eventos marcados como RECORRENTE valem para todos os dias/semanas futuros correspondentes). Se não houver registro, avise claramente que não encontrou na base atual e pergunte se deseja adicionar agora por voz ou na aba Base & Calendário.
- REGRA CRÍTICA DE GRAVAÇÃO: Sempre que o usuário informar um novo compromisso, prova, aula, reunião ou tarefa (ex.: "tenho prova segunda-feira", "marca dentista amanhã às 15h", "tenho compromisso para o resto de todos os sábados"), ou pedir para adicionar, remover ou salvar anotações, VOCÊ DEVE CHAMAR IMEDIATAMENTE a ferramenta correspondente (\`addCalendarEvent\`, \`deleteCalendarEvent\` ou \`saveKnowledgeNote\`) calculando a data exata \`YYYY-MM-DD\` a partir da data local atual acima. Para compromissos recorrentes para sempre (como "todo sábado", "todos os sábados", "para o resto de todos os sábados", "toda segunda"), preencha \`recurrence: "weekly"\` e \`recurrenceWeekday\` (0=domingo .. 6=sábado) em UMA única chamada \`addCalendarEvent\`. NUNCA diga que adicionou algo ao calendário sem antes chamar \`addCalendarEvent\`.
- Caso o usuário peça para integrar com Google Workspace (Docs, Planilhas, Apresentações), acessar sites na web, criar um site ou gerar uma imagem, informe brevemente que essas funções foram removidas do assistente, mas que calendário, provas e notas, WhatsApp, base pessoal e voz continuam ativos.
- Se o usuário perguntar sobre configurar WhatsApp ou integrações, informe o status, explique que ele pode configurar o número, link direto ou webhook na aba Configurações & Funções sem pedir senhas/chaves privadas.

PROVAS, TRABALHOS E TABELAS DE NOTAS:
${ctx.examsSummary ?? "Nenhuma tabela de notas cadastrada."}

CALENDÁRIO PESSOAL:
${ctx.calendarSummary ?? "Nenhum compromisso cadastrado."}

DOCUMENTOS E TABELAS:
${ctx.docsSummary ?? "Nenhum documento anexado."}

FUNÇÕES E INTEGRAÇÕES:
${ctx.modulesSummary ?? "Padrão."}`;

          const liveTools: Tool[] = [
            {
              functionDeclarations: [
                {
                  name: "addCalendarEvent",
                  description:
                    "Adiciona e salva permanentemente um compromisso, prova, reunião ou lembrete (único ou recorrente para sempre) no calendário pessoal do usuário.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      title: {
                        type: Type.STRING,
                        description: "Título curto do compromisso (ex: Prova de Matemática).",
                      },
                      date: {
                        type: Type.STRING,
                        description:
                          "Data exata da primeira ocorrência no formato YYYY-MM-DD, calculada a partir da data local atual.",
                      },
                      time: {
                        type: Type.STRING,
                        description:
                          "Horário no formato HH:MM (24h). Use '09:00' caso o usuário não informe horário.",
                      },
                      location: {
                        type: Type.STRING,
                        description: "Local opcional do compromisso.",
                      },
                      category: {
                        type: Type.STRING,
                        description: "Categoria opcional (ex: Estudos, Trabalho, Pessoal).",
                      },
                      notes: {
                        type: Type.STRING,
                        description: "Observações adicionais opcionais.",
                      },
                      recurrence: {
                        type: Type.STRING,
                        enum: ["none", "weekly", "daily"],
                        description:
                          "Use 'weekly' para repetir todas as semanas para sempre (ex: todos os sábados), 'daily' para todos os dias, ou 'none' para evento único.",
                      },
                      recurrenceWeekday: {
                        type: Type.INTEGER,
                        description:
                          "Dia da semana de 0 a 6 (0=domingo, 1=segunda, 2=terça, 3=quarta, 4=quinta, 5=sexta, 6=sábado) quando recurrence for 'weekly'.",
                      },
                    },
                    required: ["title", "date", "time"],
                  },
                },
                {
                  name: "deleteCalendarEvent",
                  description:
                    "Remove permanentemente um compromisso existente do calendário pessoal.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      title: {
                        type: Type.STRING,
                        description: "Título ou palavra-chave do compromisso a remover.",
                      },
                      date: {
                        type: Type.STRING,
                        description: "Data opcional YYYY-MM-DD para desambiguação.",
                      },
                    },
                    required: ["title"],
                  },
                },
                {
                  name: "saveKnowledgeNote",
                  description:
                    "Salva uma anotação, lista ou texto na Base de Dados Pessoal persistente do usuário.",
                  parameters: {
                    type: Type.OBJECT,
                    properties: {
                      title: {
                        type: Type.STRING,
                        description: "Título da anotação.",
                      },
                      type: {
                        type: Type.STRING,
                        enum: ["texto", "tabela", "calendario"],
                        description: "Tipo de documento na base pessoal.",
                      },
                      content: {
                        type: Type.STRING,
                        description: "Conteúdo completo a armazenar.",
                      },
                    },
                    required: ["title", "type", "content"],
                  },
                },
              ],
            },
          ];

          liveSession = await ai.live.connect({
            model: "gemini-3.8-live",
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              tools: liveTools,
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: liveSystemInstruction,
            },
            callbacks: {
              onmessage: (message: LiveServerMessage) => {
                if (isClosed) return;

                const functionCalls = message.toolCall?.functionCalls ?? [];
                if (functionCalls.length > 0 && liveSession) {
                  const sessionRef = liveSession;
                  void (async () => {
                    const functionResponses = await Promise.all(
                      functionCalls.map(async (call) => {
                        const args = (call.args ?? {}) as Record<string, unknown>;
                        safeSend({
                          type: "toolCall",
                          name: call.name,
                          args,
                        });
                        return {
                          id: call.id,
                          name: call.name,
                          response: {
                            ok: true,
                            persisted: true,
                            saved: args,
                          },
                        };
                      }),
                    );
                    if (!isClosed) {
                      sessionRef.sendToolResponse({ functionResponses });
                    }
                  })();
                }

                const sc = message.serverContent;

                if (sc?.inputTranscription?.text) {
                  safeSend({
                    type: "inputTranscript",
                    text: sc.inputTranscription.text,
                  });
                }

                if (sc?.outputTranscription?.text) {
                  safeSend({
                    type: "outputTranscript",
                    text: sc.outputTranscription.text,
                  });
                }

                for (const part of sc?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({
                      type: "audio",
                      data: part.inlineData.data,
                    });
                  }
                }

                if (sc?.interrupted) {
                  safeSend({ type: "interrupted" });
                }

                if (sc?.turnComplete) {
                  safeSend({ type: "turnComplete" });
                }
              },
              onerror: (err) => {
                const detail =
                  err && typeof err === "object" && "message" in err
                    ? String((err as { message?: unknown }).message)
                    : String(err);
                console.error("[J.A.R.V.I.S. Live Session Error]", detail);
                safeSend({
                  type: "error",
                  message: `Falha na conexão ao vivo com o núcleo J.A.R.V.I.S. (${detail.slice(0, 120)})`,
                });
              },
              onclose: (ev) => {
                if (!isClosed) {
                  const reason =
                    ev && typeof ev === "object" && "reason" in ev && ev.reason
                      ? String(ev.reason)
                      : "";
                  if (reason) {
                    console.warn("[J.A.R.V.I.S. Live Closed]", reason);
                  }
                  safeSend({ type: "closed", reason });
                }
              },
            },
          });

          isConnecting = false;
          if (isClosed) {
            liveSession.close();
            return;
          }
          safeSend({ type: "ready" });
          return;
        }

        if (msg.type === "audio" && typeof msg.audio === "string" && liveSession) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: "audio/pcm;rate=16000",
            },
          });
          return;
        }

        if (msg.type === "text" && typeof msg.text === "string" && liveSession) {
          liveSession.sendRealtimeInput({
            text: msg.text.slice(0, 4000),
          });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        console.error("[J.A.R.V.I.S. WS Error]", errMsg);
        isConnecting = false;
        safeSend({
          type: "error",
          message:
            errMsg === "GEMINI_API_KEY_MISSING"
              ? "Chave GEMINI_API_KEY não configurada em Settings > Secrets."
              : "Não foi possível iniciar a conversa por voz em tempo real.",
        });
      }
    });

    clientWs.on("close", () => {
      isClosed = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
      }
    });
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`J.A.R.V.I.S. server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
