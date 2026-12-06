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
import {
  applySnapshotToCloudMirror,
  buildCloudMirrorBackupPayload,
  clearCloudMirrorCollection,
  computeCloudMirrorItemAnalysis,
  computeCloudMirrorScoreRecap,
  deleteCloudMirrorRecord,
  ensureCloudMirrorHydrated,
  getCloudMirrorSnapshot,
  queryCloudMirrorStudents,
  setServerlessRuntimeFlag,
  shouldUseCloudMirrorForReads,
  upsertCloudMirrorRecord,
  upsertCloudMirrorRecords,
} from './cloudMirror.ts';
import {
  chunkArrayByBytes,
  estimateJsonByteSize,
  parseApiArrayJson,
  parseApiJson,
  SAFE_VERCEL_CHUNK_BYTES,
  tryParseJsonResponse,
} from './httpSafe.ts';
import { supabaseConfigMeta } from '../supabase.ts';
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
  const host = (() => {
    try {
      return supabaseConfigMeta.url ? new URL(supabaseConfigMeta.url).hostname : 'db.supabase.co';
    } catch {
      return 'db.supabase.co';
    }
  })();
  return {
    engine: 'supabase_postgres',
    host,
    port: 5432,
    databaseName: 'postgres',
    username: 'postgres',
    password: '',
    connectionString: supabaseConfigMeta.url || `https://${supabaseConfigMeta.projectRef}.supabase.co`,
    projectId: supabaseConfigMeta.projectRef,
    ssl: true,
    maxPoolSize: 1000,
    timeoutMs: 3000,
    status: supabaseConfigMeta.configured ? 'CONNECTED' : 'STANDBY',
    lastChecked: new Date().toISOString(),
    activeDriverName: `Supabase PostgreSQL (${supabaseConfigMeta.projectRef})`,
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
    const data = await parseApiJson<ServerTimeSyncResult>(res, 'Gagal sinkronisasi waktu server');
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
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    const mirrorCfg = getCloudMirrorSnapshot().config;
    if (mirrorCfg) return mirrorCfg;
  }
  try {
    const res = await fetch('/api/config');
    return await parseApiJson<SystemConfig>(res, 'Gagal memuat konfigurasi sistem');
  } catch {
    const mirrorCfg = getCloudMirrorSnapshot().config;
    return mirrorCfg || { ...FALLBACK_SYSTEM_CONFIG };
  }
}

export async function updateSystemConfig(config: Partial<SystemConfig>): Promise<SystemConfig> {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await parseApiJson<SystemConfig>(res, 'Gagal memperbarui konfigurasi sistem');
  applySnapshotToCloudMirror({ config: data });
  await commitCloudMutationOnline({
    upserts: [{ collection: 'cbt_configs', record: { id: 'system', configType: 'system', payload: data } }],
  });
  return data;
}

export async function fetchSchoolProfile(): Promise<SchoolProfile> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    const mirrorProfile = getCloudMirrorSnapshot().schoolProfile;
    if (mirrorProfile) return mirrorProfile;
  }
  const res = await fetch('/api/school-profile');
  return parseApiJson<SchoolProfile>(res, 'Gagal memuat profil sekolah');
}

export async function updateSchoolProfile(profile: Partial<SchoolProfile>): Promise<SchoolProfile> {
  const res = await fetch('/api/school-profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  const data = await parseApiJson<SchoolProfile>(res, 'Gagal memperbarui profil sekolah');
  applySnapshotToCloudMirror({ schoolProfile: data });
  await commitCloudMutationOnline({
    upserts: [{ collection: 'cbt_configs', record: { id: 'schoolProfile', configType: 'schoolProfile', payload: data } }],
    scopes: ['staff_access'],
  });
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
  if (res.ok) {
    return parseApiJson<LoginResponse>(res, 'Login gagal');
  }

  // Fallback check against persistent Cloud Mirror on serverless hosts when local browser holds synced DB
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    const cleanUser = String(username ?? '').trim();
    const cleanPass = String(password ?? '').trim();
    const mirror = getCloudMirrorSnapshot();

    if (role === 'siswa') {
      const matched = mirror.students.find(
        s =>
          (s.nisn === cleanUser || s.noPeserta.toLowerCase() === cleanUser.toLowerCase()) &&
          (s.password || '123') === cleanPass
      );
      if (matched) {
        const { password: _omitted, ...safeStudent } = matched as any;
        return { success: true, role: 'siswa', allowedRoles: ['siswa'], user: safeStudent };
      }
    } else if (role === 'guru') {
      const matched = mirror.teachers.find(
        t =>
          t.nip === cleanUser ||
          (t.email && t.email.toLowerCase() === cleanUser.toLowerCase()) ||
          t.name.toLowerCase() === cleanUser.toLowerCase()
      );
      if (matched && matched.status !== 'Nonaktif' && (matched.password || 'guru123') === cleanPass) {
        const { password: _omitted, ...safeTeacher } = matched as any;
        const isPanitia = Boolean(matched.isPanitia);
        return {
          success: true,
          role: 'guru',
          allowedRoles: isPanitia ? ['guru', 'panitia', 'pengawas'] : ['guru'],
          user: { ...safeTeacher, isPanitia },
        };
      }
    } else if (role === 'pengawas') {
      const matched = mirror.proctors.find(
        p =>
          p.code.toLowerCase() === cleanUser.toLowerCase() ||
          (p.nip && p.nip === cleanUser) ||
          (p.email && p.email.toLowerCase() === cleanUser.toLowerCase()) ||
          p.name.toLowerCase() === cleanUser.toLowerCase()
      );
      if (matched && (matched.password || 'pengawas123') === cleanPass) {
        const { password: _omitted, ...safeProctor } = matched as any;
        return { success: true, role: 'pengawas', allowedRoles: ['pengawas'], user: safeProctor };
      }
    }
  }

  return parseApiJson<LoginResponse>(res, 'Login gagal');
}

export async function loginStaffWithGoogle(
  role: 'admin' | 'guru' | 'pengawas',
  accessToken: string
): Promise<LoginResponse> {
  const res = await fetch('/api/auth/supabase-staff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, accessToken, idToken: accessToken }),
  });
  return parseApiJson<LoginResponse>(res, 'Login akun Supabase / Google staf gagal diverifikasi');
}

export const loginStaffWithSupabase = loginStaffWithGoogle;

export async function fetchStudents(page = 1, limit = 50, search = '', classFilter = '', shiftFilter = '') {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return queryCloudMirrorStudents(page, limit, search, classFilter, shiftFilter);
  }
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    search,
    classFilter,
    shiftFilter,
  });
  const res = await fetch(`/api/students?${params.toString()}`);
  const parsed = await parseApiJson<any>(res, 'Gagal memuat data siswa');
  return {
    ...parsed,
    students: Array.isArray(parsed?.students) ? parsed.students : [],
    total: Number(parsed?.total) || 0,
  };
}

export async function importStudentsBulk(students: Partial<Student>[]) {
  const chunks = chunkArrayByBytes(students, SAFE_VERCEL_CHUNK_BYTES, 300);
  let totalInserted = 0;
  let lastResult: any = { success: true, inserted: 0, totalNow: 0, message: 'Import selesai.' };
  const importedRecords: Student[] = [];

  for (const chunk of chunks) {
    const res = await fetch('/api/students/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ students: chunk }),
    });
    const part = await parseApiJson<any>(res, 'Import gagal');
    totalInserted += Number(part?.inserted) || 0;
    if (Array.isArray(part?.insertedStudents)) {
      importedRecords.push(...part.insertedStudents);
    }
    lastResult = { ...part, inserted: totalInserted };
  }

  if (importedRecords.length > 0) {
    upsertCloudMirrorRecords('students', importedRecords);
    await commitCloudMutationOnline({
      upserts: importedRecords.map(record => ({ collection: 'students' as const, record })),
    });
  } else {
    await commitCloudMutationOnline({ scopes: ['students'] });
  }
  return {
    ...lastResult,
    inserted: totalInserted,
    message: `Berhasil mengimpor ${totalInserted} data siswa baru.`,
  };
}

export async function createStudent(student: Partial<Student>) {
  const res = await fetch('/api/students', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(student),
  });
  const data = await parseApiJson<any>(res, 'Gagal menambahkan siswa');
  if (data?.id) {
    upsertCloudMirrorRecord('students', data);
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
  let data: Student;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().students.find(s => s.id === id);
    if (!existing) {
      throw new Error('Data siswa tidak ditemukan');
    }
    data = { ...existing, ...student, id };
  } else {
    data = await parseApiJson<Student>(res, 'Gagal memperbarui data siswa');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('students', data);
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
  const data = await parseApiJson<{ success: boolean; count: number; message: string }>(
    res,
    'Gagal memperbarui password siswa'
  );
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
  const chunks = chunkArrayByBytes(items, SAFE_VERCEL_CHUNK_BYTES, 40);
  let matchedCount = 0;
  let matchedByNisn = 0;
  let matchedByNoPeserta = 0;
  const unmatched: string[] = [];
  const updatedStudents: Student[] = [];

  for (const chunk of chunks) {
    const res = await fetch('/api/students/bulk-photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: chunk }),
    });
    const part = await parseApiJson<any>(res, 'Gagal mengunggah foto peserta');
    matchedCount += Number(part?.matchedCount) || 0;
    matchedByNisn += Number(part?.matchedByNisn) || 0;
    matchedByNoPeserta += Number(part?.matchedByNoPeserta) || 0;
    if (Array.isArray(part?.unmatched)) unmatched.push(...part.unmatched);
    if (Array.isArray(part?.updatedStudents)) updatedStudents.push(...part.updatedStudents);
  }

  if (updatedStudents.length > 0) {
    upsertCloudMirrorRecords('students', updatedStudents);
    await commitCloudMutationOnline({
      upserts: updatedStudents.map((record: Student) => ({
        collection: 'students' as const,
        record,
      })),
    });
  }
  return {
    success: true,
    matchedCount,
    matchedByNisn,
    matchedByNoPeserta,
    unmatched,
    updatedStudents,
    message: `Berhasil memperbarui foto untuk ${matchedCount} peserta ujian.`,
  };
}

export async function bulkUpdateTeacherPassword(password: string): Promise<{ success: boolean; count: number; message: string }> {
  const res = await fetch('/api/teachers/bulk-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await parseApiJson<{ success: boolean; count: number; message: string }>(
    res,
    'Gagal memperbarui password guru'
  );
  return data;
}

export async function bulkUpdateProctorPassword(password: string): Promise<{ success: boolean; count: number; message: string }> {
  const res = await fetch('/api/proctors/bulk-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = await parseApiJson<{ success: boolean; count: number; message: string }>(
    res,
    'Gagal memperbarui password pengawas'
  );
  return data;
}

export async function deleteStudent(id: string) {
  const res = await fetch(`/api/students/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<any>(res, 'Gagal menghapus siswa');
  deleteCloudMirrorRecord('students', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'students', id }] });
  }
  return data;
}

export async function deleteAllStudents(): Promise<{ success: boolean; count: number; deletedIds?: string[]; message: string }> {
  const mirrorIds = getCloudMirrorSnapshot().students.map(s => s.id).filter(Boolean);
  const res = await fetch('/api/students/all', { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean; count: number; deletedIds?: string[]; message: string }>(
    res,
    'Gagal menghapus seluruh data siswa'
  );
  clearCloudMirrorCollection('students');
  const allDeletedIds = Array.from(new Set([...(data?.deletedIds || []), ...mirrorIds]));
  if (allDeletedIds.length > 0) {
    await commitCloudMutationOnline({
      deletes: allDeletedIds.map((id: string) => ({ collection: 'students' as const, id })),
    });
  }
  return data;
}

export async function fetchSubjects(): Promise<Subject[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return getCloudMirrorSnapshot().subjects;
  }
  const res = await fetch('/api/subjects');
  return parseApiArrayJson<Subject>(res, 'Gagal memuat mata pelajaran');
}

export async function createSubject(sub: Partial<Subject>): Promise<Subject> {
  const res = await fetch('/api/subjects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub),
  });
  const data = await parseApiJson<Subject>(res, 'Gagal menambahkan mata pelajaran');
  if (data?.id) {
    upsertCloudMirrorRecord('subjects', data);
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
  let data: Subject;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().subjects.find(s => s.id === id);
    if (!existing) throw new Error('Mata pelajaran tidak ditemukan');
    data = { ...existing, ...sub, id };
  } else {
    data = await parseApiJson<Subject>(res, 'Gagal memperbarui mata pelajaran');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('subjects', data);
    await commitCloudMutationOnline({ upserts: [{ collection: 'subjects', record: data }] });
  }
  return data;
}

export async function deleteSubject(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/subjects/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean }>(res, 'Gagal menghapus mata pelajaran');
  deleteCloudMirrorRecord('subjects', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'subjects', id }] });
  }
  return data;
}

export async function fetchTeachers(): Promise<Teacher[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return getCloudMirrorSnapshot().teachers;
  }
  const res = await fetch('/api/teachers');
  return parseApiArrayJson<Teacher>(res, 'Gagal memuat data guru');
}

export async function createTeacher(tch: Partial<Teacher>): Promise<Teacher> {
  const res = await fetch('/api/teachers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(tch),
  });
  const data = await parseApiJson<Teacher>(res, 'Gagal menambahkan data guru');
  if (data?.id) {
    upsertCloudMirrorRecord('teachers', data);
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
  let data: Teacher;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().teachers.find(t => t.id === id);
    if (!existing) throw new Error('Guru tidak ditemukan');
    data = { ...existing, ...tch, id };
  } else {
    data = await parseApiJson<Teacher>(res, 'Gagal memperbarui data guru');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('teachers', data);
    await commitCloudMutationOnline({
      upserts: [{ collection: 'teachers', record: data }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function deleteTeacher(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/teachers/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean }>(res, 'Gagal menghapus guru');
  deleteCloudMirrorRecord('teachers', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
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
  const chunks = chunkArrayByBytes(teachers, SAFE_VERCEL_CHUNK_BYTES, 250);
  let inserted = 0;
  let skipped = 0;
  let totalNow = 0;
  const importedRecords: Teacher[] = [];

  for (const chunk of chunks) {
    const res = await fetch('/api/teachers/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teachers: chunk }),
    });
    const part = await parseApiJson<any>(res, 'Import data guru gagal');
    inserted += Number(part?.inserted) || 0;
    skipped += Number(part?.skipped) || 0;
    totalNow = Number(part?.totalNow) || totalNow;
    if (Array.isArray(part?.insertedTeachers)) {
      importedRecords.push(...part.insertedTeachers);
    }
  }

  if (importedRecords.length > 0) {
    upsertCloudMirrorRecords('teachers', importedRecords);
    await commitCloudMutationOnline({
      upserts: importedRecords.map(record => ({ collection: 'teachers' as const, record })),
      scopes: ['staff_access'],
    });
  } else {
    await commitCloudMutationOnline({ scopes: ['teachers', 'staff_access'] });
  }
  return { success: true, inserted, skipped, totalNow };
}

export async function fetchProctors(): Promise<Proctor[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return getCloudMirrorSnapshot().proctors;
  }
  const res = await fetch('/api/proctors');
  return parseApiArrayJson<Proctor>(res, 'Gagal memuat data pengawas');
}

export async function createProctor(prc: Partial<Proctor>): Promise<Proctor> {
  const res = await fetch('/api/proctors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prc),
  });
  const data = await parseApiJson<Proctor>(res, 'Gagal menambahkan pengawas');
  if (data?.id) {
    upsertCloudMirrorRecord('proctors', data);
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
  let data: Proctor;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().proctors.find(p => p.id === id);
    if (!existing) throw new Error('Pengawas tidak ditemukan');
    data = { ...existing, ...prc, id };
  } else {
    data = await parseApiJson<Proctor>(res, 'Gagal memperbarui pengawas');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('proctors', data);
    await commitCloudMutationOnline({
      upserts: [{ collection: 'proctors', record: data }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function deleteProctor(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/proctors/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean }>(res, 'Gagal menghapus pengawas');
  deleteCloudMirrorRecord('proctors', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
    await commitCloudMutationOnline({
      deletes: [{ collection: 'proctors', id }],
      scopes: ['staff_access'],
    });
  }
  return data;
}

export async function fetchRooms(): Promise<ExamRoom[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return getCloudMirrorSnapshot().rooms;
  }
  const res = await fetch('/api/rooms');
  return parseApiArrayJson<ExamRoom>(res, 'Gagal memuat ruangan');
}

export async function createRoom(room: Partial<ExamRoom>): Promise<ExamRoom> {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(room),
  });
  const data = await parseApiJson<ExamRoom>(res, 'Gagal menambahkan ruangan');
  if (data?.id) {
    upsertCloudMirrorRecord('rooms', data);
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
  let data: ExamRoom;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().rooms.find(r => r.id === id);
    if (!existing) throw new Error('Ruangan tidak ditemukan');
    data = { ...existing, ...room, id };
  } else {
    data = await parseApiJson<ExamRoom>(res, 'Gagal memperbarui ruangan');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('rooms', data);
    await commitCloudMutationOnline({ upserts: [{ collection: 'rooms', record: data }] });
  }
  return data;
}

export async function deleteRoom(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/rooms/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean }>(res, 'Gagal menghapus ruangan');
  deleteCloudMirrorRecord('rooms', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'rooms', id }] });
  }
  return data;
}

export async function fetchClasses(): Promise<ClassRoomGroup[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return getCloudMirrorSnapshot().classes;
  }
  const res = await fetch('/api/classes');
  return parseApiArrayJson<ClassRoomGroup>(res, 'Gagal memuat data kelas');
}

export async function createClass(cls: Partial<ClassRoomGroup>): Promise<ClassRoomGroup> {
  const res = await fetch('/api/classes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cls),
  });
  const data = await parseApiJson<ClassRoomGroup>(res, 'Gagal menambahkan kelas');
  if (data?.id) {
    upsertCloudMirrorRecord('classes', data);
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
  let data: ClassRoomGroup;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().classes.find(c => c.id === id);
    if (!existing) throw new Error('Data kelas tidak ditemukan');
    data = { ...existing, ...cls, id };
  } else {
    data = await parseApiJson<ClassRoomGroup>(res, 'Gagal memperbarui data kelas');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('classes', data);
    await commitCloudMutationOnline({ upserts: [{ collection: 'classes', record: data }] });
  }
  return data;
}

export async function deleteClass(id: string): Promise<{ success: boolean }> {
  const res = await fetch(`/api/classes/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean }>(res, 'Gagal menghapus data kelas');
  deleteCloudMirrorRecord('classes', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'classes', id }] });
  }
  return data;
}

export async function fetchQuestions(subjectId?: string): Promise<Question[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    const list = getCloudMirrorSnapshot().questions;
    return subjectId ? list.filter(q => q.subjectId === subjectId) : list;
  }
  const url = subjectId ? `/api/questions?subjectId=${subjectId}` : '/api/questions';
  const res = await fetch(url);
  return parseApiArrayJson<Question>(res, 'Gagal memuat bank soal');
}

export async function createQuestion(q: Partial<Question>): Promise<Question> {
  const res = await fetch('/api/questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(q),
  });
  const data = await parseApiJson<Question>(res, 'Gagal menambahkan soal');
  if (data?.id) {
    upsertCloudMirrorRecord('questions', data);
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
  let data: Question;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().questions.find(item => item.id === id);
    if (!existing) throw new Error('Soal tidak ditemukan');
    data = { ...existing, ...q, id };
  } else {
    data = await parseApiJson<Question>(res, 'Gagal memperbarui soal');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('questions', data);
    await commitCloudMutationOnline({ upserts: [{ collection: 'questions', record: data }] });
  }
  return data;
}

export async function deleteQuestion(id: string) {
  const res = await fetch(`/api/questions/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<any>(res, 'Gagal menghapus soal');
  deleteCloudMirrorRecord('questions', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
    await commitCloudMutationOnline({ deletes: [{ collection: 'questions', id }] });
  }
  return data;
}

export async function deleteAllQuestionsInSubject(subjectId: string): Promise<{ success: boolean; count: number; deletedIds?: string[]; message: string }> {
  const mirrorIds = getCloudMirrorSnapshot().questions.filter(q => q.subjectId === subjectId).map(q => q.id);
  const res = await fetch(`/api/questions/by-subject/${subjectId}`, { method: 'DELETE' });
  const data = await parseApiJson<{ success: boolean; count: number; deletedIds?: string[]; message: string }>(
    res,
    'Gagal menghapus soal mata pelajaran'
  );
  for (const id of mirrorIds) {
    deleteCloudMirrorRecord('questions', id);
  }
  const allDeleted = Array.from(new Set([...(data?.deletedIds || []), ...mirrorIds]));
  if (allDeleted.length > 0) {
    await commitCloudMutationOnline({
      deletes: allDeleted.map((id: string) => ({ collection: 'questions' as const, id })),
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
  return parseApiJson(res, 'Gagal memproses dokumen naskah soal');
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
  const data = await parseApiJson<{
    success: boolean;
    count: number;
    message: string;
    questions: Question[];
    schedule?: ExamSchedule;
  }>(res, 'Gagal membuat paket soal');

  const upserts: { collection: 'questions' | 'schedules'; record: any }[] = [];
  if (Array.isArray(data?.questions)) {
    upsertCloudMirrorRecords('questions', data.questions);
    for (const q of data.questions) {
      upserts.push({ collection: 'questions', record: q });
    }
  }
  if (data?.schedule) {
    upsertCloudMirrorRecord('schedules', data.schedule);
    upserts.push({ collection: 'schedules', record: data.schedule });
  }
  if (upserts.length > 0) {
    await commitCloudMutationOnline({ upserts });
  }
  return data;
}

export async function fetchSchedules(): Promise<ExamSchedule[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return getCloudMirrorSnapshot().schedules;
  }
  const res = await fetch('/api/schedules');
  return parseApiArrayJson<ExamSchedule>(res, 'Gagal memuat jadwal ujian');
}

export async function createSchedule(sch: Partial<ExamSchedule>): Promise<ExamSchedule> {
  const res = await fetch('/api/schedules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sch),
  });
  const data = await parseApiJson<ExamSchedule>(res, 'Gagal membuat jadwal ujian');
  if (data?.id) {
    upsertCloudMirrorRecord('schedules', data);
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
  let data: ExamSchedule;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().schedules.find(s => s.id === id);
    if (!existing) throw new Error('Jadwal ujian tidak ditemukan');
    data = { ...existing, ...sch, id };
  } else {
    data = await parseApiJson<ExamSchedule>(res, 'Gagal memperbarui jadwal ujian');
  }
  if (data?.id) {
    upsertCloudMirrorRecord('schedules', data);
    await commitCloudMutationOnline({ upserts: [{ collection: 'schedules', record: data }] });
  }
  return data;
}

export async function deleteSchedule(id: string) {
  const res = await fetch(`/api/schedules/${id}`, { method: 'DELETE' });
  const data = await parseApiJson<any>(res, 'Gagal menghapus jadwal ujian');
  deleteCloudMirrorRecord('schedules', id);
  if (data?.success || shouldUseCloudMirrorForReads()) {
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
  const data = await parseApiJson<any>(res, 'Gagal memulai ujian');
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  return parseApiJson(res, 'Gagal mengirim heartbeat sesi');
}

export async function saveExamAnswer(sessionId: string, questionId: string, answer: any, isDoubtful = false) {
  const res = await fetch('/api/exam/save-answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, questionId, answer, isDoubtful }),
  });
  const data = await parseApiJson<any>(res, 'Gagal menyimpan jawaban');
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  const data = await parseApiJson<any>(res, 'Gagal sinkronisasi data ujian ke database');
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
    notifyCloudMutation({ upserts: [{ collection: 'sessions', record: data.session }] });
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
  const data = await parseApiJson<any>(res, 'Gagal merekam pelanggaran');
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  const data = await parseApiJson<any>(res, 'Gagal mengirim ujian');
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return computeCloudMirrorScoreRecap(studentId);
  }
  const res = await fetch(`/api/student/score-recap?studentId=${encodeURIComponent(studentId)}`);
  if (!res.ok && res.status === 404 && getCloudMirrorSnapshot().students.some(s => s.id === studentId)) {
    return computeCloudMirrorScoreRecap(studentId);
  }
  return parseApiJson<StudentScoreRecapResponse>(res, 'Gagal memuat rekap nilai siswa');
}

export async function fetchProctorSessions(scheduleId?: string, roomName?: string): Promise<StudentExamSession[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    let list = getCloudMirrorSnapshot().sessions;
    if (scheduleId && scheduleId !== 'ALL') {
      list = list.filter(s => s.scheduleId === scheduleId);
    }
    if (roomName && roomName !== 'Semua Ruangan' && roomName !== 'ALL') {
      list = list.filter(s => s.roomName === roomName);
    }
    return list;
  }
  const params = new URLSearchParams();
  if (scheduleId) params.append('scheduleId', scheduleId);
  if (roomName) params.append('roomName', roomName);
  const res = await fetch(`/api/proctor/sessions?${params.toString()}`);
  return parseApiArrayJson<StudentExamSession>(res, 'Gagal memuat sesi ujian peserta');
}

export async function resetStudentSession(sessionId: string, proctorName: string, reason: string) {
  const res = await fetch('/api/proctor/reset-student', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, proctorName, reason }),
  });
  let data: any;
  if (!res.ok && res.status === 400 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().sessions.find(s => s.id === sessionId);
    if (existing) {
      const unlocked: StudentExamSession = {
        ...existing,
        status: 'IN_PROGRESS',
        unlockLog: [
          ...(existing.unlockLog || []),
          { unlockedAt: Date.now(), unlockedBy: proctorName, reason },
        ],
      };
      data = { success: true, session: unlocked };
    } else {
      data = await parseApiJson(res, 'Gagal membuka kunci siswa');
    }
  } else {
    data = await parseApiJson(res, 'Gagal membuka kunci siswa');
  }

  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  const data = await parseApiJson<{ success: boolean; schedule: ExamSchedule }>(
    res,
    'Gagal mengaktifkan jadwal ujian'
  );
  if (data?.schedule) {
    upsertCloudMirrorRecord('schedules', data.schedule);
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
  const data = await parseApiJson<{ success: boolean; session: StudentExamSession }>(
    res,
    'Gagal menyelesaikan paksa sesi ujian'
  );
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  let data: any;
  if (!res.ok && res.status === 404 && shouldUseCloudMirrorForReads()) {
    const existing = getCloudMirrorSnapshot().sessions.find(s => s.id === sessionId);
    if (!existing) {
      data = await parseApiJson<any>(res, 'Gagal mereset pengerjaan ujian dari awal');
    } else {
      data = {
        success: true,
        sessionId,
        studentId: existing.studentId,
        scheduleId: existing.scheduleId,
        studentName: existing.studentName || 'Peserta Ujian',
        roomName: existing.roomName || '-',
        resetAt: Date.now(),
        reason: reason || 'Reset oleh Administrator CBT',
      };
    }
  } else {
    data = await parseApiJson<any>(res, 'Gagal mereset pengerjaan ujian dari awal');
  }
  deleteCloudMirrorRecord('sessions', sessionId);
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
  const data = await parseApiJson<any>(res, 'Gagal mengirim pesan pengumuman');
  if (data?.broadcast?.id) {
    upsertCloudMirrorRecord('broadcasts', data.broadcast);
    await commitCloudMutationOnline({
      upserts: [{ collection: 'broadcasts', record: data.broadcast as BroadcastMessage }],
    });
  }
  return data;
}

export async function fetchBroadcastMessages(roomName?: string): Promise<Array<BroadcastMessage & { sender?: string; timestamp?: number }>> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    let list = getCloudMirrorSnapshot().broadcasts;
    if (roomName && roomName !== 'Semua Ruangan') {
      list = list.filter(b => b.roomName === roomName || b.roomName === 'Semua Ruangan');
    }
    return list.map(b => ({
      ...b,
      sender: b.senderName || 'Pengawas Ruangan',
      timestamp: b.sentAt,
    }));
  }
  const url = roomName ? `/api/proctor/broadcasts?roomName=${encodeURIComponent(roomName)}` : '/api/proctor/broadcasts';
  const res = await fetch(url);
  return parseApiArrayJson(res, 'Gagal memuat pesan pengumuman');
}

export async function analyzeAIProctorSnapshot(sessionId: string, imageBase64: string) {
  const res = await fetch('/api/ai-proctor/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, imageBase64 }),
  });
  return parseApiJson(res, 'Gagal menganalisis snapshot proctoring AI');
}

export async function fetchItemAnalysis(scheduleId: string): Promise<ItemAnalysisData[]> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return computeCloudMirrorItemAnalysis(scheduleId);
  }
  const res = await fetch(`/api/analysis/items?scheduleId=${encodeURIComponent(scheduleId)}`);
  return parseApiArrayJson<ItemAnalysisData>(res, 'Gagal memuat analisis butir soal');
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
  const data = await parseApiJson<any>(res, 'Gagal menyimpan nilai esai');
  if (data?.session) {
    upsertCloudMirrorRecord('sessions', data.session);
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
  return parseApiJson<ServerHealthStats>(res, 'Gagal memuat status kesehatan server');
}

// ==========================================
// DATABASE MANAGEMENT API HELPERS
// ==========================================

export async function fetchDatabaseConfig(): Promise<{
  config: DatabaseConnectionConfig;
  health: ServerHealthStats;
  isServerless?: boolean;
  timestamp: string;
}> {
  try {
    const res = await fetch('/api/db/config');
    if (!res.ok) throw new Error('Gagal mengambil data konfigurasi database');
    const parsed = await tryParseJsonResponse<any>(res);
    if (!parsed) throw new Error('Non-JSON response');
    if (parsed.isServerless) {
      setServerlessRuntimeFlag(true);
    }
    return parsed;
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
      headers: { 'Content-Type': 'application/json', ...getStaffAuthHeaders() },
      body: JSON.stringify(config),
    });
    const parsed = await tryParseJsonResponse<any>(res);
    if (!res.ok) {
      if (mergedFallback.engine === 'supabase_postgres') {
        applySnapshotToCloudMirror({ dbConfig: mergedFallback });
        updateCloudSyncEngine('supabase_postgres');
        await commitCloudMutationOnline({
          upserts: [{ collection: 'cbt_configs', record: { id: 'database', configType: 'database', payload: mergedFallback } }],
        });
        return { success: true, config: mergedFallback };
      }
      throw new Error(parsed?.error || 'Gagal menyimpan konfigurasi database');
    }
    const data = parsed || { success: true, config: mergedFallback };
    if (data?.config) {
      applySnapshotToCloudMirror({ dbConfig: data.config });
      updateCloudSyncEngine(data.config.engine);
      await commitCloudMutationOnline({
        upserts: [{ collection: 'cbt_configs', record: { id: 'database', configType: 'database', payload: data.config } }],
      });
    }
    return data;
  } catch (err) {
    if (mergedFallback.engine === 'supabase_postgres') {
      applySnapshotToCloudMirror({ dbConfig: mergedFallback });
      updateCloudSyncEngine('supabase_postgres');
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
  return parseApiJson(res, 'Uji koneksi database gagal');
}

export function getDatabaseBackupUrl(): string {
  return '/api/db/backup';
}

const BACKUP_ARRAY_SCOPES = [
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

export async function fetchFullDatabaseBackup(onlyScopes?: string[]): Promise<any> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads() && (!onlyScopes || onlyScopes.length === 0)) {
    return buildCloudMirrorBackupPayload();
  }

  // Use scoped + paginated backup fetches so Vercel 4.5 MB limit is never exceeded
  const scopeSet = onlyScopes ? new Set(onlyScopes) : null;
  const needMeta = !scopeSet || scopeSet.has('config') || scopeSet.has('schoolProfile') || scopeSet.has('dbConfig');

  const combinedData: Record<string, any> = {};
  let summary: Record<string, any> = {};
  let appName = 'CBT Asesmen Siswa SMP Negeri 2 Situraja';
  let schoolName = 'SMP Negeri 2 Situraja';
  let backupVersion = '2.5.0';
  let exportedAt = new Date().toISOString();

  if (needMeta) {
    const metaRes = await fetch('/api/db/backup?scope=meta');
    const metaPayload = await parseApiJson<any>(metaRes, 'Gagal mengambil metadata snapshot CBT dari server');
    if (metaPayload?.appName) appName = metaPayload.appName;
    if (metaPayload?.schoolName) schoolName = metaPayload.schoolName;
    if (metaPayload?.backupVersion) backupVersion = metaPayload.backupVersion;
    if (metaPayload?.exportedAt) exportedAt = metaPayload.exportedAt;
    if (metaPayload?.summary) summary = metaPayload.summary;
    const mData = metaPayload?.data || {};
    if (mData.config) combinedData.config = mData.config;
    if (mData.schoolProfile) combinedData.schoolProfile = mData.schoolProfile;
    if (mData.dbConfig) combinedData.dbConfig = mData.dbConfig;
  }

  const targetArrayScopes = BACKUP_ARRAY_SCOPES.filter(s => !scopeSet || scopeSet.has(s));
  for (const scope of targetArrayScopes) {
    const collected: any[] = [];
    let offset = 0;
    let pageLimit = scope === 'questions' || scope === 'students' ? 60 : 200;
    let hasMore = true;

    while (hasMore) {
      const qs = new URLSearchParams({
        scope,
        offset: String(offset),
        limit: String(pageLimit),
      });
      const res = await fetch(`/api/db/backup?${qs.toString()}`);
      if (res.status === 413 && pageLimit > 10) {
        pageLimit = Math.max(10, Math.floor(pageLimit / 3));
        continue;
      }
      const part = await parseApiJson<any>(res, `Gagal mengambil data ${scope} dari server`);
      if (part?.summary) summary = part.summary;
      const chunkList = Array.isArray(part?.data?.[scope]) ? part.data[scope] : [];
      collected.push(...chunkList);
      hasMore = Boolean(part?.hasMore) && chunkList.length > 0;
      offset += chunkList.length;
    }

    combinedData[scope] = collected;
  }

  return {
    appName,
    schoolName,
    backupVersion,
    exportedAt,
    summary,
    data: combinedData,
  };
}

function splitBackupIntoChunks(
  rawData: Record<string, any>,
  maxBytes = SAFE_VERCEL_CHUNK_BYTES
): Array<{ data: Record<string, any>; appendCollections: string[] }> {
  const chunks: Array<{ data: Record<string, any>; appendCollections: string[] }> = [];

  // 1. Metadata objects (config, schoolProfile, dbConfig) - split if large logos present
  const metaKeys = ['config', 'schoolProfile', 'dbConfig'] as const;
  let currentMeta: Record<string, any> = {};
  for (const key of metaKeys) {
    if (rawData[key] === undefined) continue;
    const candidate = { ...currentMeta, [key]: rawData[key] };
    if (Object.keys(currentMeta).length > 0 && estimateJsonByteSize(candidate) > maxBytes) {
      chunks.push({ data: currentMeta, appendCollections: [] });
      currentMeta = { [key]: rawData[key] };
    } else {
      currentMeta = candidate;
    }
  }
  if (Object.keys(currentMeta).length > 0) {
    chunks.push({ data: currentMeta, appendCollections: [] });
  }

  // 2. Array collections - slice each large array into byte-budgeted batches
  for (const col of BACKUP_ARRAY_SCOPES) {
    const list = rawData[col];
    if (!Array.isArray(list)) continue;
    if (list.length === 0) {
      chunks.push({ data: { [col]: [] }, appendCollections: [] });
      continue;
    }
    const maxItems = col === 'questions' || col === 'students' ? 80 : 200;
    const batches = chunkArrayByBytes(list, maxBytes, maxItems);
    batches.forEach((batch, idx) => {
      chunks.push({
        data: { [col]: batch },
        appendCollections: idx > 0 ? [col] : [],
      });
    });
  }

  return chunks;
}

export async function restoreDatabaseFromBackup(payload: any, syncToCloud = true): Promise<{
  success: boolean;
  message: string;
  restoredSummary: any;
}> {
  const rawData = payload?.data ? payload.data : payload;
  if (!rawData || typeof rawData !== 'object') {
    throw new Error('Payload file backup kosong atau tidak valid');
  }

  // Update local browser Cloud Mirror immediately so serverless UI always reflects full restored DB
  applySnapshotToCloudMirror(rawData, { replaceAll: true });

  const chunks = splitBackupIntoChunks(rawData, SAFE_VERCEL_CHUNK_BYTES);
  let lastResult: any = {
    success: true,
    message: 'Restore database berhasil! Seluruh data master, bank soal, dan hasil asesmen telah dipulihkan.',
    restoredSummary: buildCloudMirrorBackupPayload().summary,
  };

  for (const chunk of chunks) {
    const res = await fetch('/api/db/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chunked: true,
        appendCollections: chunk.appendCollections,
        data: chunk.data,
      }),
    });
    lastResult = await parseApiJson<any>(res, 'Gagal memulihkan database dari backup');
  }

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
  return lastResult;
}

export async function mergeCloudDataToLocal(payload: {
  data?: Record<string, any>;
  replacedCollections?: string[];
  upsertCollections?: string[];
}): Promise<{ success: boolean; updatedKeys: string[] }> {
  const rawData = payload?.data || {};
  const replacedSet = new Set(payload?.replacedCollections || []);
  const upsertSet = new Set(payload?.upsertCollections || []);

  // Always update persistent IndexedDB Cloud Mirror first (zero payload limit)
  applySnapshotToCloudMirror(rawData, {
    replacedCollections: payload?.replacedCollections,
    upsertCollections: payload?.upsertCollections,
  });

  const chunks = splitBackupIntoChunks(rawData, SAFE_VERCEL_CHUNK_BYTES);
  const updatedKeySet = new Set<string>();

  for (const chunk of chunks) {
    const chunkCols = Object.keys(chunk.data);
    const chunkReplaced = chunkCols.filter(c => replacedSet.has(c) && !chunk.appendCollections.includes(c));
    const chunkUpsert = Array.from(
      new Set([
        ...chunkCols.filter(c => upsertSet.has(c)),
        ...chunk.appendCollections,
      ])
    );

    const res = await fetch('/api/db/sync-merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: chunk.data,
        replacedCollections: chunkReplaced,
        upsertCollections: chunkUpsert,
        appendCollections: chunk.appendCollections,
      }),
    });
    const part = await parseApiJson<{ success: boolean; updatedKeys: string[] }>(
      res,
      'Gagal menggabungkan data cloud'
    );
    if (Array.isArray(part?.updatedKeys)) {
      part.updatedKeys.forEach(k => updatedKeySet.add(k));
    }
  }

  return {
    success: true,
    updatedKeys: Array.from(updatedKeySet),
  };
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
  const data = await parseApiJson<{
    success: boolean;
    message: string;
    summary: Record<string, number>;
    deletedIds?: Record<string, string[]>;
  }>(res, 'Gagal mereset database');

  if (mode === 'exam_sessions') {
    clearCloudMirrorCollection('sessions');
  } else if (mode === 'full_reset') {
    clearCloudMirrorCollection('students');
    clearCloudMirrorCollection('questions');
    clearCloudMirrorCollection('schedules');
    clearCloudMirrorCollection('sessions');
  } else if (mode === 'seed_sample') {
    try {
      const fresh = await fetchFullDatabaseBackup();
      if (fresh?.data) applySnapshotToCloudMirror(fresh.data, { replaceAll: true });
    } catch {}
  }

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
  return parseApiJson<AdminCredentialsSummary>(res, 'Gagal memuat informasi akun administrator');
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
    headers: { 'Content-Type': 'application/json', ...getStaffAuthHeaders() },
    body: JSON.stringify(payload),
  });
  const data = await parseApiJson<{ success: boolean; account: AdminCredentialsSummary }>(
    res,
    'Gagal memperbarui kredensial administrator'
  );
  await commitCloudMutationOnline({ scopes: ['staff_access'] });
  return data;
}

export interface SupabaseServerStatusResponse {
  configured: boolean;
  url: string;
  projectRef: string;
  hasServiceRoleKey: boolean;
  hasAnonKey: boolean;
  connected: boolean;
  latencyMs: number;
  error?: string;
  needsSchemaSetup?: boolean;
  needsGrantFix?: boolean;
  hydrated?: boolean;
  hydrationError?: string | null;
  counts?: Record<string, number>;
  githubConfigured?: boolean;
  githubRepo?: string;
  githubBranch?: string;
  githubSnapshotPath?: string;
}

export interface SupabaseMigrationReport {
  sourceLabel: string;
  migratedAt: string;
  latencyMs: number;
  checksumBefore: string;
  checksumAfter: string;
  integrityVerified: boolean;
  rowCounts: Array<{
    table: string;
    expected: number;
    actual: number;
    match: boolean;
  }>;
  warnings: string[];
}

export async function fetchSupabaseStatus(): Promise<SupabaseServerStatusResponse> {
  const res = await fetch('/api/supabase/status');
  return parseApiJson<SupabaseServerStatusResponse>(res, 'Gagal memeriksa status server Supabase');
}

export async function fetchSupabaseSchemaSql(): Promise<{
  success: boolean;
  filename: string;
  sql: string;
  grantSql?: string;
}> {
  const res = await fetch('/api/supabase/schema-sql');
  return parseApiJson(res, 'Gagal memuat skema SQL Supabase');
}

export async function migrateLocalDbToSupabase(pruneMissing = false): Promise<{
  success: boolean;
  report: SupabaseMigrationReport;
}> {
  const res = await fetch('/api/supabase/migrate-local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getStaffAuthHeaders() },
    body: JSON.stringify({ pruneMissing }),
  });
  return parseApiJson(res, 'Gagal memigrasikan database lokal ke Supabase');
}

export async function migrateFirestoreToSupabase(payload: {
  mode: 'rest' | 'json';
  firestoreToken?: string;
  projectId?: string;
  databaseId?: string;
  rawJson?: any;
  pruneMissing?: boolean;
}): Promise<{
  success: boolean;
  report: SupabaseMigrationReport;
}> {
  const res = await fetch('/api/supabase/migrate-firestore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getStaffAuthHeaders() },
    body: JSON.stringify(payload),
  });
  return parseApiJson(res, 'Gagal memigrasikan data Firestore ke Supabase');
}

export async function pullSupabaseToServer(): Promise<{
  success: boolean;
  counts: Record<string, number>;
}> {
  const res = await fetch('/api/supabase/pull', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getStaffAuthHeaders() },
    body: JSON.stringify({}),
  });
  return parseApiJson(res, 'Gagal menarik snapshot terbaru dari Supabase');
}

export async function fetchGitHubSnapshotStatus(): Promise<{
  github: {
    configured: boolean;
    repo: string;
    branch: string;
    path: string;
  };
  summary: Record<string, any>;
  exportedAt: string;
}> {
  const res = await fetch('/api/github/snapshot');
  return parseApiJson(res, 'Gagal memuat status snapshot GitHub');
}

export async function syncGitHubSnapshot(action: 'push' | 'pull'): Promise<any> {
  const res = await fetch('/api/github/snapshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getStaffAuthHeaders() },
    body: JSON.stringify({ action }),
  });
  return parseApiJson(res, `Gagal menjalankan sinkronisasi snapshot GitHub (${action})`);
}

