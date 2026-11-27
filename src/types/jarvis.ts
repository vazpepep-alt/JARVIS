export type SystemState = "STANDBY" | "ATIVO";

export type VoiceTone = "formal" | "direto" | "didatico";

export type ActiveTab = "hud" | "visor" | "exams" | "database" | "settings";

export type ModuleStatus = "Ativada" | "Desativada" | "Em configuração";

export type RecurrenceRule = "none" | "weekly" | "daily";

export type ExamCalculationMode = "sum" | "average" | "weighted";

export interface ExamGradeItem {
  id: string;
  name: string;
  score: number;
  maxScore?: number;
  weight?: number;
  date?: string;
  notes?: string;
}

export interface ExamGradeRecord {
  id: string;
  subject: string;
  period?: string;
  calculationMode: ExamCalculationMode;
  passingGrade?: number;
  sourceFileName?: string;
  items: ExamGradeItem[];
  updatedAt: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD (start date for recurring events)
  time: string; // HH:MM
  location?: string;
  notes?: string;
  category?: string;
  recurrence?: RecurrenceRule;
  recurrenceWeekday?: number; // 0 (Sunday) .. 6 (Saturday)
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  type: "arquivo" | "texto" | "tabela" | "calendario";
  fileName?: string;
  content: string;
  updatedAt: string;
}

export interface ModuleConfig {
  id: string;
  name: string;
  category: string;
  description: string;
  status: ModuleStatus;
  requiresExternalAutomation: boolean;
  externalNote: string;
  permissionsNeeded: string[];
  setupSteps: string[];
  templateLabel: string;
  templateContent: string;
  customConfig: {
    targetContactOrChannel?: string;
    scheduleTime?: string;
    autoDraftReplies?: boolean;
    summaryFrequency?: string;
    whatsappPhone?: string;
    whatsappMode?: "link" | "webhook";
    whatsappWebhookUrl?: string;
    whatsappIncludeAgenda?: boolean;
    whatsappIncludeGrades?: boolean;
    whatsappCustomNote?: string;
  };
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  trigger?: "texto" | "voz" | "palma-acorde" | "comando-rapido";
  stateAfter?: SystemState;
}

export interface VoiceSettings {
  ttsEnabled: boolean;
  ttsEngine: "neural" | "navegador";
  neuralVoice: "Charon" | "Fenrir";
  voiceURI: string;
  rate: number;
  pitch: number;
  tone: VoiceTone;
  micEnabled: boolean;
  clapSensitivity: number; // 1 to 100
  requireClapBeforeWake: boolean;
}

export interface JarvisChatRequest {
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  currentState: SystemState;
  tone: VoiceTone;
  localDateTime: string;
  calendarEvents: CalendarEvent[];
  documents: KnowledgeDoc[];
  examGrades: ExamGradeRecord[];
  modules: Array<{
    id: string;
    name: string;
    status: ModuleStatus;
    requiresExternalAutomation: boolean;
    customConfig: ModuleConfig["customConfig"];
  }>;
  trigger?: ChatMessage["trigger"];
}

export interface JarvisChatResponse {
  reply: string;
  stateTransition: "NONE" | "ACTIVATE" | "STANDBY";
  suggestedTab?: ActiveTab | "NONE";
  moduleUpdate?: {
    moduleId: string;
    newStatus: ModuleStatus;
  } | null;
  whatsappUpdate?: {
    phone?: string;
    mode?: "link" | "webhook";
    scheduleTime?: string;
    summaryFrequency?: string;
    newStatus?: ModuleStatus;
  } | null;
  calendarAction?: {
    action: "ADD" | "DELETE";
    title: string;
    date: string;
    time?: string;
    location?: string;
    category?: string;
    notes?: string;
    recurrence?: RecurrenceRule;
    recurrenceWeekday?: number;
  } | null;
  noteAction?: {
    title: string;
    type: "texto" | "tabela" | "calendario";
    content: string;
  } | null;
}
