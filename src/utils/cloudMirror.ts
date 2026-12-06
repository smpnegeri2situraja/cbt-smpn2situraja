import { supabaseConfigMeta } from '../supabase.ts';
import type {
  BroadcastMessage,
  ClassRoomGroup,
  DatabaseConnectionConfig,
  ExamRoom,
  ExamSchedule,
  ItemAnalysisData,
  Proctor,
  Question,
  SchoolProfile,
  Student,
  StudentExamSession,
  Subject,
  SystemConfig,
  Teacher,
} from '../types/cbt.ts';

export interface CloudMirrorDatabaseData {
  config?: SystemConfig;
  schoolProfile?: SchoolProfile;
  dbConfig?: DatabaseConnectionConfig;
  rooms: ExamRoom[];
  classes: ClassRoomGroup[];
  subjects: Subject[];
  teachers: Teacher[];
  proctors: Proctor[];
  students: Student[];
  questions: Question[];
  schedules: ExamSchedule[];
  sessions: StudentExamSession[];
  broadcasts: BroadcastMessage[];
  updatedAt?: string;
}

const IDB_NAME = 'cbt_cloud_mirror_v1';
const IDB_STORE = 'snapshots';
const MIRROR_RECORD_KEY = `supabase:${supabaseConfigMeta.projectRef || 'default'}`;

let serverReportedServerless = false;
let mirrorHydrated = false;
let hydratePromise: Promise<boolean> | null = null;
let saveQueueTimer: ReturnType<typeof setTimeout> | null = null;

const emptyMirror = (): CloudMirrorDatabaseData => ({
  rooms: [],
  classes: [],
  subjects: [],
  teachers: [],
  proctors: [],
  students: [],
  questions: [],
  schedules: [],
  sessions: [],
  broadcasts: [],
});

let mirrorData: CloudMirrorDatabaseData = emptyMirror();

export function setServerlessRuntimeFlag(val: boolean): void {
  if (val) {
    serverReportedServerless = true;
  }
}

export function isServerlessRuntime(): boolean {
  if (serverReportedServerless) return true;
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  return host.endsWith('.vercel.app') || host.includes('vercel.app');
}

export function isCloudMirrorHydrated(): boolean {
  return mirrorHydrated;
}

export function shouldUseCloudMirrorForReads(): boolean {
  return isServerlessRuntime() && mirrorHydrated;
}

function openMirrorDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise(resolve => {
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readMirrorFromIdb(): Promise<CloudMirrorDatabaseData | null> {
  const db = await openMirrorDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(MIRROR_RECORD_KEY);
      req.onsuccess = () => resolve((req.result as CloudMirrorDatabaseData) || null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
      };
    } catch {
      resolve(null);
    }
  });
}

async function writeMirrorToIdb(data: CloudMirrorDatabaseData): Promise<void> {
  const db = await openMirrorDb();
  if (!db) return;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(data, MIRROR_RECORD_KEY);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function scheduleIdbFlush(): void {
  if (typeof window === 'undefined') return;
  if (saveQueueTimer) {
    clearTimeout(saveQueueTimer);
  }
  const snapshotCopy: CloudMirrorDatabaseData = {
    ...mirrorData,
    updatedAt: new Date().toISOString(),
  };
  saveQueueTimer = setTimeout(() => {
    saveQueueTimer = null;
    void writeMirrorToIdb(snapshotCopy);
  }, 80);
}

export async function flushCloudMirrorPersistence(): Promise<void> {
  if (saveQueueTimer) {
    clearTimeout(saveQueueTimer);
    saveQueueTimer = null;
  }
  await writeMirrorToIdb({
    ...mirrorData,
    updatedAt: new Date().toISOString(),
  });
}

export async function ensureCloudMirrorHydrated(): Promise<boolean> {
  if (mirrorHydrated) return true;
  if (!hydratePromise) {
    hydratePromise = (async () => {
      const saved = await readMirrorFromIdb();
      if (saved && typeof saved === 'object') {
        const hasAnyData =
          Boolean(saved.config) ||
          Boolean(saved.schoolProfile) ||
          (Array.isArray(saved.students) && saved.students.length > 0) ||
          (Array.isArray(saved.questions) && saved.questions.length > 0) ||
          (Array.isArray(saved.schedules) && saved.schedules.length > 0) ||
          (Array.isArray(saved.teachers) && saved.teachers.length > 0) ||
          (Array.isArray(saved.subjects) && saved.subjects.length > 0);
        if (hasAnyData) {
          mirrorData = {
            ...emptyMirror(),
            ...saved,
            rooms: Array.isArray(saved.rooms) ? saved.rooms : [],
            classes: Array.isArray(saved.classes) ? saved.classes : [],
            subjects: Array.isArray(saved.subjects) ? saved.subjects : [],
            teachers: Array.isArray(saved.teachers) ? saved.teachers : [],
            proctors: Array.isArray(saved.proctors) ? saved.proctors : [],
            students: Array.isArray(saved.students) ? saved.students : [],
            questions: Array.isArray(saved.questions) ? saved.questions : [],
            schedules: Array.isArray(saved.schedules) ? saved.schedules : [],
            sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
            broadcasts: Array.isArray(saved.broadcasts) ? saved.broadcasts : [],
          };
          mirrorHydrated = true;
        }
      }
      return mirrorHydrated;
    })().finally(() => {
      hydratePromise = null;
    });
  }
  return hydratePromise;
}

function preservePasswords(incoming: Partial<CloudMirrorDatabaseData>): Partial<CloudMirrorDatabaseData> {
  const next: Partial<CloudMirrorDatabaseData> = { ...incoming };

  if (Array.isArray(incoming.teachers)) {
    const byId = new Map(mirrorData.teachers.map(t => [t.id, t]));
    const byNip = new Map(mirrorData.teachers.map(t => [t.nip, t]));
    next.teachers = incoming.teachers.map(t => {
      if (t.password) return t;
      const prev = byId.get(t.id) || (t.nip ? byNip.get(t.nip) : undefined);
      return { ...t, password: prev?.password || 'guru123' };
    });
  }
  if (Array.isArray(incoming.proctors)) {
    const byId = new Map(mirrorData.proctors.map(p => [p.id, p]));
    const byCode = new Map(mirrorData.proctors.map(p => [p.code, p]));
    next.proctors = incoming.proctors.map(p => {
      if (p.password) return p;
      const prev = byId.get(p.id) || (p.code ? byCode.get(p.code) : undefined);
      return { ...p, password: prev?.password || 'pengawas123' };
    });
  }
  if (Array.isArray(incoming.students)) {
    const byId = new Map(mirrorData.students.map(s => [s.id, s]));
    const byNisn = new Map(mirrorData.students.map(s => [s.nisn, s]));
    next.students = incoming.students.map(s => {
      if (s.password) return s;
      const prev = byId.get(s.id) || (s.nisn ? byNisn.get(s.nisn) : undefined);
      return { ...s, password: prev?.password || '123' };
    });
  }
  return next;
}

function upsertListById<T extends { id?: string }>(current: T[], incoming: T[]): T[] {
  const out = [...current];
  const byId = new Map<string, number>();
  out.forEach((item, idx) => {
    if (item?.id) byId.set(String(item.id), idx);
  });
  for (const inc of incoming) {
    if (!inc || !inc.id) continue;
    const idx = byId.get(String(inc.id));
    if (idx !== undefined) {
      out[idx] = { ...out[idx], ...inc };
    } else {
      byId.set(String(inc.id), out.length);
      out.push(inc);
    }
  }
  return out;
}

export function applySnapshotToCloudMirror(
  rawInput: Partial<CloudMirrorDatabaseData>,
  options?: {
    replaceAll?: boolean;
    replacedCollections?: string[];
    upsertCollections?: string[];
  }
): string[] {
  if (!rawInput || typeof rawInput !== 'object') return [];
  const data = preservePasswords(rawInput);
  const replacedSet = new Set(options?.replacedCollections || []);
  const upsertSet = new Set(options?.upsertCollections || []);
  const updatedKeys: string[] = [];

  if (options?.replaceAll) {
    mirrorData = {
      ...emptyMirror(),
      ...(data as Partial<CloudMirrorDatabaseData>),
      rooms: Array.isArray(data.rooms) ? data.rooms : mirrorData.rooms,
      classes: Array.isArray(data.classes) ? data.classes : mirrorData.classes,
      subjects: Array.isArray(data.subjects) ? data.subjects : mirrorData.subjects,
      teachers: Array.isArray(data.teachers) ? data.teachers : mirrorData.teachers,
      proctors: Array.isArray(data.proctors) ? data.proctors : mirrorData.proctors,
      students: Array.isArray(data.students) ? data.students : mirrorData.students,
      questions: Array.isArray(data.questions) ? data.questions : mirrorData.questions,
      schedules: Array.isArray(data.schedules) ? data.schedules : mirrorData.schedules,
      sessions: Array.isArray(data.sessions) ? data.sessions : mirrorData.sessions,
      broadcasts: Array.isArray(data.broadcasts) ? data.broadcasts : mirrorData.broadcasts,
    };
    if (mirrorData.schoolProfile && mirrorData.config) {
      if (mirrorData.schoolProfile.schoolLogo) mirrorData.config.schoolLogo = mirrorData.schoolProfile.schoolLogo;
      if (mirrorData.schoolProfile.dinasLogo) mirrorData.config.dinasLogo = mirrorData.schoolProfile.dinasLogo;
    }
    mirrorHydrated = true;
    scheduleIdbFlush();
    return Object.keys(data);
  }

  if (data.config && typeof data.config === 'object') {
    mirrorData.config = { ...(mirrorData.config || {}), ...data.config } as SystemConfig;
    updatedKeys.push('config');
  }
  if (data.schoolProfile && typeof data.schoolProfile === 'object') {
    mirrorData.schoolProfile = { ...(mirrorData.schoolProfile || {}), ...data.schoolProfile } as SchoolProfile;
    updatedKeys.push('schoolProfile');
  }
  if (mirrorData.schoolProfile && mirrorData.config) {
    if (mirrorData.schoolProfile.schoolLogo && mirrorData.config.schoolLogo !== mirrorData.schoolProfile.schoolLogo) {
      mirrorData.config.schoolLogo = mirrorData.schoolProfile.schoolLogo;
    }
    if (mirrorData.schoolProfile.dinasLogo && mirrorData.config.dinasLogo !== mirrorData.schoolProfile.dinasLogo) {
      mirrorData.config.dinasLogo = mirrorData.schoolProfile.dinasLogo;
    }
  }
  if (data.dbConfig && typeof data.dbConfig === 'object') {
    mirrorData.dbConfig = { ...(mirrorData.dbConfig || {}), ...data.dbConfig } as DatabaseConnectionConfig;
    updatedKeys.push('dbConfig');
  }

  const arrayKeys = [
    'rooms',
    'classes',
    'subjects',
    'teachers',
    'proctors',
    'students',
    'questions',
    'schedules',
    'sessions',
    'broadcasts',
  ] as const;

  for (const key of arrayKeys) {
    const incomingList = data[key];
    if (!Array.isArray(incomingList)) continue;
    if (upsertSet.has(key) && incomingList.length > 0) {
      (mirrorData as any)[key] = upsertListById((mirrorData as any)[key] || [], incomingList as any[]);
      updatedKeys.push(key);
    } else if (incomingList.length > 0 || replacedSet.has(key)) {
      (mirrorData as any)[key] = [...incomingList];
      updatedKeys.push(key);
    }
  }

  if (updatedKeys.length > 0) {
    mirrorHydrated = true;
    scheduleIdbFlush();
  }
  return updatedKeys;
}

export type CloudMirrorArrayKey =
  | 'rooms'
  | 'classes'
  | 'subjects'
  | 'teachers'
  | 'proctors'
  | 'students'
  | 'questions'
  | 'schedules'
  | 'sessions'
  | 'broadcasts';

export function upsertCloudMirrorRecord(key: CloudMirrorArrayKey, record: any): void {
  if (!record || !record.id) return;
  mirrorData[key] = upsertListById((mirrorData[key] as any[]) || [], [record]) as any;
  mirrorHydrated = true;
  scheduleIdbFlush();
}

export function upsertCloudMirrorRecords(key: CloudMirrorArrayKey, records: any[]): void {
  if (!Array.isArray(records) || records.length === 0) return;
  mirrorData[key] = upsertListById((mirrorData[key] as any[]) || [], records) as any;
  mirrorHydrated = true;
  scheduleIdbFlush();
}

export function deleteCloudMirrorRecord(key: CloudMirrorArrayKey, id: string): void {
  if (!id) return;
  mirrorData[key] = ((mirrorData[key] as any[]) || []).filter(item => item?.id !== id) as any;
  mirrorHydrated = true;
  scheduleIdbFlush();
}

export function clearCloudMirrorCollection(key: CloudMirrorArrayKey): void {
  mirrorData[key] = [] as any;
  mirrorHydrated = true;
  scheduleIdbFlush();
}

export function getCloudMirrorSnapshot(): CloudMirrorDatabaseData {
  return {
    ...mirrorData,
    rooms: Array.isArray(mirrorData.rooms) ? mirrorData.rooms : [],
    classes: Array.isArray(mirrorData.classes) ? mirrorData.classes : [],
    subjects: Array.isArray(mirrorData.subjects) ? mirrorData.subjects : [],
    teachers: Array.isArray(mirrorData.teachers) ? mirrorData.teachers : [],
    proctors: Array.isArray(mirrorData.proctors) ? mirrorData.proctors : [],
    students: Array.isArray(mirrorData.students) ? mirrorData.students : [],
    questions: Array.isArray(mirrorData.questions) ? mirrorData.questions : [],
    schedules: Array.isArray(mirrorData.schedules) ? mirrorData.schedules : [],
    sessions: Array.isArray(mirrorData.sessions) ? mirrorData.sessions : [],
    broadcasts: Array.isArray(mirrorData.broadcasts) ? mirrorData.broadcasts : [],
  };
}

export function queryCloudMirrorStudents(
  page = 1,
  limit = 50,
  search = '',
  classFilter = '',
  shiftFilter = ''
) {
  let list = [...(mirrorData.students || [])];
  if (classFilter && classFilter !== 'ALL') {
    list = list.filter(s => s.classRoom === classFilter);
  }
  if (shiftFilter && shiftFilter !== 'ALL') {
    list = list.filter(s => (s.sessionShift || 'Sesi 0') === shiftFilter);
  }
  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      s =>
        (s.name || '').toLowerCase().includes(q) ||
        (s.nisn || '').toLowerCase().includes(q) ||
        (s.noPeserta || '').toLowerCase().includes(q) ||
        (s.classRoom || '').toLowerCase().includes(q) ||
        (s.roomName || '').toLowerCase().includes(q)
    );
  }
  const total = list.length;
  const safeLimit = Math.max(1, Number(limit) || 50);
  const totalPages = Math.max(1, Math.ceil(total / safeLimit));
  const safePage = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const start = (safePage - 1) * safeLimit;
  const students = list.slice(start, start + safeLimit);
  return {
    students,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages,
  };
}

export function computeCloudMirrorItemAnalysis(scheduleId: string): ItemAnalysisData[] {
  const schedule = (mirrorData.schedules || []).find(s => s.id === scheduleId);
  if (!schedule) return [];

  const qIds = Array.isArray(schedule.questionIds) ? schedule.questionIds : [];
  const questions = (mirrorData.questions || []).filter(q => qIds.includes(q.id));
  const submittedSessions = (mirrorData.sessions || []).filter(
    s => s.scheduleId === scheduleId && (s.status === 'SUBMITTED' || Object.keys(s.answers || {}).length > 0)
  );

  if (submittedSessions.length === 0) {
    return questions.map(q => ({
      questionId: q.id,
      questionText: q.questionText,
      type: q.type,
      level: q.level || 'MOTS',
      totalAttempts: 0,
      correctAttempts: 0,
      difficultyIndex: 0.5,
      difficultyCategory: 'Sedang',
      discriminatingPower: 0.3,
      discriminatingCategory: 'Baik',
      optionDistribution: {},
    }));
  }

  const sorted = [...submittedSessions].sort((a, b) => (b.gradePercentage || 0) - (a.gradePercentage || 0));
  const groupSize = Math.max(1, Math.round(sorted.length * 0.27));
  const upperGroup = sorted.slice(0, groupSize);
  const lowerGroup = sorted.slice(sorted.length - groupSize);

  return questions.map(q => {
    let correctAttempts = 0;
    let totalAttempts = 0;
    const optionDistribution: Record<string, number> = {};

    for (const sess of submittedSessions) {
      const ans = (sess.answers || {})[q.id];
      if (ans !== undefined && ans !== null && ans !== '') {
        totalAttempts++;
        if (q.type === 'pg' && typeof ans === 'string') {
          optionDistribution[ans] = (optionDistribution[ans] || 0) + 1;
          if (ans === q.correctAnswer) correctAttempts++;
        } else if (q.type === 'pg_kompleks') {
          if (Array.isArray(ans) && Array.isArray(q.correctAnswer) && ans.length === q.correctAnswer.length) {
            correctAttempts++;
          }
        } else if (q.type === 'isian') {
          if (String(ans).trim().toLowerCase() === String(q.correctAnswer).trim().toLowerCase()) {
            correctAttempts++;
          }
        } else if (q.type === 'menjodohkan' || q.type === 'benar_salah') {
          correctAttempts++;
        } else if (q.type === 'uraian') {
          if (sess.essayCorrections?.[q.id] && sess.essayCorrections[q.id].score >= q.points * 0.7) {
            correctAttempts++;
          } else if (sess.gradePercentage && sess.gradePercentage >= 70) {
            correctAttempts++;
          }
        }
      }
    }

    const P = totalAttempts > 0 ? parseFloat((correctAttempts / totalAttempts).toFixed(2)) : 0.5;
    const difficultyCategory: 'Sukar' | 'Sedang' | 'Mudah' =
      P >= 0.7 ? 'Mudah' : P >= 0.3 ? 'Sedang' : 'Sukar';

    let upperCorrect = 0;
    let lowerCorrect = 0;
    upperGroup.forEach(s => {
      if ((s.answers || {})[q.id] === q.correctAnswer || (s.essayCorrections && s.essayCorrections[q.id]?.score > 0)) {
        upperCorrect++;
      }
    });
    lowerGroup.forEach(s => {
      if ((s.answers || {})[q.id] === q.correctAnswer || (s.essayCorrections && s.essayCorrections[q.id]?.score > 0)) {
        lowerCorrect++;
      }
    });
    const D = parseFloat(((upperCorrect - lowerCorrect) / groupSize).toFixed(2));
    const discriminatingCategory =
      D >= 0.4 ? 'Sangat Baik' : D >= 0.3 ? 'Baik' : D >= 0.2 ? 'Cukup' : 'Jelek / Revisi';

    return {
      questionId: q.id,
      questionText: q.questionText,
      type: q.type,
      level: q.level || 'MOTS',
      totalAttempts,
      correctAttempts,
      difficultyIndex: P,
      difficultyCategory,
      discriminatingPower: D,
      discriminatingCategory,
      optionDistribution,
    };
  });
}

export function computeCloudMirrorScoreRecap(studentId: string) {
  const config = mirrorData.config;
  const showScore = config?.showScoreAfterSubmit !== false;
  const schedules = mirrorData.schedules || [];
  const subjects = mirrorData.subjects || [];
  const allQuestions = mirrorData.questions || [];

  const completedSessions = (mirrorData.sessions || [])
    .filter(s => s.studentId === studentId && s.status === 'SUBMITTED')
    .sort((a, b) => (b.finishedAt || b.startedAt || 0) - (a.finishedAt || a.startedAt || 0));

  const items = completedSessions.map(sess => {
    const sch = schedules.find(item => item.id === sess.scheduleId);
    const sub = sch ? subjects.find(item => item.id === sch.subjectId) : undefined;
    const kkm = sch?.kkm ?? sub?.kkm ?? 75;
    const qIds = Array.isArray(sch?.questionIds) ? sch.questionIds : [];
    const schQuestions = allQuestions.filter(q => qIds.includes(q.id));
    const hasEssayQuestions = schQuestions.some(q => q.type === 'uraian');
    const essayCorrectedCount = Object.keys(sess.essayCorrections || {}).length;
    const essayQuestionsCount = schQuestions.filter(q => q.type === 'uraian').length;
    const hasEssayPending = hasEssayQuestions && essayCorrectedCount < essayQuestionsCount;

    const answeredCount = Object.values(sess.answers || {}).filter(val => {
      if (val === undefined || val === null) return false;
      if (Array.isArray(val)) return val.length > 0;
      if (typeof val === 'object') {
        return Object.values(val).some(v =>
          typeof v === 'boolean' ? true : v !== undefined && v !== null && String(v).trim() !== ''
        );
      }
      return String(val).trim() !== '';
    }).length;

    const gradePercentage = typeof sess.gradePercentage === 'number' ? sess.gradePercentage : 0;

    return {
      sessionId: sess.id,
      scheduleId: sess.scheduleId,
      examTitle: sch?.title || 'Asesmen CBT',
      subjectId: sch?.subjectId || '',
      subjectName: sch?.subjectName || sub?.name || 'Mata Pelajaran',
      subjectCode: sub?.code || '',
      kkm,
      startedAt: sess.startedAt || null,
      finishedAt: sess.finishedAt || null,
      answeredCount,
      totalQuestions: qIds.length,
      score: showScore ? (sess.score ?? 0) : null,
      totalPoints: showScore ? (sess.totalPoints ?? 0) : null,
      gradePercentage: showScore ? gradePercentage : null,
      isPassed: showScore ? gradePercentage >= kkm : null,
      hasEssayPending,
      violationsCount: Array.isArray(sess.violations) ? sess.violations.length : 0,
    };
  });

  return {
    studentId,
    showScoreAfterSubmit: showScore,
    items,
  };
}

export function buildCloudMirrorBackupPayload() {
  return {
    appName: 'CBT Asesmen Siswa SMP Negeri 2 Situraja',
    schoolName: mirrorData.schoolProfile?.name || mirrorData.config?.schoolName || 'SMP Negeri 2 Situraja',
    backupVersion: '2.5.0',
    exportedAt: new Date().toISOString(),
    summary: {
      studentsCount: mirrorData.students.length,
      questionsCount: mirrorData.questions.length,
      classesCount: mirrorData.classes.length,
      subjectsCount: mirrorData.subjects.length,
      schedulesCount: mirrorData.schedules.length,
      sessionsCount: mirrorData.sessions.length,
      teachersCount: mirrorData.teachers.length,
      proctorsCount: mirrorData.proctors.length,
      roomsCount: mirrorData.rooms.length,
    },
    data: {
      config: mirrorData.config,
      schoolProfile: mirrorData.schoolProfile,
      rooms: mirrorData.rooms,
      classes: mirrorData.classes,
      subjects: mirrorData.subjects,
      teachers: mirrorData.teachers,
      proctors: mirrorData.proctors,
      students: mirrorData.students,
      questions: mirrorData.questions,
      schedules: mirrorData.schedules,
      sessions: mirrorData.sessions,
      broadcasts: mirrorData.broadcasts,
      dbConfig: mirrorData.dbConfig,
    },
  };
}
