import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";
import {
  CalendarEvent,
  ExamGradeItem,
  ExamGradeRecord,
  KnowledgeDoc,
  ModuleConfig,
  ModuleStatus,
  VoiceSettings,
} from "./types/jarvis";

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const typedFirebaseConfig = firebaseConfig as typeof firebaseConfig & {
  firestoreDatabaseId?: string;
};
export const db = typedFirebaseConfig.firestoreDatabaseId
  ? getFirestore(app, typedFirebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
void testConnection();

export function subscribeToAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, (user) => {
    callback(user);
  });
}

export async function signInWithGoogleCloud(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFromCloud(): Promise<void> {
  await signOut(auth);
}

function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 120);
  return cleaned || `id-${Date.now()}`;
}

function buildCalendarPayload(uid: string, ev: CalendarEvent) {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(ev.date)
    ? ev.date
    : new Date().toISOString().slice(0, 10);
  const safeTime = /^\d{2}:\d{2}$/.test(ev.time) ? ev.time : "09:00";

  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: ev.title.trim().slice(0, 200) || "Compromisso",
    date: safeDate,
    time: safeTime,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (ev.location?.trim()) {
    payload.location = ev.location.trim().slice(0, 300);
  }
  if (ev.notes?.trim()) {
    payload.notes = ev.notes.trim().slice(0, 2000);
  }
  if (ev.category?.trim()) {
    payload.category = ev.category.trim().slice(0, 100);
  }
  if (ev.recurrence === "weekly" || ev.recurrence === "daily" || ev.recurrence === "none") {
    payload.recurrence = ev.recurrence;
  }
  if (
    typeof ev.recurrenceWeekday === "number" &&
    Number.isInteger(ev.recurrenceWeekday) &&
    ev.recurrenceWeekday >= 0 &&
    ev.recurrenceWeekday <= 6
  ) {
    payload.recurrenceWeekday = ev.recurrenceWeekday;
  }
  return payload;
}

function buildDocPayload(uid: string, docItem: KnowledgeDoc) {
  const validTypes = new Set(["arquivo", "texto", "tabela", "calendario"]);
  const safeType = validTypes.has(docItem.type) ? docItem.type : "texto";
  const payload: Record<string, unknown> = {
    ownerId: uid,
    title: docItem.title.trim().slice(0, 200) || "Registro",
    type: safeType,
    content: docItem.content.trim().slice(0, 20000) || " ",
    updatedAtLabel: (docItem.updatedAt || new Date().toLocaleDateString("pt-BR")).slice(0, 40),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (docItem.fileName?.trim()) {
    payload.fileName = docItem.fileName.trim().slice(0, 200);
  }
  return payload;
}

function buildExamGradePayload(uid: string, exam: ExamGradeRecord) {
  const validModes = new Set(["sum", "average", "weighted"]);
  const safeMode = validModes.has(exam.calculationMode) ? exam.calculationMode : "sum";

  const safeItems: Array<Record<string, unknown>> = (exam.items ?? [])
    .slice(0, 100)
    .map((it) => {
      const cleanItem: Record<string, unknown> = {
        id: String(it.id || `item-${Date.now()}`).slice(0, 80),
        name: String(it.name || "Atividade").trim().slice(0, 200) || "Atividade",
        score: Number.isFinite(it.score) ? it.score : 0,
      };
      if (typeof it.maxScore === "number" && Number.isFinite(it.maxScore) && it.maxScore > 0) {
        cleanItem.maxScore = it.maxScore;
      }
      if (typeof it.weight === "number" && Number.isFinite(it.weight) && it.weight > 0) {
        cleanItem.weight = it.weight;
      }
      if (it.date?.trim()) {
        cleanItem.date = it.date.trim().slice(0, 20);
      }
      if (it.notes?.trim()) {
        cleanItem.notes = it.notes.trim().slice(0, 300);
      }
      return cleanItem;
    });

  const payload: Record<string, unknown> = {
    ownerId: uid,
    subject: exam.subject.trim().slice(0, 200) || "Disciplina",
    calculationMode: safeMode,
    items: safeItems,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (exam.period?.trim()) {
    payload.period = exam.period.trim().slice(0, 100);
  }
  if (
    typeof exam.passingGrade === "number" &&
    Number.isFinite(exam.passingGrade) &&
    exam.passingGrade >= 0 &&
    exam.passingGrade <= 10000
  ) {
    payload.passingGrade = exam.passingGrade;
  }
  if (exam.sourceFileName?.trim()) {
    payload.sourceFileName = exam.sourceFileName.trim().slice(0, 200);
  }

  return payload;
}

export async function saveExamGradeToCloud(
  uid: string,
  exam: ExamGradeRecord,
): Promise<void> {
  const safeId = sanitizeFirestoreId(exam.id);
  const path = `users/${uid}/exams/${safeId}`;
  try {
    await setDoc(doc(db, "users", uid, "exams", safeId), buildExamGradePayload(uid, exam));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteExamGradeFromCloud(
  uid: string,
  examId: string,
): Promise<void> {
  const safeId = sanitizeFirestoreId(examId);
  const path = `users/${uid}/exams/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "exams", safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCalendarEventToCloud(
  uid: string,
  ev: CalendarEvent,
): Promise<void> {
  const safeId = sanitizeFirestoreId(ev.id);
  const path = `users/${uid}/events/${safeId}`;
  try {
    await setDoc(doc(db, "users", uid, "events", safeId), buildCalendarPayload(uid, ev));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCalendarEventFromCloud(
  uid: string,
  eventId: string,
): Promise<void> {
  const safeId = sanitizeFirestoreId(eventId);
  const path = `users/${uid}/events/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "events", safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveKnowledgeDocToCloud(
  uid: string,
  docItem: KnowledgeDoc,
): Promise<void> {
  const safeId = sanitizeFirestoreId(docItem.id);
  const path = `users/${uid}/documents/${safeId}`;
  try {
    await setDoc(
      doc(db, "users", uid, "documents", safeId),
      buildDocPayload(uid, docItem),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteKnowledgeDocFromCloud(
  uid: string,
  docId: string,
): Promise<void> {
  const safeId = sanitizeFirestoreId(docId);
  const path = `users/${uid}/documents/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "documents", safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      clean[k] = v;
    }
  }
  return clean as Partial<T>;
}

export async function savePreferencesToCloud(
  uid: string,
  voiceSettings: VoiceSettings,
  modules: ModuleConfig[],
): Promise<void> {
  const path = `users/${uid}/preferences/config`;
  const moduleStates: Record<
    string,
    { status: ModuleStatus; customConfig: Record<string, unknown> }
  > = {};
  for (const m of modules.slice(0, 20)) {
    moduleStates[m.id] = {
      status: m.status,
      customConfig: stripUndefined((m.customConfig ?? {}) as Record<string, unknown>),
    };
  }
  try {
    await setDoc(doc(db, "users", uid, "preferences", "config"), {
      ownerId: uid,
      voiceSettings: stripUndefined(voiceSettings as unknown as Record<string, unknown>),
      moduleStates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeUserCalendarEvents(
  uid: string,
  onData: (events: CalendarEvent[]) => void,
  onError?: (err: unknown) => void,
) {
  const path = `users/${uid}/events`;
  const q = query(collection(db, "users", uid, "events"), where("ownerId", "==", uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: CalendarEvent[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title ?? ""),
          date: String(data.date ?? ""),
          time: String(data.time ?? "09:00"),
          location: data.location ? String(data.location) : undefined,
          notes: data.notes ? String(data.notes) : undefined,
          category: data.category ? String(data.category) : undefined,
          recurrence:
            data.recurrence === "weekly" ||
            data.recurrence === "daily" ||
            data.recurrence === "none"
              ? data.recurrence
              : undefined,
          recurrenceWeekday:
            typeof data.recurrenceWeekday === "number" &&
            Number.isInteger(data.recurrenceWeekday) &&
            data.recurrenceWeekday >= 0 &&
            data.recurrenceWeekday <= 6
              ? data.recurrenceWeekday
              : undefined,
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (structuredErr) {
        if (onError) {
          onError(structuredErr);
          return;
        }
        throw structuredErr;
      }
    },
  );
}

export function subscribeUserDocuments(
  uid: string,
  onData: (docs: KnowledgeDoc[]) => void,
  onError?: (err: unknown) => void,
) {
  const path = `users/${uid}/documents`;
  const q = query(
    collection(db, "users", uid, "documents"),
    where("ownerId", "==", uid),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: KnowledgeDoc[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title ?? ""),
          type: (data.type as KnowledgeDoc["type"]) ?? "texto",
          fileName: data.fileName ? String(data.fileName) : undefined,
          content: String(data.content ?? ""),
          updatedAt: String(data.updatedAtLabel ?? ""),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (structuredErr) {
        if (onError) {
          onError(structuredErr);
          return;
        }
        throw structuredErr;
      }
    },
  );
}

export function subscribeUserExamGrades(
  uid: string,
  onData: (exams: ExamGradeRecord[]) => void,
  onError?: (err: unknown) => void,
) {
  const path = `users/${uid}/exams`;
  const q = query(collection(db, "users", uid, "exams"), where("ownerId", "==", uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ExamGradeRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const parsedItems: ExamGradeItem[] = rawItems
          .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
          .map((it, idx) => ({
            id: String(it.id ?? `item-${idx}`),
            name: String(it.name ?? "Atividade"),
            score: typeof it.score === "number" ? it.score : Number(it.score ?? 0) || 0,
            maxScore:
              typeof it.maxScore === "number" && it.maxScore > 0 ? it.maxScore : undefined,
            weight: typeof it.weight === "number" && it.weight > 0 ? it.weight : undefined,
            date: it.date ? String(it.date) : undefined,
            notes: it.notes ? String(it.notes) : undefined,
          }));
        return {
          id: d.id,
          subject: String(data.subject ?? "Disciplina"),
          period: data.period ? String(data.period) : undefined,
          calculationMode:
            data.calculationMode === "average" || data.calculationMode === "weighted"
              ? data.calculationMode
              : "sum",
          passingGrade:
            typeof data.passingGrade === "number" ? data.passingGrade : undefined,
          sourceFileName: data.sourceFileName ? String(data.sourceFileName) : undefined,
          items: parsedItems,
          updatedAt: new Date().toLocaleDateString("pt-BR"),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (structuredErr) {
        if (onError) {
          onError(structuredErr);
          return;
        }
        throw structuredErr;
      }
    },
  );
}

export function subscribeUserPreferences(
  uid: string,
  onData: (prefs: {
    exists: boolean;
    voiceSettings?: Partial<VoiceSettings>;
    moduleStates?: Record<
      string,
      { status: ModuleStatus; customConfig?: ModuleConfig["customConfig"] }
    >;
  }) => void,
  onError?: (err: unknown) => void,
) {
  const path = `users/${uid}/preferences/config`;
  return onSnapshot(
    doc(db, "users", uid, "preferences", "config"),
    (snap) => {
      if (!snap.exists()) {
        onData({ exists: false });
        return;
      }
      const data = snap.data();
      onData({
        exists: true,
        voiceSettings: data.voiceSettings as Partial<VoiceSettings> | undefined,
        moduleStates: data.moduleStates as
          | Record<
              string,
              { status: ModuleStatus; customConfig?: ModuleConfig["customConfig"] }
            >
          | undefined,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (structuredErr) {
        if (onError) {
          onError(structuredErr);
          return;
        }
        throw structuredErr;
      }
    },
  );
}
