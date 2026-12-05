import {
  Student,
  SystemConfig,
  SchoolProfile,
  ExamRoom,
  Subject,
  Teacher,
  Proctor,
  Question,
  ExamSchedule,
  StudentExamSession,
  ItemAnalysisData,
  ServerHealthStats,
  ClassRoomGroup,
  DatabaseConnectionConfig,
  BroadcastMessage,
} from '../types/cbt.ts';
import {
  commitCloudMutationOnline,
  notifyCloudMutation,
  updateCloudSyncEngine,
} from './cloudSync.ts';
import { firebaseConfigMeta } from '../firebase.ts';
import { DEFAULT_DINAS_LOGO, DEFAULT_SCHOOL_LOGO } from './defaultLogos.ts';

const FALLBACK_SYSTEM_CONFIG: SystemConfig = {
  schoolName: 'SMP NEGERI 2 SITURAJA',
  academicYear: '2026/2027',
  semester: 'Genap',
  activeExamName: 'Asesmen Sumatif Akhir Semester (ASAS)',
  schoolLogo: DEFAULT_SCHOOL_LOGO,
  dinasLogo: DEFAULT_DINAS_LOGO,
  lockscreenStrict: true,
  maxViolations: 3,
  aiProctoringEnabled: false,
  aiProctoringIntervalSec: 30,
  allowMobile: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  blockCopyPaste: true,
  blockRightClick: true,
  autoSubmitOnTimeUp: true,
  defaultLateToleranceMinutes: 15,
  activeSessionShifts: ['Sesi 0', 'Sesi 1', 'Sesi 2', 'Sesi 3'],
  showScoreAfterSubmit: true,
  useSessionSystem: true,
  tokenAutoRotate: true,
  tokenRefreshIntervalMinutes: 15,
  timezoneOffsetMinutes: -420,
};

function buildFallbackDbConfig(): DatabaseConnectionConfig {
  return {
    engine: 'firebase_firestore',
    host: 'firestore.googleapis.com',
    port: 443,
    databaseName: firebaseConfigMeta.firestoreDatabaseId || '(default)',
    username: 'firebase-admin',
    password: '••••••••••••',
    connectionString: `firestore://${firebaseConfigMeta.projectId}/${firebaseConfigMeta.firestoreDatabaseId || '(default)'}`,
    apiKey: firebaseConfigMeta.apiKey || '',
    projectId: firebaseConfigMeta.projectId,
    ssl: true,
    maxPoolSize: 1000,
    timeoutMs: 3000,
    status: 'CONNECTED',
    lastChecked: new Date().toISOString(),
    activeDriverName: `Google Firebase Firestore (${firebaseConfigMeta.projectId})`,
    concurrencyCapacity: 1000,
    latencyMs: 15,
  };
}

let currentStaffAuthToken: string | null = null;

export function setStaffAuthToken(token: string | null) {
  currentStaffAuthToken = token && token.trim() ? token.trim() : null;
}

export function getStaffAuthToken(): string | null {
  return currentStaffAuthToken;
}

function getStaffAuthHeaders(): Record<string, string> {
  return currentStaffAuthToken ? { Authorization: `Bearer ${currentStaffAuthToken}` } : {};
}

export interface ServerTimeSyncResult {
  serverTime: number;
  iso: string;
  isOfflineFallback?: boolean;
  sessionId?: string;
  status?: string;
  startedAt?: number;
  durationMinutes?: number;
  elapsedSeconds?: number;
  remainingSeconds?: number;
  isExpired?: boolean;
  finishLockMinutesBeforeEnd?: number;
  scheduleRemainingSeconds?: number | null;
  canFinish?: boolean;
  finishUnlockRemainingSeconds?: number;
  sessionNotFound?: boolean;
  isReset?: boolean;
  resetReason?: string;
  resetBy?: string;
  score?: number;
  totalPoints?: number;
  gradePercentage?: number;
  finishedAt?: number;
}

export async function fetchServerTime(sessionId?: string): Promise<ServerTimeSyncResult> {
  try {
    const url = sessionId ? `/api/time?sessionId=${encodeURIComponent(sessionId)}` : '/api/time';
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    return { ...data, isOfflineFallback: false };
  } catch {
    return {
      serverTime: Date.now(),
      iso: new Date().toISOString(),
      isOfflineFallback: true,
    };
  }
}

export interface RealtimeStreamEvent {
  type:
    | 'connected'
    | 'session_update'
    | 'session_unlocked'
    | 'session_reset'
    | 'schedule_update'
    | 'broadcast_new'
    | 'config_update'
    | 'db_update';
  scope?: string;
  revision?: number;
  timestamp?: number;
  sessionId?: string;
  scheduleId?: string;
  roomName?: string;
}

export function subscribeRealtimeStream(
  params: {
    scheduleId?: string;
    sessionId?: string;
    roomName?: string;
  },
  onEvent: (event: RealtimeStreamEvent) => void
): () => void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
    return () => {};
  }
  const qs = new URLSearchParams();
  if (params.scheduleId) qs.set('scheduleId', params.scheduleId);
  if (params.sessionId) qs.set('sessionId', params.sessionId);
  if (params.roomName) qs.set('roomName', params.roomName);
  const url = `/api/realtime/stream${qs.toString() ? `?${qs.toString()}` : ''}`;

  let closed = false;
  let es: EventSource | null = null;

  try {
    es = new EventSource(url);
    es.addEventListener('cbt', ev => {
      if (closed) return;
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as RealtimeStreamEvent;
        onEvent(parsed);
      } catch {
        // Ignore malformed SSE frame
      }
    });
  } catch {
    // Graceful fallback if EventSource blocked
  }

  return () => {
    closed = true;
    if (es) {
      try {
        es.close();
      } catch {
        // Ignore
      }
      es = null;
    }
  };
}

export async function fetchConfig(): Promise<SystemConfig> {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) throw new Error('Non-JSON response');
    return await res.json();
  } catch {
    return { ...FALLBACK_SYSTEM_CONFIG };
  }
}

export async function updateSystemConfig(config: Partial<SystemConfig>): Promise<SystemConfig> {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await res.json();
  if (res.ok) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'cbt_configs', record: { id: 'system', configType: 'system', payload: data } }],
    });
  }
  return data;
}

export async function fetchSchoolProfile(): Promise<SchoolProfile> {
  const res = await fetch('/api/school-profile');
  return res.json();
}

export async function updateSchoolProfile(profile: Partial<SchoolProfile>): Promise<SchoolProfile> {
  const res = await fetch('/api/school-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  const data = await res.json();
  if (res.ok) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'cbt_configs', record: { id: 'schoolProfile', configType: 'schoolProfile', payload: data } }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export interface LoginResponse {
  success: boolean;
  role: 'admin' | 'guru' | 'pengawas' | 'panitia' | 'siswa';
  allowedRoles: ('admin' | 'guru' | 'pengawas' | 'panitia' | 'siswa')[];
  token?: string;
  user: any;
}

export async function loginUser(role: string, username: string, password?: string): Promise<LoginResponse> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, username, password }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Login gagal');
  }
  return res.json();
}

export async function loginStaffWithGoogle(
  role: 'admin' | 'guru' | 'pengawas',
  idToken: string
): Promise<LoginResponse> {
  const res = await fetch('/api/auth/google-staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, idToken }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Login Google staf gagal diverifikasi');
  }
  return data;
}

export async function fetchStudents(page = 1, limit = 50, search = '', classFilter = '', shiftFilter = '') {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    search,
    classFilter,
    shiftFilter,
  });
  const res = await fetch(`/api/students?${params.toString()}`);
  return res.json();
}

export async function importStudentsBulk(students: Partial<Student>[]) {
  const res = await fetch('/api/students/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ students }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Import gagal');
  }
  const data = await res.json();
  await commitCloudMutationOnline({ scopes: ['students'] });
  return data;
}

export async function createStudent(student: Partial<Student>) {
  const res = await fetch('/api/students', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(student),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'students', record: data }] });
  }
  return data;
}

export async function updateStudent(id: string, student: Partial<Student>): Promise<Student> {
  const res = await fetch(`/api/students/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(student),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memperbarui data siswa');
  }
  const data = await res.json();
  if (data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'students', record: data }] });
  }
  return data;
}

export async function bulkUpdateStudentPassword(
  mode: 'uniform' | 'random',
  password?: string,
  studentIds?: string[]
): Promise<{ success: boolean; count: number; message: string }> {
  const res = await fetch('/api/students/bulk-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, password, studentIds }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memperbarui password siswa');
  }
  const data = await res.json();
  await commitCloudMutationOnline({ scopes: ['students'] });
  return data;
}

export async function uploadStudentPhotosBulk(
  items: { identifier: string; photoUrl: string; fileName?: string }[]
): Promise<{
  success: boolean;
  matchedCount: number;
  matchedByNisn: number;
  matchedByNoPeserta: number;
  unmatched: string[];
  updatedStudents: Student[];
  message: string;
}> {
  const res = await fetch('/api/students/bulk-photos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Gagal mengunggah foto peserta');
  }
  const data = await res.json();
  if (Array.isArray(data?.updatedStudents) && data.updatedStudents.length > 0) {
    await commitCloudMutationOnline({
      upserts: data.updatedStudents.map((record: Student) => ({
        collection: 'students' as const,
        record,
      })),
    });
  }
  return data;
}

export async function bulkUpdateTeacherPassword(password: string): Promise<{ success: boolean; count: number; message: string }> {
  const res = await fetch('/api/teachers/bulk-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memperbarui password guru');
  }
  const data = await res.json();
  await commitCloudMutationOnline({ scopes: ['teachers'] });
  return data;
}

export async function bulkUpdateProctorPassword(password: string): Promise<{ success: boolean; count: number; message: string }> {
  const res = await fetch('/api/proctors/bulk-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memperbarui password pengawas');
  }
  const data = await res.json();
  await commitCloudMutationOnline({ scopes: ['proctors'] });
  return data;
}

export async function deleteStudent(id: string) {
  const res = await fetch(`/api/students/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'students', id }] });
  }
  return data;
}

export async function deleteAllStudents(): Promise<{ success: boolean; count: number; deletedIds?: string[]; message: string }> {
  const res = await fetch('/api/students/all', { method: 'DELETE' });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal menghapus seluruh data siswa');
  }
  const data = await res.json();
  if (Array.isArray(data?.deletedIds) && data.deletedIds.length > 0) {
    await commitCloudMutationOnline({
      deletes: data.deletedIds.map((id: string) => ({ collection: 'students' as const, id })),
    });
  }
  return data;
}

export async function fetchSubjects(): Promise<Subject[]> {
  const res = await fetch('/api/subjects');
  return res.json();
}

export async function createSubject(sub: Partial<Subject>): Promise<Subject> {
  const res = await fetch('/api/subjects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'subjects', record: data }] });
  }
  return data;
}

export async function updateSubject(id: string, sub: Partial<Subject>): Promise<Subject> {
  const res = await fetch(`/api/subjects/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memperbarui mata pelajaran');
  }
  const data = await res.json();
  if (data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'subjects', record: data }] });
  }
  return data;
}

export async function deleteSubject(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/subjects/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'subjects', id }] });
  }
  return data;
}

export async function fetchTeachers(): Promise<Teacher[]> {
  const res = await fetch('/api/teachers');
  return res.json();
}

export async function createTeacher(tch: Partial<Teacher>): Promise<Teacher> {
  const res = await fetch('/api/teachers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tch),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'teachers', record: data }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function updateTeacher(id: string, tch: Partial<Teacher>): Promise<Teacher> {
  const res = await fetch(`/api/teachers/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tch),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'teachers', record: data }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function deleteTeacher(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/teachers/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({
      deletes: [{ collection: 'teachers', id }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function importTeachersBulk(teachers: Partial<Teacher>[]): Promise<{
  success: boolean;
  inserted: number;
  skipped: number;
  totalNow: number;
}> {
  const res = await fetch('/api/teachers/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ teachers }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Import data guru gagal');
  }
  const data = await res.json();
  await commitCloudMutationOnline({ scopes: ['teachers', 'staff_access'] });
  return data;
}

export async function fetchProctors(): Promise<Proctor[]> {
  const res = await fetch('/api/proctors');
  return res.json();
}

export async function createProctor(prc: Partial<Proctor>): Promise<Proctor> {
  const res = await fetch('/api/proctors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prc),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'proctors', record: data }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function updateProctor(id: string, prc: Partial<Proctor>): Promise<Proctor> {
  const res = await fetch(`/api/proctors/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prc),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'proctors', record: data }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function deleteProctor(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/proctors/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({
      deletes: [{ collection: 'proctors', id }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function fetchRooms(): Promise<ExamRoom[]> {
  const res = await fetch('/api/rooms');
  return res.json();
}

export async function createRoom(room: Partial<ExamRoom>): Promise<ExamRoom> {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(room),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'rooms', record: data }] });
  }
  return data;
}

export async function updateRoom(id: string, room: Partial<ExamRoom>): Promise<ExamRoom> {
  const res = await fetch(`/api/rooms/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(room),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'rooms', record: data }] });
  }
  return data;
}

export async function deleteRoom(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/rooms/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'rooms', id }] });
  }
  return data;
}

export async function fetchClasses(): Promise<ClassRoomGroup[]> {
  const res = await fetch('/api/classes');
  return res.json();
}

export async function createClass(cls: Partial<ClassRoomGroup>): Promise<ClassRoomGroup> {
  const res = await fetch('/api/classes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cls),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'classes', record: data }] });
  }
  return data;
}

export async function updateClass(id: string, cls: Partial<ClassRoomGroup>): Promise<ClassRoomGroup> {
  const res = await fetch(`/api/classes/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cls),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memperbarui data kelas');
  }
  const data = await res.json();
  if (data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'classes', record: data }] });
  }
  return data;
}

export async function deleteClass(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/classes/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'classes', id }] });
  }
  return data;
}

export async function fetchQuestions(subjectId?: string): Promise<Question[]> {
  const url = subjectId ? `/api/questions?subjectId=${subjectId}` : '/api/questions';
  const res = await fetch(url);
  return res.json();
}

export async function createQuestion(q: Partial<Question>): Promise<Question> {
  const res = await fetch('/api/questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(q),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'questions', record: data }] });
  }
  return data;
}

export async function updateQuestion(id: string, q: Partial<Question>): Promise<Question> {
  const res = await fetch(`/api/questions/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(q),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'questions', record: data }] });
  }
  return data;
}

export async function deleteQuestion(id: string) {
  const res = await fetch(`/api/questions/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'questions', id }] });
  }
  return data;
}

export async function deleteAllQuestionsInSubject(subjectId: string): Promise<{ success: boolean; count: number; deletedIds?: string[]; message: string }> {
  const res = await fetch(`/api/questions/by-subject/${subjectId}`, { method: 'DELETE' });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal menghapus soal mata pelajaran');
  }
  const data = await res.json();
  if (Array.isArray(data?.deletedIds) && data.deletedIds.length > 0) {
    await commitCloudMutationOnline({
      deletes: data.deletedIds.map((id: string) => ({ collection: 'questions' as const, id })),
    });
  }
  return data;
}

export async function parseDocumentQuestions(payload: {
  fileContent?: string;
  fileName?: string;
  fileType?: string;
  subjectId: string;
  subjectName: string;
  gradeLevel?: string;
  targetClasses?: string[];
  rawText?: string;
}): Promise<{ success: boolean; count: number; questions: Partial<Question>[] }> {
  const res = await fetch('/api/questions/parse-document', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memproses dokumen naskah soal');
  }
  return res.json();
}

export async function createQuestionPackage(payload: {
  packageInfo: {
    title: string;
    subjectId: string;
    subjectName: string;
    teacherId: string;
    teacherName: string;
    gradeLevel: string;
    targetClasses: string[];
    kkm: number;
    durationMinutes: number;
    createSchedule: boolean;
    sessionShift?: string;
    token?: string;
    date?: string;
    startTime?: string;
    endTime?: string;
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
  };
  questions: Partial<Question>[];
}): Promise<{ success: boolean; count: number; message: string; questions: Question[]; schedule?: ExamSchedule }> {
  const res = await fetch('/api/questions/create-package', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal membuat paket soal');
  }
  const data = await res.json();
  const upserts: { collection: 'questions' | 'schedules'; record: any }[] = [];
  if (Array.isArray(data?.questions)) {
    for (const q of data.questions) {
      upserts.push({ collection: 'questions', record: q });
    }
  }
  if (data?.schedule) {
    upserts.push({ collection: 'schedules', record: data.schedule });
  }
  if (upserts.length > 0) {
    await commitCloudMutationOnline({ upserts });
  }
  return data;
}

export async function fetchSchedules(): Promise<ExamSchedule[]> {
  const res = await fetch('/api/schedules');
  return res.json();
}

export async function createSchedule(sch: Partial<ExamSchedule>): Promise<ExamSchedule> {
  const res = await fetch('/api/schedules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sch),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'schedules', record: data }] });
  }
  return data;
}

export async function updateSchedule(id: string, sch: Partial<ExamSchedule>): Promise<ExamSchedule> {
  const res = await fetch(`/api/schedules/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sch),
  });
  const data = await res.json();
  if (res.ok && data?.id) {
    await commitCloudMutationOnline({ upserts: [{ collection: 'schedules', record: data }] });
  }
  return data;
}

export async function deleteSchedule(id: string) {
  const res = await fetch(`/api/schedules/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (res.ok && data?.success) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'schedules', id }] });
  }
  return data;
}

export async function startExamSession(studentId: string, scheduleId: string, token: string) {
  const res = await fetch('/api/exam/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId, scheduleId, token }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memulai ujian');
  }
  const data = await res.json();
  if (data?.session) {
    notifyCloudMutation({ upserts: [{ collection: 'sessions', record: data.session }], immediate: true });
  }
  return data;
}

export async function sendExamHeartbeat(sessionId: string) {
  const res = await fetch('/api/exam/heartbeat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({ sessionId }),
  });
  if (!res.ok) {
    throw new Error('Gagal mengirim heartbeat sesi');
  }
  return res.json();
}

export async function saveExamAnswer(sessionId: string, questionId: string, answer: any, isDoubtful = false) {
  const res = await fetch('/api/exam/save-answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, questionId, answer, isDoubtful }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Gagal menyimpan jawaban');
  }
  const data = await res.json();
  if (data?.session) {
    notifyCloudMutation({ upserts: [{ collection: 'sessions', record: data.session }] });
  }
  return data;
}

export async function syncExamSessionData(
  sessionId: string,
  payload: {
    answers: Record<string, any>;
    doubtfulAnswers: Record<string, boolean>;
    remainingSeconds?: number;
    violations?: any[];
  }
) {
  const res = await fetch('/api/exam/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      sessionId,
      answers: payload.answers,
      doubtfulAnswers: payload.doubtfulAnswers,
      remainingSeconds: payload.remainingSeconds,
      violations: payload.violations,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal sinkronisasi data ujian ke database');
  }
  if (data?.session) {
    notifyCloudMutation({ upserts: [{ collection: 'sessions', record: data.session }], immediate: true });
  }
  return data;
}

export async function reportExamViolation(
  sessionId: string,
  type: string,
  message: string,
  snapshotUrl?: string,
  meta?: { id?: string; timestamp?: number }
) {
  const res = await fetch('/api/exam/violation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    body: JSON.stringify({
      sessionId,
      id: meta?.id,
      timestamp: meta?.timestamp,
      type,
      message,
      snapshotUrl,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Gagal merekam pelanggaran');
  }
  const data = await res.json();
  if (data?.session) {
    notifyCloudMutation({ upserts: [{ collection: 'sessions', record: data.session }], immediate: true });
  }
  return data;
}

export async function finishExamSession(
  sessionId: string,
  payload?: {
    answers?: Record<string, any>;
    doubtfulAnswers?: Record<string, boolean>;
    violations?: any[];
    offlineQueued?: boolean;
  }
) {
  const res = await fetch('/api/exam/finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      answers: payload?.answers,
      doubtfulAnswers: payload?.doubtfulAnswers,
      violations: payload?.violations,
      offlineQueued: payload?.offlineQueued,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Gagal mengirim ujian');
  }
  const data = await res.json();
  if (data?.session) {
    notifyCloudMutation({ upserts: [{ collection: 'sessions', record: data.session }], immediate: true });
  }
  return data;
}

export interface StudentScoreRecapItem {
  sessionId: string;
  scheduleId: string;
  examTitle: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  kkm: number;
  startedAt: number | null;
  finishedAt: number | null;
  answeredCount: number;
  totalQuestions: number;
  score: number | null;
  totalPoints: number | null;
  gradePercentage: number | null;
  isPassed: boolean | null;
  hasEssayPending: boolean;
  violationsCount: number;
}

export interface StudentScoreRecapResponse {
  studentId: string;
  showScoreAfterSubmit: boolean;
  items: StudentScoreRecapItem[];
}

export async function fetchStudentScoreRecap(studentId: string): Promise<StudentScoreRecapResponse> {
  const res = await fetch(`/api/student/score-recap?studentId=${encodeURIComponent(studentId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Gagal memuat rekap nilai siswa');
  }
  return res.json();
}

export async function fetchProctorSessions(scheduleId?: string, roomName?: string): Promise<StudentExamSession[]> {
  const params = new URLSearchParams();
  if (scheduleId) params.append('scheduleId', scheduleId);
  if (roomName) params.append('roomName', roomName);
  const res = await fetch(`/api/proctor/sessions?${params.toString()}`);
  return res.json();
}

export async function resetStudentSession(sessionId: string, proctorName: string, reason: string) {
  const res = await fetch('/api/proctor/reset-student', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, proctorName, reason }),
  });
  const data = await res.json();
  if (res.ok && data?.session) {
    await commitCloudMutationOnline({
      sessionPatches: [
        {
          id: sessionId,
          patch: {
            status: data.session.status,
            unlockLog: data.session.unlockLog,
            lockCount: data.session.lockCount,
          },
          fallbackRecord: data.session,
        },
      ],
    });
  }
  return data;
}

export async function activateScheduleByProctor(
  scheduleId: string,
  refreshToken = false
): Promise<{ success: boolean; schedule: ExamSchedule }> {
  const res = await fetch('/api/proctor/activate-schedule', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scheduleId, refreshToken }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal mengaktifkan jadwal ujian');
  }
  if (data?.schedule) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'schedules', record: data.schedule }],
    });
  }
  return data;
}

export async function forceFinishExamSession(
  sessionId: string,
  adminName: string,
  reason: string
): Promise<{ success: boolean; session: StudentExamSession }> {
  const res = await fetch('/api/admin/exam/force-finish', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getStaffAuthHeaders(),
    },
    body: JSON.stringify({ sessionId, adminName, reason }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal menyelesaikan paksa sesi ujian');
  }
  if (data?.session) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'sessions', record: data.session }],
    });
  }
  return data;
}

export async function resetExamAttemptFromScratch(
  sessionId: string,
  adminName: string,
  reason: string
): Promise<{
  success: boolean;
  sessionId: string;
  studentId: string;
  scheduleId: string;
  studentName: string;
  roomName: string;
  resetAt: number;
  reason: string;
}> {
  const res = await fetch('/api/admin/exam/reset-attempt', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getStaffAuthHeaders(),
    },
    body: JSON.stringify({ sessionId, adminName, reason }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal mereset pengerjaan ujian dari awal');
  }
  await commitCloudMutationOnline({
    deletes: [{ collection: 'sessions', id: sessionId }],
  });
  return data;
}

export async function sendBroadcastMessage(
  roomName: string,
  sender: string,
  message: string,
  options?: { senderRole?: 'admin' | 'guru' | 'pengawas' | 'siswa'; targetClass?: string }
) {
  const res = await fetch('/api/proctor/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      roomName,
      sender,
      senderName: sender,
      senderRole: options?.senderRole || 'pengawas',
      targetClass: options?.targetClass,
      message,
    }),
  });
  const data = await res.json();
  if (res.ok && data?.broadcast?.id) {
    await commitCloudMutationOnline({
      upserts: [{ collection: 'broadcasts', record: data.broadcast as BroadcastMessage }],
    });
  }
  return data;
}

export async function fetchBroadcastMessages(roomName?: string): Promise<Array<BroadcastMessage & { sender?: string; timestamp?: number }>> {
  const url = roomName ? `/api/proctor/broadcasts?roomName=${encodeURIComponent(roomName)}` : '/api/proctor/broadcasts';
  const res = await fetch(url);
  return res.json();
}

export async function analyzeAIProctorSnapshot(sessionId: string, imageBase64: string) {
  const res = await fetch('/api/ai-proctor/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, imageBase64 }),
  });
  return res.json();
}

export async function fetchItemAnalysis(scheduleId: string): Promise<ItemAnalysisData[]> {
  const res = await fetch(`/api/analysis/items?scheduleId=${encodeURIComponent(scheduleId)}`);
  if (!res.ok) {
    throw new Error('Gagal memuat analisis butir soal');
  }
  return res.json();
}

export async function saveEssayGrade(
  sessionId: string,
  questionId: string,
  score: number,
  feedback: string,
  teacherName?: string
) {
  const res = await fetch('/api/exam/essay-grade', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, questionId, score, feedback, teacherName }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal menyimpan nilai esai');
  }
  const data = await res.json();
  if (data?.session) {
    await commitCloudMutationOnline({
      sessionPatches: [
        {
          id: sessionId,
          patch: {
            essayCorrections: data.session.essayCorrections,
            score: data.session.score,
            totalPoints: data.session.totalPoints,
            gradePercentage: data.session.gradePercentage,
          },
          fallbackRecord: data.session,
        },
      ],
    });
  }
  return data;
}

export async function fetchServerHealth(): Promise<ServerHealthStats> {
  const res = await fetch('/api/health');
  return res.json();
}

// ==========================================
// DATABASE MANAGEMENT API HELPERS
// ==========================================

export async function fetchDatabaseConfig(): Promise<{
  config: DatabaseConnectionConfig;
  health: ServerHealthStats;
  timestamp: string;
}> {
  try {
    const res = await fetch('/api/db/config');
    if (!res.ok) throw new Error('Gagal mengambil data konfigurasi database');
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) throw new Error('Non-JSON response');
    return await res.json();
  } catch {
    return {
      config: buildFallbackDbConfig(),
      health: {
        status: 'OPTIMAL',
        cpuUsagePct: 5,
        memoryUsageMB: 128,
        totalMemoryMB: 1024,
        activeSessions: 0,
        activeConnections: 1,
        totalStudents: 0,
        dbRecords: 0,
        uptimeSeconds: 1,
        latencyMs: 12,
      },
      timestamp: new Date().toISOString(),
    };
  }
}

export async function saveDatabaseConfig(config: Partial<DatabaseConnectionConfig>): Promise<{
  success: boolean;
  config: DatabaseConnectionConfig;
}> {
  const mergedFallback: DatabaseConnectionConfig = {
    ...buildFallbackDbConfig(),
    ...config,
  };
  try {
    const res = await fetch('/api/db/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      if (mergedFallback.engine === 'firebase_firestore') {
        updateCloudSyncEngine('firebase_firestore');
        await commitCloudMutationOnline({
          upserts: [{ collection: 'cbt_configs', record: { id: 'database', configType: 'database', payload: mergedFallback } }],
        });
        return { success: true, config: mergedFallback };
      }
      const err = contentType.includes('application/json') ? await res.json() : {};
      throw new Error(err.error || 'Gagal menyimpan konfigurasi database');
    }
    const data = contentType.includes('application/json') ? await res.json() : { success: true, config: mergedFallback };
    if (data?.config) {
      updateCloudSyncEngine(data.config.engine);
      await commitCloudMutationOnline({
        upserts: [{ collection: 'cbt_configs', record: { id: 'database', configType: 'database', payload: data.config } }],
      });
    }
    return data;
  } catch (err) {
    if (mergedFallback.engine === 'firebase_firestore') {
      updateCloudSyncEngine('firebase_firestore');
      await commitCloudMutationOnline({
        upserts: [{ collection: 'cbt_configs', record: { id: 'database', configType: 'database', payload: mergedFallback } }],
      });
      return { success: true, config: mergedFallback };
    }
    throw err;
  }
}

export async function testDatabaseConnection(config?: Partial<DatabaseConnectionConfig>): Promise<{
  success: boolean;
  latencyMs: number;
  message: string;
  details: {
    engine: string;
    maxConcurrentUsers: number;
    poolStatus: string;
    verifiedAt: string;
  };
}> {
  const res = await fetch('/api/db/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config || {}),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Uji koneksi database gagal');
  }
  return res.json();
}

export function getDatabaseBackupUrl(): string {
  return '/api/db/backup';
}

export async function fetchFullDatabaseBackup(): Promise<any> {
  const res = await fetch('/api/db/backup');
  if (!res.ok) {
    throw new Error('Gagal mengambil snapshot data CBT dari server');
  }
  return res.json();
}

export async function restoreDatabaseFromBackup(payload: any, syncToCloud = true): Promise<{
  success: boolean;
  message: string;
  restoredSummary: any;
}> {
  const res = await fetch('/api/db/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal memulihkan database dari backup');
  }
  const data = await res.json();
  if (syncToCloud) {
    await commitCloudMutationOnline({
      scopes: [
        'config',
        'schoolProfile',
        'dbConfig',
        'staff_access',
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
      ],
    });
  }
  return data;
}

export async function mergeCloudDataToLocal(payload: {
  data?: Record<string, any>;
  replacedCollections?: string[];
}): Promise<{ success: boolean; updatedKeys: string[] }> {
  const res = await fetch('/api/db/sync-merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error('Gagal menggabungkan data cloud');
  }
  return res.json();
}

export async function resetDatabase(mode: 'exam_sessions' | 'full_reset' | 'seed_sample'): Promise<{
  success: boolean;
  message: string;
  summary: Record<string, number>;
  deletedIds?: Record<string, string[]>;
}> {
  const res = await fetch('/api/db/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Gagal mereset database');
  }
  const data = await res.json();
  const deletes: { collection: 'sessions' | 'students' | 'questions' | 'schedules'; id: string }[] = [];
  if (data?.deletedIds) {
    for (const col of ['sessions', 'students', 'questions', 'schedules'] as const) {
      const ids = data.deletedIds[col];
      if (Array.isArray(ids)) {
        for (const id of ids) {
          deletes.push({ collection: col, id });
        }
      }
    }
  }
  if (mode === 'seed_sample') {
    await commitCloudMutationOnline({
      deletes,
      scopes: ['classes', 'rooms', 'subjects', 'teachers', 'proctors', 'students', 'questions', 'schedules', 'sessions', 'staff_access'],
    });
  } else if (deletes.length > 0) {
    await commitCloudMutationOnline({ deletes });
  }
  return data;
}

export interface AdminCredentialsSummary {
  username: string;
  displayName: string;
  email: string;
  isCustomConfigured: boolean;
  updatedAt: number | null;
}

export async function fetchAdminCredentials(): Promise<AdminCredentialsSummary> {
  const res = await fetch('/api/admin/credentials');
  if (!res.ok) {
    throw new Error('Gagal memuat informasi akun administrator');
  }
  return res.json();
}

export async function updateAdminCredentials(payload: {
  currentPassword: string;
  newUsername: string;
  displayName?: string;
  newPassword?: string;
  email?: string;
}): Promise<{ success: boolean; account: AdminCredentialsSummary }> {
  const res = await fetch('/api/admin/credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Gagal memperbarui kredensial administrator');
  }
  await commitCloudMutationOnline({ scopes: ['staff_access'] });
  return data;
}

