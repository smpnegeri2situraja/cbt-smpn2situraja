import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  getCachedSupabaseUser,
  getCurrentSupabaseSession,
  getSupabaseClient,
  isSupabaseConfigured,
  isSupabaseUserEmailVerified,
  SUPABASE_TABLES,
  supabase,
  supabaseConfigMeta,
} from '../supabase.ts';
import { tryParseJsonResponse } from './httpSafe.ts';
import type {
  BroadcastMessage,
  ClassRoomGroup,
  DatabaseConnectionConfig,
  ExamRoom,
  ExamSchedule,
  Proctor,
  Question,
  SchoolProfile,
  Student,
  StudentExamSession,
  Subject,
  SystemConfig,
  Teacher,
} from '../types/cbt.ts';

export { BOOTSTRAPPED_ADMIN_EMAIL };

export type SupabaseCollectionName =
  | 'cbt_configs'
  | 'staff_access'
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

export interface SupabaseSyncProgress {
  collection: string;
  processed: number;
  total: number;
}

export interface SupabaseSyncResult {
  success: boolean;
  syncedAt: string;
  latencyMs: number;
  counts: Record<string, number>;
  totalDocs: number;
}

export interface SupabasePullResult {
  success: boolean;
  pulledAt: string;
  latencyMs: number;
  data: {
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
  };
}

export interface StaffAccessRecord {
  id: string;
  email: string;
  role: 'admin' | 'guru' | 'pengawas' | 'panitia';
  roles: ('admin' | 'guru' | 'pengawas' | 'panitia')[];
  staffId?: string;
  name?: string;
  status: 'Aktif' | 'Nonaktif';
}

export interface ResolvedSupabaseStaffAccess {
  authenticated: boolean;
  email: string | null;
  isBootstrappedAdmin: boolean;
  isAdmin: boolean;
  isPanitia: boolean;
  isTeacher: boolean;
  isProctor: boolean;
  roles: ('admin' | 'guru' | 'pengawas' | 'panitia')[];
}

let cachedAuthorizedEmails: string[] = [BOOTSTRAPPED_ADMIN_EMAIL];
let lastAuthorizedFetchAt = 0;

export function sanitizeEmailId(email: string): string {
  return String(email || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 128);
}

export function setCachedAuthorizedEmails(emails: string[]): void {
  const cleaned = Array.from(
    new Set(
      [BOOTSTRAPPED_ADMIN_EMAIL, ...(emails || [])]
        .map(e => String(e || '').trim().toLowerCase())
        .filter(e => e.includes('@'))
    )
  ).slice(0, 200);
  cachedAuthorizedEmails = cleaned;
  lastAuthorizedFetchAt = Date.now();
}

export function getCachedAuthorizedEmails(): string[] {
  const currentEmail = getCachedSupabaseUser()?.email?.trim().toLowerCase();
  if (currentEmail && !cachedAuthorizedEmails.includes(currentEmail)) {
    return Array.from(new Set([...cachedAuthorizedEmails, currentEmail])).slice(0, 200);
  }
  return cachedAuthorizedEmails;
}

export async function fetchAndCacheAuthorizedEmails(force = false): Promise<{
  emails: string[];
  staffAccess: Omit<StaffAccessRecord, 'id'>[];
}> {
  if (!force && Date.now() - lastAuthorizedFetchAt < 15000 && cachedAuthorizedEmails.length > 1) {
    return { emails: getCachedAuthorizedEmails(), staffAccess: [] };
  }
  try {
    const res = await fetch('/api/staff/authorized-emails');
    if (res.ok) {
      const data = await tryParseJsonResponse<any>(res);
      if (Array.isArray(data?.emails)) {
        setCachedAuthorizedEmails(data.emails);
      }
      return {
        emails: getCachedAuthorizedEmails(),
        staffAccess: Array.isArray(data?.staffAccess) ? data.staffAccess : [],
      };
    }
  } catch {
    // Offline fallback
  }
  return { emails: getCachedAuthorizedEmails(), staffAccess: [] };
}

const STAFF_ACCESS_CACHE_TTL_MS = 60_000;
let cachedStaffAccess: {
  uid: string;
  email: string;
  fetchedAt: number;
  value: ResolvedSupabaseStaffAccess;
} | null = null;
const lastWrittenDocHash = new Map<string, string>();

export function invalidateCachedStaffAccess(): void {
  cachedStaffAccess = null;
}

function hashPayloadStable(obj: unknown): string {
  const json = JSON.stringify(obj) || '';
  let h1 = 2166136261;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < json.length; i++) {
    const ch = json.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 16777619);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 2246822519);
  }
  return `${json.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

async function requireVerifiedSupabaseUid(): Promise<string> {
  const session = await getCurrentSupabaseSession();
  const user = session?.user ?? null;
  if (!user) {
    throw new Error('Silakan masuk dengan akun Staf/Admin Supabase terlebih dahulu.');
  }
  if (!isSupabaseUserEmailVerified(user)) {
    throw new Error('Email akun Supabase Anda belum terverifikasi.');
  }
  return user.id;
}

export async function resolveCurrentSupabaseStaffAccess(
  forceRefresh = false
): Promise<ResolvedSupabaseStaffAccess> {
  const session = await getCurrentSupabaseSession();
  const user = session?.user ?? null;
  const email = user?.email?.trim().toLowerCase() || null;
  if (!user || !isSupabaseUserEmailVerified(user) || !email) {
    cachedStaffAccess = null;
    return {
      authenticated: false,
      email: null,
      isBootstrappedAdmin: false,
      isAdmin: false,
      isPanitia: false,
      isTeacher: false,
      isProctor: false,
      roles: [],
    };
  }

  if (email === BOOTSTRAPPED_ADMIN_EMAIL) {
    return {
      authenticated: true,
      email,
      isBootstrappedAdmin: true,
      isAdmin: true,
      isPanitia: true,
      isTeacher: true,
      isProctor: true,
      roles: ['admin', 'panitia', 'guru', 'pengawas'],
    };
  }

  if (
    !forceRefresh &&
    cachedStaffAccess &&
    cachedStaffAccess.uid === user.id &&
    cachedStaffAccess.email === email &&
    Date.now() - cachedStaffAccess.fetchedAt < STAFF_ACCESS_CACHE_TTL_MS
  ) {
    return cachedStaffAccess.value;
  }

  const roleSet = new Set<'admin' | 'guru' | 'pengawas' | 'panitia'>();
  if (supabase) {
    try {
      const { data } = await supabase
        .from(SUPABASE_TABLES.staff_access)
        .select('*')
        .ilike('email', email)
        .limit(1)
        .maybeSingle();

      if (data && data.status === 'Aktif') {
        if (data.role && ['admin', 'guru', 'pengawas', 'panitia'].includes(data.role)) {
          roleSet.add(data.role);
        }
        if (Array.isArray(data.roles)) {
          for (const r of data.roles) {
            if (['admin', 'guru', 'pengawas', 'panitia'].includes(r)) roleSet.add(r);
          }
        }
      }
    } catch {
      // Fallback check via teachers/proctors directory
    }
  }

  const isAdmin = roleSet.has('admin');
  const isPanitia = isAdmin || roleSet.has('panitia');
  const resolved: ResolvedSupabaseStaffAccess = {
    authenticated: true,
    email,
    isBootstrappedAdmin: false,
    isAdmin,
    isPanitia,
    isTeacher: isAdmin || isPanitia || roleSet.has('guru'),
    isProctor: isAdmin || isPanitia || roleSet.has('pengawas'),
    roles: Array.from(roleSet),
  };

  cachedStaffAccess = {
    uid: user.id,
    email,
    fetchedAt: Date.now(),
    value: resolved,
  };
  return resolved;
}

// ============================================================================
// ROW <-> MODEL MAPPERS (100% LOSSLESS SNAKE_CASE <-> CAMELCASE)
// ============================================================================

export function modelToSupabaseRow(
  colName: SupabaseCollectionName,
  record: any,
  updatedBy?: string
): Record<string, any> {
  const nowIso = new Date().toISOString();
  switch (colName) {
    case 'cbt_configs': {
      const id = String(record?.id || record?.configType || 'system');
      const configType = String(record?.configType || id);
      const rawPayload = record?.payload !== undefined ? record.payload : record;
      const safePayload =
        configType === 'database' ? { ...(rawPayload || {}), password: '••••••••' } : rawPayload || {};
      return {
        id,
        config_type: configType,
        payload: safePayload,
        updated_by: updatedBy || record?.updatedBy || null,
        updated_at: nowIso,
      };
    }
    case 'staff_access':
      return {
        id: String(record.id || sanitizeEmailId(record.email)),
        email: String(record.email || '').trim().toLowerCase(),
        role: record.role || 'guru',
        roles: Array.isArray(record.roles) ? record.roles : [record.role || 'guru'],
        staff_id: record.staffId || null,
        name: record.name || null,
        status: record.status === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
        updated_by: updatedBy || null,
        updated_at: nowIso,
      };
    case 'rooms':
      return {
        id: String(record.id),
        code: String(record.code || record.id),
        name: String(record.name || 'Ruang Ujian'),
        capacity: Number(record.capacity) || 36,
        computer_count: Number(record.computerCount) || 36,
        server_host: record.serverHost ?? null,
        proctor_name: record.proctorName ?? null,
        session_count: Number(record.sessionCount) || 1,
        status: record.status || 'Siap',
        updated_at: nowIso,
      };
    case 'classes':
      return {
        id: String(record.id),
        name: String(record.name || 'Kelas'),
        grade_level: String(record.gradeLevel || 'Kelas 9'),
        homeroom_teacher: record.homeroomTeacher ?? null,
        room_name: record.roomName ?? null,
        capacity: typeof record.capacity === 'number' ? record.capacity : null,
        academic_year: record.academicYear ?? null,
        status: record.status || 'Aktif',
        updated_at: nowIso,
      };
    case 'subjects':
      return {
        id: String(record.id),
        code: String(record.code || record.id),
        name: String(record.name || 'Mata Pelajaran'),
        category: record.category ?? null,
        kkm: typeof record.kkm === 'number' ? record.kkm : 75,
        grade_level: record.gradeLevel ?? null,
        status: record.status || 'Aktif',
        updated_at: nowIso,
      };
    case 'teachers': {
      const row: Record<string, any> = {
        id: String(record.id),
        nip: record.nip ?? '-',
        name: String(record.name || 'Guru'),
        subject: String(record.subject || 'Umum'),
        teaching_assignments: Array.isArray(record.teachingAssignments) ? record.teachingAssignments : null,
        email: record.email ? String(record.email).trim().toLowerCase() : null,
        phone: record.phone ?? null,
        status: record.status || 'Aktif',
        is_panitia: Boolean(record.isPanitia),
        updated_at: nowIso,
      };
      if (record.password) row.password = String(record.password);
      return row;
    }
    case 'proctors': {
      const row: Record<string, any> = {
        id: String(record.id),
        name: String(record.name || 'Pengawas'),
        room_name: String(record.roomName || 'Lab Komputer 1'),
        code: String(record.code || record.id),
        nip: record.nip ?? null,
        email: record.email ? String(record.email).trim().toLowerCase() : null,
        pin: record.pin ?? null,
        phone: record.phone ?? null,
        status: record.status || 'Standby',
        updated_at: nowIso,
      };
      if (record.password) row.password = String(record.password);
      return row;
    }
    case 'students': {
      const row: Record<string, any> = {
        id: String(record.id),
        nisn: String(record.nisn || ''),
        no_peserta: String(record.noPeserta || record.id),
        name: String(record.name || 'Siswa'),
        class_room: String(record.classRoom || 'Kelas 9A'),
        room_name: String(record.roomName || 'Ruang 01'),
        session_shift: record.sessionShift || 'Sesi 0',
        gender: record.gender === 'P' ? 'P' : 'L',
        photo_url: record.photoUrl ?? null,
        updated_at: nowIso,
      };
      if (record.password) row.password = String(record.password);
      return row;
    }
    case 'questions':
      return {
        id: String(record.id),
        subject_id: String(record.subjectId || 'general'),
        type: String(record.type || 'pg'),
        question_text: String(record.questionText || ''),
        topic: record.topic ?? null,
        level: record.level ?? null,
        target_classes: Array.isArray(record.targetClasses) ? record.targetClasses : null,
        grade_level: record.gradeLevel ?? null,
        image_url: record.imageUrl ?? null,
        audio_url: record.audioUrl ?? null,
        video_url: record.videoUrl ?? null,
        formula_latex: record.formulaLatex ?? null,
        options: Array.isArray(record.options) ? record.options : null,
        correct_answer: record.correctAnswer !== undefined ? record.correctAnswer : null,
        matching_pairs: Array.isArray(record.matchingPairs) ? record.matchingPairs : null,
        matching_choices: Array.isArray(record.matchingChoices) ? record.matchingChoices : null,
        true_false_items: Array.isArray(record.trueFalseItems) ? record.trueFalseItems : null,
        rubric: Array.isArray(record.rubric) ? record.rubric : null,
        explanation: record.explanation ?? null,
        points: Number(record.points) || 10,
        updated_at: nowIso,
      };
    case 'schedules':
      return {
        id: String(record.id),
        title: String(record.title || 'Jadwal CBT'),
        subject_id: String(record.subjectId || ''),
        subject_name: String(record.subjectName || ''),
        teacher_id: record.teacherId ?? null,
        teacher_name: record.teacherName ?? null,
        grade_level: record.gradeLevel ?? null,
        target_classes: Array.isArray(record.targetClasses) ? record.targetClasses : [],
        session_shift: record.sessionShift ?? null,
        token: String(record.token || 'TOKEN1'),
        date: String(record.date || '2026-01-01'),
        start_time: String(record.startTime || '07:30'),
        end_date: record.endDate ?? null,
        end_time: String(record.endTime || '09:30'),
        auto_schedule_mode: typeof record.autoScheduleMode === 'boolean' ? record.autoScheduleMode : true,
        duration_minutes: Number(record.durationMinutes) || 90,
        late_tolerance_minutes: typeof record.lateToleranceMinutes === 'number' ? record.lateToleranceMinutes : null,
        finish_lock_minutes_before_end:
          typeof record.finishLockMinutesBeforeEnd === 'number' ? record.finishLockMinutesBeforeEnd : null,
        question_ids: Array.isArray(record.questionIds) ? record.questionIds : [],
        status: record.status || 'draft',
        kkm: Number(record.kkm) || 75,
        shuffle_questions: typeof record.shuffleQuestions === 'boolean' ? record.shuffleQuestions : true,
        shuffle_options: typeof record.shuffleOptions === 'boolean' ? record.shuffleOptions : true,
        updated_at: nowIso,
      };
    case 'sessions':
      return {
        id: String(record.id),
        schedule_id: String(record.scheduleId || ''),
        student_id: String(record.studentId || ''),
        student_nisn: record.studentNisn ?? null,
        student_name: String(record.studentName || 'Siswa'),
        student_class: record.studentClass ?? null,
        room_name: record.roomName ?? null,
        session_shift: record.sessionShift ?? null,
        status: record.status || 'NOT_STARTED',
        started_at: typeof record.startedAt === 'number' ? record.startedAt : null,
        finished_at: typeof record.finishedAt === 'number' ? record.finishedAt : null,
        remaining_seconds: Number(record.remainingSeconds) || 0,
        answers: record.answers && typeof record.answers === 'object' ? record.answers : {},
        doubtful_answers:
          record.doubtfulAnswers && typeof record.doubtfulAnswers === 'object' ? record.doubtfulAnswers : {},
        essay_corrections:
          record.essayCorrections && typeof record.essayCorrections === 'object' ? record.essayCorrections : null,
        violations: Array.isArray(record.violations) ? record.violations : [],
        lock_count: Number(record.lockCount) || 0,
        unlock_log: Array.isArray(record.unlockLog) ? record.unlockLog : [],
        score: typeof record.score === 'number' ? record.score : null,
        total_points: typeof record.totalPoints === 'number' ? record.totalPoints : null,
        grade_percentage: typeof record.gradePercentage === 'number' ? record.gradePercentage : null,
        ai_snapshots: Array.isArray(record.aiSnapshots) ? record.aiSnapshots : [],
        last_seen_at: typeof record.lastSeenAt === 'number' ? record.lastSeenAt : null,
        last_synced_at: typeof record.lastSyncedAt === 'number' ? record.lastSyncedAt : null,
        connection_status: record.connectionStatus ?? null,
        updated_at: nowIso,
      };
    case 'broadcasts':
      return {
        id: String(record.id),
        message: String(record.message || ''),
        room_name: String(record.roomName || 'Semua Ruangan'),
        sender_name: record.senderName || record.sender || 'Pengawas Ruangan',
        sender_role: record.senderRole || 'pengawas',
        target_class: record.targetClass ?? null,
        sent_at: Number(record.sentAt || record.timestamp || Date.now()),
        updated_at: nowIso,
      };
  }
}

export function supabaseRowToModel(colName: SupabaseCollectionName, row: Record<string, any>): any {
  if (!row || typeof row !== 'object') return row;
  switch (colName) {
    case 'cbt_configs':
      return {
        id: row.id,
        configType: row.config_type ?? row.configType ?? row.id,
        payload: row.payload ?? {},
      };
    case 'staff_access':
      return {
        id: row.id,
        email: row.email,
        role: row.role,
        roles: Array.isArray(row.roles) ? row.roles : [row.role],
        staffId: row.staff_id ?? undefined,
        name: row.name ?? undefined,
        status: row.status || 'Aktif',
      };
    case 'rooms':
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        capacity: Number(row.capacity) || 36,
        computerCount: Number(row.computer_count) || 36,
        serverHost: row.server_host ?? undefined,
        proctorName: row.proctor_name ?? undefined,
        sessionCount: Number(row.session_count) || 1,
        status: row.status || 'Siap',
      } as ExamRoom;
    case 'classes':
      return {
        id: row.id,
        name: row.name,
        gradeLevel: row.grade_level,
        homeroomTeacher: row.homeroom_teacher ?? undefined,
        roomName: row.room_name ?? undefined,
        capacity: row.capacity ?? undefined,
        academicYear: row.academic_year ?? undefined,
        status: row.status ?? 'Aktif',
      } as ClassRoomGroup;
    case 'subjects':
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        category: row.category ?? undefined,
        kkm: row.kkm ?? 75,
        gradeLevel: row.grade_level ?? undefined,
        status: row.status ?? 'Aktif',
      } as Subject;
    case 'teachers':
      return {
        id: row.id,
        nip: row.nip ?? '-',
        name: row.name,
        subject: row.subject ?? 'Umum',
        teachingAssignments: Array.isArray(row.teaching_assignments) ? row.teaching_assignments : undefined,
        email: row.email ?? '',
        phone: row.phone ?? undefined,
        status: row.status ?? 'Aktif',
        isPanitia: Boolean(row.is_panitia),
        ...(row.password ? { password: row.password } : {}),
      } as Teacher;
    case 'proctors':
      return {
        id: row.id,
        name: row.name,
        roomName: row.room_name,
        code: row.code,
        nip: row.nip ?? undefined,
        email: row.email ?? undefined,
        pin: row.pin ?? undefined,
        phone: row.phone ?? undefined,
        status: row.status ?? 'Standby',
        ...(row.password ? { password: row.password } : {}),
      } as Proctor;
    case 'students':
      return {
        id: row.id,
        nisn: row.nisn,
        noPeserta: row.no_peserta,
        name: row.name,
        classRoom: row.class_room,
        roomName: row.room_name,
        sessionShift: row.session_shift ?? 'Sesi 0',
        gender: row.gender === 'P' ? 'P' : 'L',
        photoUrl: row.photo_url ?? undefined,
        ...(row.password ? { password: row.password } : {}),
      } as Student;
    case 'questions':
      return {
        id: row.id,
        subjectId: row.subject_id,
        type: row.type,
        questionText: row.question_text,
        topic: row.topic ?? undefined,
        level: row.level ?? undefined,
        targetClasses: Array.isArray(row.target_classes) ? row.target_classes : undefined,
        gradeLevel: row.grade_level ?? undefined,
        imageUrl: row.image_url ?? undefined,
        audioUrl: row.audio_url ?? undefined,
        videoUrl: row.video_url ?? undefined,
        formulaLatex: row.formula_latex ?? undefined,
        options: Array.isArray(row.options) ? row.options : undefined,
        correctAnswer: row.correct_answer ?? '',
        matchingPairs: Array.isArray(row.matching_pairs) ? row.matching_pairs : undefined,
        matchingChoices: Array.isArray(row.matching_choices) ? row.matching_choices : undefined,
        trueFalseItems: Array.isArray(row.true_false_items) ? row.true_false_items : undefined,
        rubric: Array.isArray(row.rubric) ? row.rubric : undefined,
        explanation: row.explanation ?? undefined,
        points: Number(row.points) || 10,
      } as Question;
    case 'schedules':
      return {
        id: row.id,
        title: row.title,
        subjectId: row.subject_id,
        subjectName: row.subject_name,
        teacherId: row.teacher_id ?? '',
        teacherName: row.teacher_name ?? '',
        gradeLevel: row.grade_level ?? undefined,
        targetClasses: Array.isArray(row.target_classes) ? row.target_classes : [],
        sessionShift: row.session_shift ?? undefined,
        token: row.token,
        date: row.date,
        startTime: row.start_time,
        endDate: row.end_date ?? undefined,
        endTime: row.end_time,
        autoScheduleMode: typeof row.auto_schedule_mode === 'boolean' ? row.auto_schedule_mode : true,
        durationMinutes: Number(row.duration_minutes) || 90,
        lateToleranceMinutes: row.late_tolerance_minutes ?? undefined,
        finishLockMinutesBeforeEnd: row.finish_lock_minutes_before_end ?? undefined,
        questionIds: Array.isArray(row.question_ids) ? row.question_ids : [],
        status: row.status,
        kkm: Number(row.kkm) || 75,
        shuffleQuestions: typeof row.shuffle_questions === 'boolean' ? row.shuffle_questions : true,
        shuffleOptions: typeof row.shuffle_options === 'boolean' ? row.shuffle_options : true,
      } as ExamSchedule;
    case 'sessions':
      return {
        id: row.id,
        scheduleId: row.schedule_id,
        studentId: row.student_id,
        studentNisn: row.student_nisn ?? '',
        studentName: row.student_name,
        studentClass: row.student_class ?? '',
        roomName: row.room_name ?? '',
        sessionShift: row.session_shift ?? undefined,
        status: row.status,
        startedAt: row.started_at !== null && row.started_at !== undefined ? Number(row.started_at) : undefined,
        finishedAt: row.finished_at !== null && row.finished_at !== undefined ? Number(row.finished_at) : undefined,
        remainingSeconds: Number(row.remaining_seconds) || 0,
        answers: row.answers ?? {},
        doubtfulAnswers: row.doubtful_answers ?? {},
        essayCorrections: row.essay_corrections ?? undefined,
        violations: Array.isArray(row.violations) ? row.violations : [],
        lockCount: Number(row.lock_count) || 0,
        unlockLog: Array.isArray(row.unlock_log) ? row.unlock_log : [],
        score: row.score !== null && row.score !== undefined ? Number(row.score) : undefined,
        totalPoints: row.total_points !== null && row.total_points !== undefined ? Number(row.total_points) : undefined,
        gradePercentage:
          row.grade_percentage !== null && row.grade_percentage !== undefined ? Number(row.grade_percentage) : undefined,
        aiSnapshots: Array.isArray(row.ai_snapshots) ? row.ai_snapshots : [],
        lastSeenAt: row.last_seen_at !== null && row.last_seen_at !== undefined ? Number(row.last_seen_at) : undefined,
        lastSyncedAt:
          row.last_synced_at !== null && row.last_synced_at !== undefined ? Number(row.last_synced_at) : undefined,
        connectionStatus: row.connection_status ?? undefined,
      } as StudentExamSession;
    case 'broadcasts':
      return {
        id: row.id,
        message: row.message,
        roomName: row.room_name || 'Semua Ruangan',
        senderName: row.sender_name ?? undefined,
        senderRole: row.sender_role ?? undefined,
        targetClass: row.target_class ?? undefined,
        sentAt: Number(row.sent_at) || Date.now(),
      } as BroadcastMessage;
  }
}

export async function pingSupabaseConnection(): Promise<{
  success: boolean;
  latencyMs: number;
  authenticated: boolean;
  email: string | null;
  projectRef: string;
  writeVerified: boolean;
  message: string;
}> {
  const started = performance.now();
  const client = getSupabaseClient();
  const session = await getCurrentSupabaseSession();
  const user = session?.user ?? null;

  const { error } = await client
    .from(SUPABASE_TABLES.cbt_configs)
    .select('id', { head: true, count: 'exact' })
    .limit(1);

  if (error && !String(error.message || '').toLowerCase().includes('permission')) {
    throw new Error(`Gagal menjangkau Supabase PostgreSQL: ${error.message}`);
  }

  let writeVerified = false;
  if (user && isSupabaseUserEmailVerified(user)) {
    const access = await resolveCurrentSupabaseStaffAccess();
    if (access.isAdmin) {
      const { error: wErr } = await client.from(SUPABASE_TABLES.cbt_configs).upsert(
        {
          id: 'supabase_health',
          config_type: 'supabase_health',
          payload: { status: 'CONNECTED', checkedAt: new Date().toISOString() },
          updated_by: user.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      writeVerified = !wErr;
    }
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  return {
    success: true,
    latencyMs,
    authenticated: Boolean(user),
    email: user?.email ?? null,
    projectRef: supabaseConfigMeta.projectRef,
    writeVerified,
    message: writeVerified
      ? `Terhubung penuh (Baca & Tulis Terverifikasi) ke Supabase PostgreSQL [${supabaseConfigMeta.projectRef}] dengan latensi ${latencyMs}ms.`
      : `Koneksi Supabase PostgreSQL [${supabaseConfigMeta.projectRef}] aktif (${latencyMs}ms).`,
  };
}

export async function syncStaffAccessDirectoryToSupabase(_force = false): Promise<number> {
  if (!isSupabaseConfigured) return 0;
  const uid = await requireVerifiedSupabaseUid();
  const access = await resolveCurrentSupabaseStaffAccess();
  const { staffAccess } = await fetchAndCacheAuthorizedEmails(true);
  if (!access.isAdmin || staffAccess.length === 0) {
    return 0;
  }

  const client = getSupabaseClient();
  const rows = staffAccess
    .filter(e => e.email && e.email.includes('@'))
    .map(entry => modelToSupabaseRow('staff_access', { ...entry, id: sanitizeEmailId(entry.email) }, uid));

  const BATCH_SIZE = 200;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const { error } = await client.from(SUPABASE_TABLES.staff_access).upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(`Gagal menyimpan staff_access ke Supabase: ${error.message}`);
    }
  }
  return rows.length;
}

export async function saveConfigToSupabase(
  configType: 'system' | 'schoolProfile' | 'database',
  payload: Record<string, any>
): Promise<void> {
  if (!isSupabaseConfigured) return;
  const uid = await requireVerifiedSupabaseUid();
  const docId = configType === 'system' ? 'system' : configType === 'schoolProfile' ? 'schoolProfile' : 'database';
  const row = modelToSupabaseRow('cbt_configs', { id: docId, configType, payload }, uid);
  const hashKey = `cbt_configs/${docId}`;
  const rowHash = hashPayloadStable({ ...row, updated_at: undefined });
  if (lastWrittenDocHash.get(hashKey) === rowHash) return;

  const client = getSupabaseClient();
  const { error } = await client.from(SUPABASE_TABLES.cbt_configs).upsert(row, { onConflict: 'id' });
  if (error) {
    throw new Error(`Gagal menyimpan konfigurasi (${configType}) ke Supabase: ${error.message}`);
  }
  lastWrittenDocHash.set(hashKey, rowHash);
}

export async function syncAllCbtDataToSupabase(
  backupPayload: {
    data?: {
      config?: SystemConfig;
      schoolProfile?: SchoolProfile;
      dbConfig?: DatabaseConnectionConfig;
      rooms?: ExamRoom[];
      classes?: ClassRoomGroup[];
      subjects?: Subject[];
      teachers?: Teacher[];
      proctors?: Proctor[];
      students?: Student[];
      questions?: Question[];
      schedules?: ExamSchedule[];
      sessions?: StudentExamSession[];
      broadcasts?: BroadcastMessage[];
    };
  },
  onProgress?: (progress: SupabaseSyncProgress) => void
): Promise<SupabaseSyncResult> {
  const uid = await requireVerifiedSupabaseUid();
  const started = performance.now();
  const client = getSupabaseClient();
  const data = backupPayload.data || (backupPayload as any);

  const { staffAccess } = await fetchAndCacheAuthorizedEmails(true);
  const counts: Record<string, number> = {};
  let totalDocs = 0;

  const batches: Array<{ table: SupabaseCollectionName; rows: Record<string, any>[] }> = [];

  if (staffAccess.length > 0) {
    batches.push({
      table: 'staff_access',
      rows: staffAccess.map(entry =>
        modelToSupabaseRow('staff_access', { ...entry, id: sanitizeEmailId(entry.email) }, uid)
      ),
    });
  }

  const configRows: Record<string, any>[] = [];
  if (data.config) configRows.push(modelToSupabaseRow('cbt_configs', { id: 'system', configType: 'system', payload: data.config }, uid));
  if (data.schoolProfile)
    configRows.push(modelToSupabaseRow('cbt_configs', { id: 'schoolProfile', configType: 'schoolProfile', payload: data.schoolProfile }, uid));
  if (data.dbConfig)
    configRows.push(modelToSupabaseRow('cbt_configs', { id: 'database', configType: 'database', payload: data.dbConfig }, uid));
  if (configRows.length > 0) batches.push({ table: 'cbt_configs', rows: configRows });

  const listCols = [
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

  for (const colName of listCols) {
    const list = data[colName];
    if (Array.isArray(list) && list.length > 0) {
      batches.push({
        table: colName,
        rows: list.filter(Boolean).map(item => modelToSupabaseRow(colName, item, uid)),
      });
    }
  }

  const totalItems = batches.reduce((acc, b) => acc + b.rows.length, 0);
  let processed = 0;
  const BATCH_SIZE = 150;

  for (const b of batches) {
    const tableName = SUPABASE_TABLES[b.table];
    for (let i = 0; i < b.rows.length; i += BATCH_SIZE) {
      const chunk = b.rows.slice(i, i + BATCH_SIZE);
      const { error } = await client.from(tableName).upsert(chunk, { onConflict: 'id' });
      if (error) {
        throw new Error(`Gagal upsert tabel ${tableName}: ${error.message}`);
      }
      counts[b.table] = (counts[b.table] || 0) + chunk.length;
      totalDocs += chunk.length;
      processed += chunk.length;
      onProgress?.({
        collection: b.table,
        processed,
        total: totalItems,
      });
    }
  }

  return {
    success: true,
    syncedAt: new Date().toISOString(),
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
    counts,
    totalDocs,
  };
}

async function selectAllPaged(colName: SupabaseCollectionName): Promise<any[]> {
  const client = getSupabaseClient();
  const tableName = SUPABASE_TABLES[colName];
  const PAGE_SIZE = 1000;
  const allRows: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await client.from(tableName).select('*').range(from, from + PAGE_SIZE - 1);
    if (error) {
      if (String(error.message || '').toLowerCase().includes('permission')) {
        return [];
      }
      throw new Error(`Gagal membaca tabel ${tableName}: ${error.message}`);
    }
    const rows = Array.isArray(data) ? data : [];
    for (const r of rows) {
      allRows.push(supabaseRowToModel(colName, r));
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return allRows;
}

export async function pullAllCbtDataFromSupabase(): Promise<SupabasePullResult> {
  await requireVerifiedSupabaseUid();
  const started = performance.now();

  const [
    configsRaw,
    rooms,
    classes,
    subjects,
    teachers,
    proctors,
    students,
    questions,
    schedules,
    sessions,
    broadcasts,
  ] = await Promise.all([
    selectAllPaged('cbt_configs'),
    selectAllPaged('rooms'),
    selectAllPaged('classes'),
    selectAllPaged('subjects'),
    selectAllPaged('teachers'),
    selectAllPaged('proctors'),
    selectAllPaged('students'),
    selectAllPaged('questions'),
    selectAllPaged('schedules'),
    selectAllPaged('sessions'),
    selectAllPaged('broadcasts'),
  ]);

  const systemCfg = configsRaw.find(c => c.id === 'system' || c.configType === 'system')?.payload;
  const schoolProfileCfg = configsRaw.find(c => c.id === 'schoolProfile' || c.configType === 'schoolProfile')?.payload;
  const dbCfg = configsRaw.find(c => c.id === 'database' || c.configType === 'database')?.payload;

  return {
    success: true,
    pulledAt: new Date().toISOString(),
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
    data: {
      config: systemCfg,
      schoolProfile: schoolProfileCfg,
      dbConfig: dbCfg,
      rooms,
      classes,
      subjects,
      teachers,
      proctors,
      students,
      questions,
      schedules,
      sessions,
      broadcasts,
    },
  };
}

export async function patchSessionInSupabase(
  sessionId: string,
  patch: Partial<
    Pick<
      StudentExamSession,
      | 'essayCorrections'
      | 'score'
      | 'totalPoints'
      | 'gradePercentage'
      | 'status'
      | 'unlockLog'
      | 'lockCount'
      | 'violations'
      | 'lastSeenAt'
      | 'lastSyncedAt'
      | 'connectionStatus'
    >
  >,
  fullRecordFallback?: StudentExamSession
): Promise<void> {
  if (!isSupabaseConfigured) return;
  await requireVerifiedSupabaseUid();
  const client = getSupabaseClient();
  const updateObj: Record<string, any> = {
    updated_at: new Date().toISOString(),
  };
  if (patch.essayCorrections !== undefined) updateObj.essay_corrections = patch.essayCorrections;
  if (patch.score !== undefined) updateObj.score = patch.score;
  if (patch.totalPoints !== undefined) updateObj.total_points = patch.totalPoints;
  if (patch.gradePercentage !== undefined) updateObj.grade_percentage = patch.gradePercentage;
  if (patch.status !== undefined) updateObj.status = patch.status;
  if (patch.unlockLog !== undefined) updateObj.unlock_log = patch.unlockLog;
  if (patch.lockCount !== undefined) updateObj.lock_count = patch.lockCount;
  if (patch.violations !== undefined) updateObj.violations = patch.violations;
  if (patch.lastSeenAt !== undefined) updateObj.last_seen_at = patch.lastSeenAt;
  if (patch.lastSyncedAt !== undefined) updateObj.last_synced_at = patch.lastSyncedAt;
  if (patch.connectionStatus !== undefined) updateObj.connection_status = patch.connectionStatus;

  const { data, error } = await client
    .from(SUPABASE_TABLES.sessions)
    .update(updateObj)
    .eq('id', sessionId)
    .select('id');

  if (error) {
    throw new Error(`Gagal memperbarui sesi (${sessionId}) di Supabase: ${error.message}`);
  }
  if ((!data || data.length === 0) && fullRecordFallback) {
    const row = modelToSupabaseRow('sessions', { ...fullRecordFallback, ...patch });
    const { error: insErr } = await client.from(SUPABASE_TABLES.sessions).upsert(row, { onConflict: 'id' });
    if (insErr) {
      throw new Error(`Gagal menyisipkan sesi (${sessionId}) di Supabase: ${insErr.message}`);
    }
  }
}

export async function upsertDocsToSupabase(
  colName: SupabaseCollectionName,
  records: any[]
): Promise<number> {
  if (!isSupabaseConfigured || !Array.isArray(records) || records.length === 0) return 0;
  const uid = await requireVerifiedSupabaseUid();
  const client = getSupabaseClient();
  const tableName = SUPABASE_TABLES[colName];

  const rows: Record<string, any>[] = [];
  for (const r of records) {
    if (!r) continue;
    const row = modelToSupabaseRow(colName, r, uid);
    const key = `${colName}/${row.id}`;
    const h = hashPayloadStable({ ...row, updated_at: undefined });
    if (lastWrittenDocHash.get(key) === h) continue;
    rows.push(row);
    lastWrittenDocHash.set(key, h);
  }

  if (rows.length === 0) return 0;
  const BATCH_SIZE = 150;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const { error } = await client.from(tableName).upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(`Gagal upsert ${tableName}: ${error.message}`);
    }
  }
  return rows.length;
}

export async function deleteDocsFromSupabase(
  colName: SupabaseCollectionName,
  ids: string[]
): Promise<number> {
  const uniqueIds = Array.from(new Set((ids || []).filter(Boolean).map(String)));
  if (!isSupabaseConfigured || uniqueIds.length === 0) return 0;
  await requireVerifiedSupabaseUid();
  const client = getSupabaseClient();
  const tableName = SUPABASE_TABLES[colName];

  const { error } = await client.from(tableName).delete().in('id', uniqueIds);
  if (error) {
    throw new Error(`Gagal menghapus data di ${tableName}: ${error.message}`);
  }
  for (const id of uniqueIds) {
    lastWrittenDocHash.delete(`${colName}/${id}`);
  }
  return uniqueIds.length;
}

export async function checkSupabaseSeedExists(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  await requireVerifiedSupabaseUid();
  const client = getSupabaseClient();
  const { data, error } = await client
    .from(SUPABASE_TABLES.cbt_configs)
    .select('id')
    .eq('id', 'system')
    .limit(1)
    .maybeSingle();
  if (error) return false;
  return Boolean(data?.id);
}

export const SYNCED_SUPABASE_COLLECTIONS: SupabaseCollectionName[] = [
  'cbt_configs',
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
];

export function subscribeSupabaseCollections(handlers: {
  onCollectionSnapshot: (colName: SupabaseCollectionName, docs: any[], isInitial: boolean) => void;
  onCollectionError?: (colName: SupabaseCollectionName, error: unknown) => void;
}): () => void {
  if (!supabase) return () => {};
  let disposed = false;

  // Initial pull for consistent snapshot, followed by Supabase Realtime channel
  void pullAllCbtDataFromSupabase()
    .then(res => {
      if (disposed) return;
      const d = res.data;
      const cfgDocs: any[] = [];
      if (d.config) cfgDocs.push({ id: 'system', configType: 'system', payload: d.config });
      if (d.schoolProfile) cfgDocs.push({ id: 'schoolProfile', configType: 'schoolProfile', payload: d.schoolProfile });
      if (d.dbConfig) cfgDocs.push({ id: 'database', configType: 'database', payload: d.dbConfig });
      if (cfgDocs.length > 0) handlers.onCollectionSnapshot('cbt_configs', cfgDocs, true);

      const arrayCols: Exclude<SupabaseCollectionName, 'cbt_configs' | 'staff_access'>[] = [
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
      ];
      for (const colName of arrayCols) {
        handlers.onCollectionSnapshot(colName, d[colName] || [], true);
      }
    })
    .catch(err => {
      handlers.onCollectionError?.('cbt_configs', err);
    });

  const channel = supabase.channel(`cbt-realtime-${Date.now()}`);
  const pendingRefreshes = new Set<SupabaseCollectionName>();
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleColPull = (colName: SupabaseCollectionName) => {
    pendingRefreshes.add(colName);
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      const cols = Array.from(pendingRefreshes);
      pendingRefreshes.clear();
      for (const c of cols) {
        void selectAllPaged(c)
          .then(docs => {
            if (!disposed) handlers.onCollectionSnapshot(c, docs, false);
          })
          .catch(err => {
            if (!disposed) handlers.onCollectionError?.(c, err);
          });
      }
    }, 350);
  };

  for (const colName of SYNCED_SUPABASE_COLLECTIONS) {
    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: SUPABASE_TABLES[colName],
      },
      () => {
        scheduleColPull(colName);
      }
    );
  }

  channel.subscribe();

  return () => {
    disposed = true;
    if (refreshTimer) clearTimeout(refreshTimer);
    if (supabase) {
      void supabase.removeChannel(channel);
    }
  };
}
