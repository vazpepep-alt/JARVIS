import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { CloudOff, Power } from "lucide-react";
import { DEFAULT_MODULES, DEFAULT_VOICE_SETTINGS } from "./data/defaultModules";
import { ExamsGradesPanel } from "./components/ExamsGradesPanel";
import { HudPanel } from "./components/HudPanel";
import { IronManVisorPanel } from "./components/IronManVisorPanel";
import { KnowledgeBasePanel } from "./components/KnowledgeBasePanel";
import { SettingsFunctionsPanel } from "./components/SettingsFunctionsPanel";
import {
  deleteCalendarEventFromCloud,
  deleteExamGradeFromCloud,
  deleteKnowledgeDocFromCloud,
  saveCalendarEventToCloud,
  saveExamGradeToCloud,
  saveKnowledgeDocToCloud,
  savePreferencesToCloud,
  signInWithGoogleCloud,
  signOutFromCloud,
  subscribeToAuth,
  subscribeUserCalendarEvents,
  subscribeUserDocuments,
  subscribeUserExamGrades,
  subscribeUserPreferences,
} from "./firebase";
import { useLiveJarvis } from "./hooks/useLiveJarvis";
import {
  extractCommandAfterWake,
  isSleepPhrase,
  isWakePhrase,
  useVoiceEngine,
} from "./hooks/useVoiceEngine";
import {
  ActiveTab,
  CalendarEvent,
  ChatMessage,
  ExamGradeRecord,
  JarvisChatResponse,
  KnowledgeDoc,
  ModuleConfig,
  ModuleStatus,
  SystemState,
  VoiceSettings,
} from "./types/jarvis";

const STORAGE_KEYS = {
  events: "jarvis_calendar_events_v1",
  docs: "jarvis_knowledge_docs_v1",
  exams: "jarvis_exam_grades_v1",
  modules: "jarvis_modules_v1",
  voice: "jarvis_voice_settings_v1",
};

function formatTimeNow(): string {
  return new Date().toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getLocalIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatLocalDateTimeWithIso(): string {
  const now = new Date();
  const weekday = now.toLocaleDateString("pt-BR", { weekday: "long" });
  return `${getLocalIsoDate(now)} (${weekday}), ${formatTimeNow()}`;
}

function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("hud");
  const [systemState, setSystemState] = useState<SystemState>("STANDBY");
  const [isProcessing, setIsProcessing] = useState(false);

  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(() =>
    loadFromStorage<CalendarEvent[]>(STORAGE_KEYS.events, []),
  );
  const [documents, setDocuments] = useState<KnowledgeDoc[]>(() =>
    loadFromStorage<KnowledgeDoc[]>(STORAGE_KEYS.docs, []),
  );
  const [examGrades, setExamGrades] = useState<ExamGradeRecord[]>(() =>
    loadFromStorage<ExamGradeRecord[]>(STORAGE_KEYS.exams, []),
  );
  const [modules, setModules] = useState<ModuleConfig[]>(() =>
    loadFromStorage<ModuleConfig[]>(STORAGE_KEYS.modules, DEFAULT_MODULES),
  );
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => {
    const saved = loadFromStorage<Partial<VoiceSettings>>(STORAGE_KEYS.voice, {});
    return {
      ...DEFAULT_VOICE_SETTINGS,
      ...saved,
      pitch: saved.pitch === 0.94 ? DEFAULT_VOICE_SETTINGS.pitch : (saved.pitch ?? DEFAULT_VOICE_SETTINGS.pitch),
    };
  });

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: "init-standby",
      role: "assistant",
      content:
        "Sistema em modo de espera (Standby). Ative o microfone e diga \"Jarvis, acorde\" após uma palma, ou clique em Ativar Sistema quando precisar.",
      timestamp: formatTimeNow(),
    },
  ]);


  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudAuthReady, setCloudAuthReady] = useState(false);
  const [cloudAuthLoading, setCloudAuthLoading] = useState(false);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudFatalError, setCloudFatalError] = useState<Error | null>(null);

  if (cloudFatalError) {
    throw cloudFatalError;
  }

  const notifiedEventsRef = useRef<Set<string>>(new Set());
  const calendarEventsRef = useRef(calendarEvents);
  const documentsRef = useRef(documents);
  const examGradesRef = useRef(examGrades);
  const modulesRef = useRef(modules);
  const voiceSettingsRef = useRef(voiceSettings);
  const syncedEventsUidRef = useRef<string | null>(null);
  const syncedDocsUidRef = useRef<string | null>(null);
  const syncedExamsUidRef = useRef<string | null>(null);
  const syncedPrefsUidRef = useRef<string | null>(null);

  useEffect(() => {
    calendarEventsRef.current = calendarEvents;
  }, [calendarEvents]);

  useEffect(() => {
    documentsRef.current = documents;
  }, [documents]);

  useEffect(() => {
    examGradesRef.current = examGrades;
  }, [examGrades]);

  useEffect(() => {
    modulesRef.current = modules;
  }, [modules]);

  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
  }, [voiceSettings]);

  const handleCloudWriteError = useCallback((err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("quota exceeded")) {
      setCloudSyncError("Cota diária gratuita do banco na nuvem atingida.");
      return;
    }
    setCloudFatalError(err instanceof Error ? err : new Error(msg));
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    const unsubAuth = subscribeToAuth((user) => {
      setCloudUser(user);
      setCloudAuthReady(true);
      if (!user) {
        syncedEventsUidRef.current = null;
        syncedDocsUidRef.current = null;
        syncedExamsUidRef.current = null;
        syncedPrefsUidRef.current = null;
      }
    });
    return () => {
      unsubAuth();
    };
  }, []);

  // Subscribe to Firestore collections & migrate unsynced local data once on login
  useEffect(() => {
    if (!cloudUser) return;
    const uid = cloudUser.uid;

    const unsubEvents = subscribeUserCalendarEvents(
      uid,
      (cloudItems) => {
        if (syncedEventsUidRef.current !== uid) {
          syncedEventsUidRef.current = uid;
          const cloudIds = new Set(cloudItems.map((c) => c.id));
          const cloudKeys = new Set(
            cloudItems.map(
              (c) => `${c.date}|${c.time}|${c.title.trim().toLowerCase()}`,
            ),
          );
          const pendingLocal = calendarEventsRef.current.filter((localEv) => {
            const key = `${localEv.date}|${localEv.time}|${localEv.title.trim().toLowerCase()}`;
            return !cloudIds.has(localEv.id) && !cloudKeys.has(key);
          });
          for (const ev of pendingLocal) {
            void saveCalendarEventToCloud(uid, ev).catch(handleCloudWriteError);
          }
          setCalendarEvents([...cloudItems, ...pendingLocal]);
          return;
        }
        setCalendarEvents(cloudItems);
      },
      handleCloudWriteError,
    );

    const unsubDocs = subscribeUserDocuments(
      uid,
      (cloudDocs) => {
        if (syncedDocsUidRef.current !== uid) {
          syncedDocsUidRef.current = uid;
          const cloudIds = new Set(cloudDocs.map((d) => d.id));
          const cloudKeys = new Set(
            cloudDocs.map(
              (d) => `${d.title.trim().toLowerCase()}|${d.content.trim()}`,
            ),
          );
          const pendingLocal = documentsRef.current.filter((localDoc) => {
            const key = `${localDoc.title.trim().toLowerCase()}|${localDoc.content.trim()}`;
            return !cloudIds.has(localDoc.id) && !cloudKeys.has(key);
          });
          for (const docItem of pendingLocal) {
            void saveKnowledgeDocToCloud(uid, docItem).catch(handleCloudWriteError);
          }
          setDocuments([...pendingLocal, ...cloudDocs]);
          return;
        }
        setDocuments(cloudDocs);
      },
      handleCloudWriteError,
    );

    const unsubExams = subscribeUserExamGrades(
      uid,
      (cloudExams) => {
        if (syncedExamsUidRef.current !== uid) {
          syncedExamsUidRef.current = uid;
          const cloudIds = new Set(cloudExams.map((x) => x.id));
          const cloudKeys = new Set(
            cloudExams.map(
              (x) => `${x.subject.trim().toLowerCase()}|${x.items.length}`,
            ),
          );
          const pendingLocal = examGradesRef.current.filter((localExam) => {
            const key = `${localExam.subject.trim().toLowerCase()}|${localExam.items.length}`;
            return !cloudIds.has(localExam.id) && !cloudKeys.has(key);
          });
          for (const ex of pendingLocal) {
            void saveExamGradeToCloud(uid, ex).catch(handleCloudWriteError);
          }
          setExamGrades([...pendingLocal, ...cloudExams]);
          return;
        }
        setExamGrades(cloudExams);
      },
      handleCloudWriteError,
    );

    const unsubPrefs = subscribeUserPreferences(
      uid,
      (prefs) => {
        if (!prefs.exists) {
          if (syncedPrefsUidRef.current !== uid) {
            syncedPrefsUidRef.current = uid;
            void savePreferencesToCloud(
              uid,
              voiceSettingsRef.current,
              modulesRef.current,
            ).catch(handleCloudWriteError);
          }
          return;
        }
        syncedPrefsUidRef.current = uid;
        if (prefs.voiceSettings) {
          setVoiceSettings((prev) => ({
            ...DEFAULT_VOICE_SETTINGS,
            ...prev,
            ...prefs.voiceSettings,
          }));
        }
        if (prefs.moduleStates) {
          setModules((prev) =>
            prev.map((mod) => {
              const savedMod = prefs.moduleStates?.[mod.id];
              if (!savedMod) return mod;
              return {
                ...mod,
                status: savedMod.status ?? mod.status,
                customConfig: {
                  ...mod.customConfig,
                  ...(savedMod.customConfig ?? {}),
                },
              };
            }),
          );
        }
      },
      handleCloudWriteError,
    );

    return () => {
      unsubEvents();
      unsubDocs();
      unsubExams();
      unsubPrefs();
    };
  }, [cloudUser, handleCloudWriteError]);

  const handleCloudSignIn = useCallback(async () => {
    setCloudSyncError(null);
    setCloudAuthLoading(true);
    try {
      await signInWithGoogleCloud();
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (
        code !== "auth/popup-closed-by-user" &&
        code !== "auth/cancelled-popup-request"
      ) {
        setCloudSyncError(
          "Não foi possível conectar a conta Google. Verifique se popups estão liberados.",
        );
      }
    } finally {
      setCloudAuthLoading(false);
    }
  }, []);

  const handleCloudSignOut = useCallback(async () => {
    setCloudSyncError(null);
    setCloudAuthLoading(true);
    try {
      await signOutFromCloud();
    } finally {
      setCloudAuthLoading(false);
    }
  }, []);


  // Persist local databases & settings
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.events, JSON.stringify(calendarEvents));
    } catch {
      // Ignore storage quota errors
    }
  }, [calendarEvents]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.docs, JSON.stringify(documents));
    } catch {
      // Ignore storage quota errors
    }
  }, [documents]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.exams, JSON.stringify(examGrades));
    } catch {
      // Ignore storage quota errors
    }
  }, [examGrades]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.modules, JSON.stringify(modules));
    } catch {
      // Ignore storage quota errors
    }
  }, [modules]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.voice, JSON.stringify(voiceSettings));
    } catch {
      // Ignore storage quota errors
    }
  }, [voiceSettings]);

  const appendMessage = useCallback((msg: Omit<ChatMessage, "id" | "timestamp">) => {
    const newMsg: ChatMessage = {
      ...msg,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: formatTimeNow(),
    };
    setMessages((prev) => [...prev, newMsg]);
    return newMsg;
  }, []);

  const speakRef = useRef<(text: string) => void>(() => {});

  const handleWake = useCallback(
    (source: "palma-acorde" | "voz" | "manual") => {
      setSystemState("ATIVO");
      const wakeReply = "Sistemas online. Em que posso ajudar hoje?";
      appendMessage({
        role: "system",
        content:
          source === "palma-acorde"
            ? "Transição de estado: STANDBY → ATIVO (Palma + Acorde)"
            : source === "voz"
              ? "Transição de estado: STANDBY → ATIVO (Comando de voz)"
              : "Transição de estado: STANDBY → ATIVO",
      });
      appendMessage({
        role: "assistant",
        content: wakeReply,
        trigger: source === "palma-acorde" ? "palma-acorde" : undefined,
        stateAfter: "ATIVO",
      });
      speakRef.current(wakeReply);
    },
    [appendMessage],
  );

  const handleSleep = useCallback(() => {
    setSystemState("STANDBY");
    const sleepReply =
      "Entrando em modo de espera. Estarei aguardando seu próximo comando.";
    appendMessage({
      role: "system",
      content: "Transição de estado: ATIVO → STANDBY",
    });
    appendMessage({
      role: "assistant",
      content: sleepReply,
      stateAfter: "STANDBY",
    });
    speakRef.current(sleepReply);
  }, [appendMessage]);

  const handleAddEvent = useCallback(
    (ev: Omit<CalendarEvent, "id">) => {
      const newEvent: CalendarEvent = {
        ...ev,
        id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      setCalendarEvents((prev) => [...prev, newEvent]);
      if (cloudUser) {
        void saveCalendarEventToCloud(cloudUser.uid, newEvent).catch(
          handleCloudWriteError,
        );
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleDeleteEvent = useCallback(
    (id: string) => {
      setCalendarEvents((prev) => prev.filter((ev) => ev.id !== id));
      if (cloudUser) {
        void deleteCalendarEventFromCloud(cloudUser.uid, id).catch(
          handleCloudWriteError,
        );
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleDeleteEventByMatch = useCallback(
    (title: string, date?: string) => {
      const queryText = title.trim().toLowerCase();
      if (!queryText) return;
      const toDelete = calendarEventsRef.current.filter((ev) => {
        const titleMatch = ev.title.toLowerCase().includes(queryText);
        const dateMatch = !date || ev.date === date;
        return titleMatch && dateMatch;
      });
      if (toDelete.length === 0) return;
      const deleteIds = new Set(toDelete.map((ev) => ev.id));
      setCalendarEvents((prev) => prev.filter((ev) => !deleteIds.has(ev.id)));
      if (cloudUser) {
        for (const ev of toDelete) {
          void deleteCalendarEventFromCloud(cloudUser.uid, ev.id).catch(
            handleCloudWriteError,
          );
        }
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleAddDocument = useCallback(
    (docItem: Omit<KnowledgeDoc, "id" | "updatedAt">) => {
      const newDoc: KnowledgeDoc = {
        ...docItem,
        id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        updatedAt: new Date().toLocaleDateString("pt-BR"),
      };
      setDocuments((prev) => [newDoc, ...prev]);
      if (cloudUser) {
        void saveKnowledgeDocToCloud(cloudUser.uid, newDoc).catch(
          handleCloudWriteError,
        );
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleDeleteDocument = useCallback(
    (id: string) => {
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      if (cloudUser) {
        void deleteKnowledgeDocFromCloud(cloudUser.uid, id).catch(
          handleCloudWriteError,
        );
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleAddExamRecord = useCallback(
    (record: Omit<ExamGradeRecord, "id" | "updatedAt">) => {
      const id = `exam-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newRecord: ExamGradeRecord = {
        ...record,
        id,
        updatedAt: new Date().toLocaleDateString("pt-BR"),
      };
      setExamGrades((prev) => [newRecord, ...prev]);
      if (cloudUser) {
        void saveExamGradeToCloud(cloudUser.uid, newRecord).catch(
          handleCloudWriteError,
        );
      }
      return id;
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleUpdateExamRecord = useCallback(
    (record: ExamGradeRecord) => {
      const updated: ExamGradeRecord = {
        ...record,
        updatedAt: new Date().toLocaleDateString("pt-BR"),
      };
      setExamGrades((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      if (cloudUser) {
        void saveExamGradeToCloud(cloudUser.uid, updated).catch(
          handleCloudWriteError,
        );
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const handleDeleteExamRecord = useCallback(
    (id: string) => {
      setExamGrades((prev) => prev.filter((item) => item.id !== id));
      if (cloudUser) {
        void deleteExamGradeFromCloud(cloudUser.uid, id).catch(
          handleCloudWriteError,
        );
      }
    },
    [cloudUser, handleCloudWriteError],
  );

  const sendMessageToJarvis = useCallback(
    async (text: string, trigger: ChatMessage["trigger"] = "texto") => {
      const clean = text.trim();
      if (!clean) return;

      // Fast deterministic check for pure wake/sleep voice phrases
      if (systemState === "STANDBY" && isWakePhrase(clean)) {
        const remainder = extractCommandAfterWake(clean);
        if (!remainder) {
          appendMessage({ role: "user", content: clean, trigger });
          handleWake(trigger === "palma-acorde" ? "palma-acorde" : "voz");
          return;
        }
      }

      if (systemState === "ATIVO" && isSleepPhrase(clean) && clean.split(" ").length <= 5) {
        appendMessage({ role: "user", content: clean, trigger });
        handleSleep();
        return;
      }

      appendMessage({ role: "user", content: clean, trigger });
      setIsProcessing(true);

      try {
        const historyPayload = messages
          .filter((m) => m.role === "user" || m.role === "assistant")
          .slice(-12)
          .map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          }));

        const localDateTime = formatLocalDateTimeWithIso();

        const response = await fetch("/api/jarvis/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: clean,
            history: historyPayload,
            currentState: systemState,
            tone: voiceSettings.tone,
            localDateTime,
            calendarEvents,
            documents,
            examGrades,
            modules: modules.map((m) => ({
              id: m.id,
              name: m.name,
              status: m.status,
              requiresExternalAutomation: m.requiresExternalAutomation,
              customConfig: m.customConfig,
            })),
            trigger,
          }),
        });

        const data = (await response.json()) as Partial<JarvisChatResponse> & {
          error?: string;
        };

        if (!response.ok || !data.reply) {
          const errText =
            data.error ||
            "Não foi possível obter resposta do núcleo cognitivo neste momento.";
          appendMessage({
            role: "assistant",
            content: errText,
          });
          return;
        }

        let nextState = systemState;
        if (data.stateTransition === "ACTIVATE" && systemState !== "ATIVO") {
          nextState = "ATIVO";
          setSystemState("ATIVO");
          appendMessage({
            role: "system",
            content: "Transição de estado: STANDBY → ATIVO",
          });
        } else if (data.stateTransition === "STANDBY" && systemState !== "STANDBY") {
          nextState = "STANDBY";
          setSystemState("STANDBY");
          appendMessage({
            role: "system",
            content: "Transição de estado: ATIVO → STANDBY",
          });
        }

        if (data.moduleUpdate && data.moduleUpdate.moduleId) {
          const { moduleId, newStatus } = data.moduleUpdate;
          const updatedModules = modulesRef.current.map((mod) =>
            mod.id === moduleId
              ? { ...mod, status: newStatus as ModuleStatus }
              : mod,
          );
          setModules(updatedModules);
          if (cloudUser) {
            void savePreferencesToCloud(
              cloudUser.uid,
              voiceSettingsRef.current,
              updatedModules,
            ).catch(handleCloudWriteError);
          }
        }

        if (data.whatsappUpdate) {
          const wa = data.whatsappUpdate;
          const updatedModules = modulesRef.current.map((mod) => {
            if (mod.id !== "whatsapp") return mod;
            return {
              ...mod,
              status: (wa.newStatus as ModuleStatus | undefined) ?? mod.status,
              customConfig: {
                ...mod.customConfig,
                ...(wa.phone !== undefined ? { whatsappPhone: wa.phone } : {}),
                ...(wa.mode !== undefined ? { whatsappMode: wa.mode } : {}),
                ...(wa.scheduleTime !== undefined ? { scheduleTime: wa.scheduleTime } : {}),
                ...(wa.summaryFrequency !== undefined
                  ? { summaryFrequency: wa.summaryFrequency }
                  : {}),
              },
            };
          });
          setModules(updatedModules);
          if (cloudUser) {
            void savePreferencesToCloud(
              cloudUser.uid,
              voiceSettingsRef.current,
              updatedModules,
            ).catch(handleCloudWriteError);
          }
          appendMessage({
            role: "system",
            content: "Configuração do WhatsApp atualizada pelo J.A.R.V.I.S.",
          });
        }

        if (data.calendarAction && data.calendarAction.title) {
          const act = data.calendarAction;
          if (act.action === "ADD") {
            const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(act.date ?? "")
              ? act.date
              : getLocalIsoDate();
            const safeTime = /^\d{1,2}:\d{2}$/.test(act.time ?? "")
              ? String(act.time).padStart(5, "0")
              : "09:00";
            const recurrence =
              act.recurrence === "weekly" || act.recurrence === "daily"
                ? act.recurrence
                : undefined;
            const parsedStart = new Date(`${safeDate}T12:00:00`);
            const fallbackWd = Number.isNaN(parsedStart.getTime())
              ? 0
              : parsedStart.getDay();
            const recurrenceWeekday =
              recurrence === "weekly"
                ? typeof act.recurrenceWeekday === "number" &&
                  Number.isInteger(act.recurrenceWeekday) &&
                  act.recurrenceWeekday >= 0 &&
                  act.recurrenceWeekday <= 6
                  ? act.recurrenceWeekday
                  : fallbackWd
                : undefined;
            handleAddEvent({
              title: act.title.trim(),
              date: safeDate,
              time: safeTime,
              location: act.location?.trim() || undefined,
              category: act.category?.trim() || "Pessoal",
              notes: act.notes?.trim() || undefined,
              recurrence,
              recurrenceWeekday,
            });
            const recSuffix =
              recurrence === "weekly"
                ? " · recorrente semanal (para sempre)"
                : recurrence === "daily"
                  ? " · recorrente diário (para sempre)"
                  : "";
            appendMessage({
              role: "system",
              content: `Calendário atualizado: ${act.title.trim()} (${safeDate} às ${safeTime}${recSuffix})`,
            });
          } else if (act.action === "DELETE") {
            handleDeleteEventByMatch(act.title, act.date || undefined);
            appendMessage({
              role: "system",
              content: `Compromisso removido do calendário: ${act.title.trim()}`,
            });
          }
        }

        if (data.noteAction && data.noteAction.title && data.noteAction.content) {
          handleAddDocument({
            title: data.noteAction.title.trim(),
            type: data.noteAction.type ?? "texto",
            content: data.noteAction.content.trim(),
          });
          appendMessage({
            role: "system",
            content: `Base pessoal atualizada: ${data.noteAction.title.trim()}`,
          });
        }

        if (data.suggestedTab && data.suggestedTab !== "NONE") {
          setActiveTab(data.suggestedTab);
        }

        appendMessage({
          role: "assistant",
          content: data.reply,
          stateAfter: nextState,
        });

        speakRef.current(data.reply);
      } catch {
        appendMessage({
          role: "assistant",
          content:
            "Falha de rede ao se comunicar com o servidor J.A.R.V.I.S. Verifique sua conexão e tente novamente.",
        });
      } finally {
        setIsProcessing(false);
      }
    },
    [
      appendMessage,
      calendarEvents,
      cloudUser,
      documents,
      examGrades,
      handleAddDocument,
      handleAddEvent,
      handleCloudWriteError,
      handleDeleteEventByMatch,
      handleSleep,
      handleWake,
      messages,
      modules,
      systemState,
      voiceSettings.tone,
    ],
  );

  const voiceEngine = useVoiceEngine({
    systemState,
    settings: voiceSettings,
    bypassClapRequirement: activeTab === "visor",
    onWakeDetected: (src, remainder) => {
      if (remainder) {
        setSystemState("ATIVO");
        appendMessage({
          role: "system",
          content: "Transição de estado: STANDBY → ATIVO (Acorde Jarvis)",
        });
        void sendMessageToJarvis(remainder, "voz");
      } else {
        handleWake(src);
      }
    },
    onSleepDetected: () => handleSleep(),
    onVoiceCommand: (transcript) => {
      void sendMessageToJarvis(transcript, "voz");
    },
  });

  const liveJarvis = useLiveJarvis({
    tone: voiceSettings.tone,
    voiceName: voiceSettings.neuralVoice,
    calendarEvents,
    documents,
    examGrades,
    modules,
    onStateSync: (next) => {
      setSystemState(next);
    },
    onAddCalendarEvent: (ev) => {
      handleAddEvent(ev);
      const recSuffix =
        ev.recurrence === "weekly"
          ? " · recorrente semanal (para sempre)"
          : ev.recurrence === "daily"
            ? " · recorrente diário (para sempre)"
            : "";
      appendMessage({
        role: "system",
        content: `Calendário atualizado por voz: ${ev.title} (${ev.date} às ${ev.time}${recSuffix})`,
      });
    },
    onDeleteCalendarEvent: (title, date) => {
      handleDeleteEventByMatch(title, date);
      appendMessage({
        role: "system",
        content: `Compromisso removido por voz: ${title}`,
      });
    },
    onAddDocument: (doc) => {
      handleAddDocument(doc);
      appendMessage({
        role: "system",
        content: `Base pessoal atualizada por voz: ${doc.title}`,
      });
    },
    onTurnTranscript: (userText, jarvisText) => {
      if (userText) {
        appendMessage({ role: "user", content: userText, trigger: "voz" });
      }
      if (jarvisText) {
        appendMessage({ role: "assistant", content: jarvisText });
      }
    },
  });

  const stopVoiceMic = voiceEngine.stopListening;
  const voiceMicActive = voiceEngine.micActive;
  const liveStatus = liveJarvis.liveStatus;
  const disconnectLive = liveJarvis.disconnectLive;

  useEffect(() => {
    if (activeTab === "visor") {
      if (voiceMicActive) {
        stopVoiceMic();
      }
    } else if (liveStatus !== "disconnected") {
      disconnectLive();
    }
  }, [activeTab, voiceMicActive, stopVoiceMic, liveStatus, disconnectLive]);

  useEffect(() => {
    speakRef.current = voiceEngine.speak;
  }, [voiceEngine.speak]);

  // Local smart reminder monitor when "lembretes" module is active
  const remindersEnabled = useMemo(
    () => modules.find((m) => m.id === "lembretes")?.status === "Ativada",
    [modules],
  );

  useEffect(() => {
    if (!remindersEnabled || calendarEvents.length === 0) return;

    const checkReminders = () => {
      const now = new Date();
      const todayStr = getLocalIsoDate(now);
      const todayWeekday = now.getDay();

      for (const ev of calendarEvents) {
        const notifyKey = `${ev.id}:${todayStr}`;
        if (notifiedEventsRef.current.has(notifyKey)) continue;

        let matchesToday = ev.date === todayStr;
        if (!matchesToday && ev.recurrence === "daily" && todayStr >= ev.date) {
          matchesToday = true;
        } else if (
          !matchesToday &&
          ev.recurrence === "weekly" &&
          todayStr >= ev.date
        ) {
          const parsedStart = new Date(`${ev.date}T12:00:00`);
          const targetWd =
            ev.recurrenceWeekday ??
            (Number.isNaN(parsedStart.getTime()) ? -1 : parsedStart.getDay());
          matchesToday = targetWd === todayWeekday;
        }
        if (!matchesToday) continue;

        const [hh, mm] = ev.time.split(":").map(Number);
        if (Number.isNaN(hh) || Number.isNaN(mm)) continue;
        const eventDate = new Date(now);
        eventDate.setHours(hh, mm, 0, 0);
        const diffMin = (eventDate.getTime() - now.getTime()) / 60000;

        if (diffMin >= 0 && diffMin <= 15) {
          notifiedEventsRef.current.add(notifyKey);
          const alertMsg = `Lembrete de compromisso em ${Math.round(diffMin)} min: ${ev.title} às ${ev.time}${ev.location ? ` (${ev.location})` : ""}.`;
          appendMessage({
            role: "system",
            content: alertMsg,
          });
          if (
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
          ) {
            new Notification("J.A.R.V.I.S. — Lembrete", { body: alertMsg });
          }
        }
      }
    };

    checkReminders();
    const interval = window.setInterval(checkReminders, 60_000);
    return () => window.clearInterval(interval);
  }, [appendMessage, calendarEvents, remindersEnabled]);

  const handleToggleMic = () => {
    if (voiceEngine.micActive) {
      voiceEngine.stopListening();
    } else {
      void voiceEngine.startListening();
    }
  };

  const handleToggleSystemState = () => {
    if (systemState === "STANDBY") {
      handleWake("manual");
    } else {
      handleSleep();
    }
  };

  const handleSimulateClapWake = () => {
    if (systemState === "ATIVO") {
      const msg = "Sistemas já estão ativos e prontos para sua solicitação.";
      appendMessage({ role: "assistant", content: msg, trigger: "palma-acorde" });
      voiceEngine.speak(msg);
      return;
    }
    handleWake("palma-acorde");
  };

  const handleUpdateModuleStatus = (id: string, status: ModuleStatus) => {
    const nextModules = modulesRef.current.map((m) =>
      m.id === id ? { ...m, status } : m,
    );
    setModules(nextModules);
    if (cloudUser) {
      void savePreferencesToCloud(
        cloudUser.uid,
        voiceSettingsRef.current,
        nextModules,
      ).catch(handleCloudWriteError);
    }
  };

  const handleUpdateModuleConfig = (
    id: string,
    patch: Partial<ModuleConfig["customConfig"]>,
  ) => {
    const nextModules = modulesRef.current.map((m) =>
      m.id === id
        ? { ...m, customConfig: { ...m.customConfig, ...patch } }
        : m,
    );
    setModules(nextModules);
    if (cloudUser) {
      void savePreferencesToCloud(
        cloudUser.uid,
        voiceSettingsRef.current,
        nextModules,
      ).catch(handleCloudWriteError);
    }
  };

  const handleUpdateVoiceSettings = (patch: Partial<VoiceSettings>) => {
    const nextVoice: VoiceSettings = { ...voiceSettingsRef.current, ...patch };
    setVoiceSettings(nextVoice);
    if (cloudUser) {
      void savePreferencesToCloud(
        cloudUser.uid,
        nextVoice,
        modulesRef.current,
      ).catch(handleCloudWriteError);
    }
  };

  const handleAskFromSubpanel = (question: string) => {
    setActiveTab("hud");
    if (systemState === "STANDBY") {
      setSystemState("ATIVO");
      appendMessage({
        role: "system",
        content: "Transição de estado: STANDBY → ATIVO",
      });
    }
    void sendMessageToJarvis(question, "comando-rapido");
  };

  return (
    <div className="min-h-screen bg-[#070B10] text-slate-100 flex flex-col">
      {/* Subtle top HUD atmospheric hairline glow */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-48 opacity-40"
        style={{
          background:
            "radial-gradient(ellipse 70% 100% at 50% 0%, rgba(34, 211, 238, 0.14), transparent)",
        }}
      />

      {/* Top Bar Contract: [Brand wordmark] — [Concise Nav Links] — [1 Primary Action] */}
      <header className="sticky top-0 z-30 bg-[#070B10]/90 backdrop-blur-md border-b border-cyan-500/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#hud"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab("hud");
            }}
            className="font-display text-lg font-bold tracking-[0.16em] text-cyan-200 whitespace-nowrap shrink-0"
          >
            J.A.R.V.I.S.
          </a>

          <nav className="flex items-center gap-6 text-sm font-medium overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab("hud")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "hud"
                  ? "text-cyan-300 border-cyan-400"
                  : "text-slate-400 hover:text-slate-100 border-transparent"
              }`}
            >
              Núcleo HUD
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("visor")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "visor"
                  ? "text-cyan-300 border-cyan-400"
                  : "text-slate-400 hover:text-slate-100 border-transparent"
              }`}
            >
              Modo Visor
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("exams")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "exams"
                  ? "text-cyan-300 border-cyan-400"
                  : "text-slate-400 hover:text-slate-100 border-transparent"
              }`}
            >
              Provas & Notas
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("database")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "database"
                  ? "text-cyan-300 border-cyan-400"
                  : "text-slate-400 hover:text-slate-100 border-transparent"
              }`}
            >
              Base & Calendário
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === "settings"
                  ? "text-cyan-300 border-cyan-400"
                  : "text-slate-400 hover:text-slate-100 border-transparent"
              }`}
            >
              Configurações
            </button>
          </nav>

          <button
            type="button"
            onClick={handleToggleSystemState}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
              systemState === "ATIVO"
                ? "bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700"
                : "bg-cyan-500 text-slate-950 hover:bg-cyan-400"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>
              {systemState === "ATIVO" ? "Entrar em Espera" : "Ativar Sistema"}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
        {cloudAuthReady && !cloudUser && activeTab !== "database" && (
          <div className="mb-5 bg-[#0D141D] border border-cyan-500/20 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-slate-300">
              <CloudOff className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>
                Nuvem desconectada: conecte sua conta Google para manter sua agenda e base pessoal salvas de um dia para o outro.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCloudSignIn()}
              disabled={cloudAuthLoading}
              className="px-3 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-400/35 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {cloudAuthLoading ? "Conectando..." : "Conectar Google Nuvem"}
            </button>
          </div>
        )}

        {cloudSyncError && activeTab !== "database" && (
          <div className="mb-5 bg-rose-500/10 border border-rose-500/25 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-300">
            <span>{cloudSyncError}</span>
            <button
              type="button"
              onClick={() => setCloudSyncError(null)}
              className="text-rose-200 hover:underline whitespace-nowrap"
            >
              Fechar
            </button>
          </div>
        )}

        {activeTab === "hud" && (
          <HudPanel
            systemState={systemState}
            messages={messages}
            isProcessing={isProcessing}
            audioLevel={voiceEngine.audioLevel}
            micActive={voiceEngine.micActive}
            micError={voiceEngine.micError}
            clapArmed={voiceEngine.clapArmed}
            interimTranscript={voiceEngine.interimTranscript}
            isTranscribing={voiceEngine.isTranscribing}
            speechSupported={voiceEngine.speechSupported}
            isSpeaking={voiceEngine.isSpeaking}
            calendarCount={calendarEvents.length}
            documentsCount={documents.length}
            onToggleMic={handleToggleMic}
            onSimulateClapWake={handleSimulateClapWake}
            onToggleSystemState={handleToggleSystemState}
            onSendMessage={sendMessageToJarvis}
            onStopSpeaking={voiceEngine.stopSpeaking}
            onNavigateTab={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === "visor" && (
          <IronManVisorPanel
            systemState={systemState}
            liveStatus={liveJarvis.liveStatus}
            liveError={liveJarvis.liveError}
            audioLevel={liveJarvis.audioLevel}
            frequencyBars={liveJarvis.frequencyBars}
            isModelSpeaking={liveJarvis.isModelSpeaking}
            liveUserText={liveJarvis.liveUserText}
            liveJarvisText={liveJarvis.liveJarvisText}
            onConnectLive={liveJarvis.connectLive}
            onDisconnectLive={liveJarvis.disconnectLive}
            onStopPlayback={liveJarvis.stopPlayback}
            onSendLiveText={liveJarvis.sendLiveText}
            onFallbackTextMessage={(text) => sendMessageToJarvis(text, "texto")}
          />
        )}


        {activeTab === "exams" && (
          <ExamsGradesPanel
            examGrades={examGrades}
            onAddExamRecord={handleAddExamRecord}
            onUpdateExamRecord={handleUpdateExamRecord}
            onDeleteExamRecord={handleDeleteExamRecord}
            onAskJarvis={handleAskFromSubpanel}
          />
        )}

        {activeTab === "database" && (
          <KnowledgeBasePanel
            calendarEvents={calendarEvents}
            documents={documents}
            cloudUserEmail={cloudUser?.email ?? null}
            cloudAuthLoading={cloudAuthLoading}
            cloudSyncError={cloudSyncError}
            onCloudSignIn={() => void handleCloudSignIn()}
            onCloudSignOut={() => void handleCloudSignOut()}
            onAddEvent={handleAddEvent}
            onDeleteEvent={handleDeleteEvent}
            onAddDocument={handleAddDocument}
            onDeleteDocument={handleDeleteDocument}
            onAskJarvis={handleAskFromSubpanel}
          />
        )}

        {activeTab === "settings" && (
          <SettingsFunctionsPanel
            voiceSettings={voiceSettings}
            availableVoices={voiceEngine.availableVoices}
            modules={modules}
            calendarEvents={calendarEvents}
            examGrades={examGrades}
            onUpdateVoiceSettings={handleUpdateVoiceSettings}
            onTestVoice={() =>
              voiceEngine.speak(
                "Sistemas online. Este é o teste da interface de voz do J.A.R.V.I.S.",
              )
            }
            onUpdateModuleStatus={handleUpdateModuleStatus}
            onUpdateModuleConfig={handleUpdateModuleConfig}
            onAskJarvis={handleAskFromSubpanel}
          />
        )}
      </main>
    </div>
  );
}
