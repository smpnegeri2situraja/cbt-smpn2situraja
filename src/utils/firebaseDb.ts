import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, firebaseConfigMeta, handleFirestoreError, OperationType } from '../firebase.ts';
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

export const BOOTSTRAPPED_ADMIN_EMAIL = 'smpnegeri2situraja@gmail.com';

export interface FirebaseSyncProgress {
  collection: string;
  processed: number;
  total: number;
}

export interface FirebaseSyncResult {
  success: boolean;
  syncedAt: string;
  latencyMs: number;
  counts: Record<string, number>;
  totalDocs: number;
}

export interface FirebasePullResult {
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

export interface ResolvedFirebaseStaffAccess {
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
  const currentEmail = auth.currentUser?.email?.trim().toLowerCase();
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
    // Fallback to cached list when offline
  }
  return { emails: getCachedAuthorizedEmails(), staffAccess: [] };
}

function requireVerifiedFirebaseUid(): string {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Silakan masuk dengan akun Google Staf/Admin Firebase terlebih dahulu.');
  }
  if (!user.emailVerified) {
    throw new Error('Email akun Google Anda belum terverifikasi oleh Firebase.');
  }
  return user.uid;
}

export async function resolveCurrentFirebaseStaffAccess(): Promise<ResolvedFirebaseStaffAccess> {
  const user = auth.currentUser;
  const email = user?.email?.trim().toLowerCase() || null;
  if (!user || !user.emailVerified || !email) {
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

  const roleSet = new Set<'admin' | 'guru' | 'pengawas' | 'panitia'>();
  try {
    const accessDoc = await getDocFromServer(doc(db, 'staff_access', sanitizeEmailId(email)));
    if (accessDoc.exists()) {
      const d = accessDoc.data() as any;
      if (d?.status === 'Aktif') {
        if (d.role && ['admin', 'guru', 'pengawas', 'panitia'].includes(d.role)) roleSet.add(d.role);
        if (Array.isArray(d.roles)) {
          for (const r of d.roles) {
            if (['admin', 'guru', 'pengawas', 'panitia'].includes(r)) roleSet.add(r);
          }
        }
      }
    }
  } catch {
    // Also check /admins/{uid}
  }

  if (!roleSet.has('admin')) {
    try {
      const admDoc = await getDocFromServer(doc(db, 'admins', user.uid));
      if (admDoc.exists()) {
        roleSet.add('admin');
      }
    } catch {
      // Not in /admins
    }
  }

  const isAdmin = roleSet.has('admin');
  const isPanitia = isAdmin || roleSet.has('panitia');
  return {
    authenticated: true,
    email,
    isBootstrappedAdmin: false,
    isAdmin,
    isPanitia,
    isTeacher: isAdmin || isPanitia || roleSet.has('guru'),
    isProctor: isAdmin || isPanitia || roleSet.has('pengawas'),
    roles: Array.from(roleSet),
  };
}

function sanitizeId(raw: unknown, fallbackPrefix = 'doc'): string {
  const str = String(raw || '').trim();
  const cleaned = str.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (cleaned.length > 0) return cleaned;
  return `${fallbackPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function clampStr(raw: unknown, maxLen: number, fallback = ''): string {
  const str = raw === undefined || raw === null ? fallback : String(raw);
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function optionalStr(raw: unknown, maxLen: number): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const str = String(raw);
  if (!str) return undefined;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function optionalLowerEmail(raw: unknown, maxLen = 160): string | undefined {
  const val = optionalStr(raw, maxLen);
  if (!val) return undefined;
  const trimmed = val.trim().toLowerCase();
  return trimmed || undefined;
}

function optionalNum(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  return undefined;
}

function deepCleanValue(val: any): any {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.map(item => deepCleanValue(item)).filter(item => item !== undefined);
  }
  // Preserve Firestore FieldValue sentinels (e.g. serverTimestamp)
  if (val.constructor && val.constructor !== Object) {
    return val;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    const cleaned = deepCleanValue(v);
    if (cleaned !== undefined) {
      out[k] = cleaned;
    }
  }
  return out;
}

function stripUndefined<T extends Record<string, any>>(obj: T): T {
  return deepCleanValue(obj) as T;
}

function withAuthorizedEmails(existingEmails: unknown, sharedEmails: string[]): string[] {
  const merged = new Set<string>(sharedEmails);
  merged.add(BOOTSTRAPPED_ADMIN_EMAIL);
  const currentEmail = auth.currentUser?.email?.trim().toLowerCase();
  if (currentEmail) merged.add(currentEmail);
  if (Array.isArray(existingEmails)) {
    for (const item of existingEmails) {
      const clean = String(item || '').trim().toLowerCase();
      if (clean && clean.includes('@')) merged.add(clean);
    }
  }
  return Array.from(merged).slice(0, 200);
}

function buildStaffReadQuery(colName: FirestoreCollectionName) {
  const user = auth.currentUser;
  const colRef = collection(db, colName);
  const emailLower = user?.email?.trim().toLowerCase() || '';

  if (emailLower === BOOTSTRAPPED_ADMIN_EMAIL && user?.emailVerified) {
    return colRef;
  }

  if (colName === 'teachers' || colName === 'staff_access') {
    if (emailLower) {
      return query(colRef, where('email', '==', emailLower));
    }
    if (user?.uid) {
      return query(colRef, where('updatedBy', '==', user.uid));
    }
    return colRef;
  }

  if (emailLower) {
    return query(colRef, where('authorizedEmails', 'array-contains', emailLower));
  }

  if (user?.uid) {
    return query(colRef, where('updatedBy', '==', user.uid));
  }
  return colRef;
}

function normalizeStaffAccessRecord(
  rec: Omit<StaffAccessRecord, 'id'> & { id?: string },
  uid: string
) {
  const email = clampStr(String(rec.email || '').trim().toLowerCase(), 200, '');
  const id = sanitizeEmailId(rec.id || email);
  const validRoleKeys = ['admin', 'guru', 'pengawas', 'panitia'];
  const roles = Array.isArray(rec.roles) && rec.roles.length > 0
    ? Array.from(new Set(rec.roles.filter(r => validRoleKeys.includes(r)))).slice(0, 4)
    : [validRoleKeys.includes(rec.role) ? rec.role : 'guru'];
  const primaryRole = (validRoleKeys.includes(rec.role) ? rec.role : roles[0]) as 'admin' | 'guru' | 'pengawas' | 'panitia';

  return stripUndefined({
    id,
    email,
    role: primaryRole,
    roles,
    staffId: optionalStr(rec.staffId, 128),
    name: optionalStr(rec.name, 150),
    status: rec.status === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeRoom(room: ExamRoom, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(room.id, 'room');
  return stripUndefined({
    id,
    code: clampStr(room.code, 40, id),
    name: clampStr(room.name, 120, 'Ruang Ujian'),
    capacity: Math.max(0, Math.min(5000, Number(room.capacity) || 0)),
    computerCount: Math.max(0, Math.min(5000, Number(room.computerCount) || 0)),
    serverHost: optionalStr(room.serverHost, 120),
    proctorName: optionalStr(room.proctorName, 120),
    sessionCount: Math.max(0, Math.min(20, Number(room.sessionCount) || 1)),
    status: (['Siap', 'Digunakan', 'Perbaikan'].includes(room.status) ? room.status : 'Siap') as ExamRoom['status'],
    authorizedEmails: withAuthorizedEmails((room as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeClass(cls: ClassRoomGroup, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(cls.id, 'cls');
  return stripUndefined({
    id,
    name: clampStr(cls.name, 80, 'Kelas'),
    gradeLevel: clampStr(cls.gradeLevel, 40, 'Kelas 9'),
    homeroomTeacher: optionalStr(cls.homeroomTeacher, 120),
    roomName: optionalStr(cls.roomName, 120),
    capacity: optionalNum(cls.capacity),
    academicYear: optionalStr(cls.academicYear, 40),
    status: cls.status === 'Nonaktif' ? 'Nonaktif' : cls.status === 'Aktif' ? 'Aktif' : undefined,
    authorizedEmails: withAuthorizedEmails((cls as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeSubject(sub: Subject, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(sub.id, 'sub');
  return stripUndefined({
    id,
    code: clampStr(sub.code, 40, id),
    name: clampStr(sub.name, 120, 'Mata Pelajaran'),
    category: optionalStr(sub.category, 80),
    kkm: optionalNum(sub.kkm),
    gradeLevel: optionalStr(sub.gradeLevel, 40),
    status: sub.status === 'Nonaktif' ? 'Nonaktif' : sub.status === 'Aktif' ? 'Aktif' : undefined,
    authorizedEmails: withAuthorizedEmails((sub as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeTeacher(tch: Teacher, uid: string) {
  const id = sanitizeId(tch.id, 'tch');
  const normalizedAssignments = Array.isArray(tch.teachingAssignments)
    ? tch.teachingAssignments
        .slice(0, 30)
        .map(a => ({
          subject: clampStr(a?.subject, 120, '').trim(),
          targetClasses: Array.isArray(a?.targetClasses)
            ? Array.from(
                new Set(a.targetClasses.slice(0, 60).map(c => clampStr(c, 80, '').trim()).filter(Boolean))
              )
            : [],
        }))
        .filter(a => a.subject.length > 0)
    : undefined;
  const derivedSubject =
    normalizedAssignments && normalizedAssignments.length > 0
      ? Array.from(new Set(normalizedAssignments.map(a => a.subject))).join(', ')
      : tch.subject;
  return stripUndefined({
    id,
    nip: clampStr(tch.nip, 50, '-'),
    name: clampStr(tch.name, 120, 'Guru'),
    subject: clampStr(derivedSubject, 500, 'Umum'),
    teachingAssignments:
      normalizedAssignments && normalizedAssignments.length > 0 ? normalizedAssignments : undefined,
    email: optionalLowerEmail(tch.email, 160),
    phone: optionalStr(tch.phone, 40),
    status: tch.status === 'Nonaktif' ? 'Nonaktif' : tch.status === 'Aktif' ? 'Aktif' : undefined,
    isPanitia: typeof tch.isPanitia === 'boolean' ? tch.isPanitia : undefined,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeProctor(prc: Proctor, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(prc.id, 'prc');
  return stripUndefined({
    id,
    name: clampStr(prc.name, 120, 'Pengawas'),
    roomName: clampStr(prc.roomName, 120, 'Lab Komputer 1'),
    code: clampStr(prc.code, 40, id),
    nip: optionalStr(prc.nip, 50),
    email: optionalLowerEmail(prc.email, 160),
    pin: optionalStr(prc.pin, 30),
    phone: optionalStr(prc.phone, 40),
    status:
      prc.status && ['Standby', 'Bertugas', 'Selesai'].includes(prc.status)
        ? prc.status
        : undefined,
    authorizedEmails: withAuthorizedEmails((prc as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeStudent(std: Student, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(std.id, 'std');
  return stripUndefined({
    id,
    nisn: clampStr(std.nisn, 40, '0000000000'),
    noPeserta: clampStr(std.noPeserta, 60, id),
    name: clampStr(std.name, 150, 'Peserta Didik'),
    classRoom: clampStr(std.classRoom, 60, 'Kelas 9A'),
    roomName: clampStr(std.roomName, 100, 'Lab Komputer 1'),
    sessionShift: optionalStr(std.sessionShift, 40),
    gender: std.gender === 'P' ? 'P' : 'L',
    photoUrl: optionalStr(std.photoUrl, 150000),
    authorizedEmails: withAuthorizedEmails((std as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeQuestion(q: Question, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(q.id, 'q');
  const validType = ['pg', 'pg_kompleks', 'menjodohkan', 'isian', 'benar_salah', 'uraian'].includes(q.type)
    ? q.type
    : 'pg';
  return stripUndefined({
    id,
    subjectId: clampStr(q.subjectId, 128, 'general'),
    type: validType,
    questionText: clampStr(q.questionText, 20000, ''),
    topic: optionalStr(q.topic, 160),
    level: optionalStr(q.level, 20),
    targetClasses: Array.isArray(q.targetClasses) ? q.targetClasses.slice(0, 60) : undefined,
    gradeLevel: optionalStr(q.gradeLevel, 40),
    imageUrl: optionalStr(q.imageUrl, 300000),
    audioUrl: optionalStr(q.audioUrl, 2000),
    videoUrl: optionalStr(q.videoUrl, 2000),
    formulaLatex: optionalStr(q.formulaLatex, 5000),
    options: Array.isArray(q.options) ? q.options.slice(0, 20) : undefined,
    correctAnswer: q.correctAnswer !== undefined ? q.correctAnswer : null,
    matchingPairs: Array.isArray(q.matchingPairs) ? q.matchingPairs.slice(0, 30) : undefined,
    trueFalseItems: Array.isArray(q.trueFalseItems) ? q.trueFalseItems.slice(0, 30) : undefined,
    rubric: Array.isArray(q.rubric) ? q.rubric.slice(0, 20) : undefined,
    explanation: optionalStr(q.explanation, 10000),
    points: Math.max(0, Math.min(1000, Number(q.points) || 0)),
    authorizedEmails: withAuthorizedEmails((q as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeSchedule(sch: ExamSchedule, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(sch.id, 'sch');
  const validStatus = ['draft', 'active', 'finished'].includes(sch.status) ? sch.status : 'draft';
  return stripUndefined({
    id,
    title: clampStr(sch.title, 200, 'Ujian CBT'),
    subjectId: clampStr(sch.subjectId, 128, 'general'),
    subjectName: clampStr(sch.subjectName, 120, 'Mata Pelajaran'),
    teacherId: optionalStr(sch.teacherId, 128),
    teacherName: optionalStr(sch.teacherName, 120),
    gradeLevel: optionalStr(sch.gradeLevel, 40),
    targetClasses: Array.isArray(sch.targetClasses) ? sch.targetClasses.slice(0, 60) : undefined,
    sessionShift: optionalStr(sch.sessionShift, 40),
    token: clampStr(sch.token, 30, 'TOKEN1'),
    date: clampStr(sch.date, 30, '2026-01-01'),
    startTime: clampStr(sch.startTime, 20, '07:30'),
    endDate: optionalStr(sch.endDate, 30),
    endTime: clampStr(sch.endTime, 20, '09:30'),
    autoScheduleMode: typeof sch.autoScheduleMode === 'boolean' ? sch.autoScheduleMode : undefined,
    durationMinutes: Math.max(1, Math.min(600, Number(sch.durationMinutes) || 90)),
    lateToleranceMinutes: optionalNum(sch.lateToleranceMinutes),
    finishLockMinutesBeforeEnd: optionalNum(sch.finishLockMinutesBeforeEnd),
    questionIds: Array.isArray(sch.questionIds) ? sch.questionIds.slice(0, 500) : undefined,
    status: validStatus,
    kkm: Math.max(0, Math.min(100, Number(sch.kkm) || 75)),
    shuffleQuestions: typeof sch.shuffleQuestions === 'boolean' ? sch.shuffleQuestions : undefined,
    shuffleOptions: typeof sch.shuffleOptions === 'boolean' ? sch.shuffleOptions : undefined,
    authorizedEmails: withAuthorizedEmails((sch as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeSession(ses: StudentExamSession, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(ses.id, 'ses');
  const validStatus = ['NOT_STARTED', 'IN_PROGRESS', 'LOCKED', 'SUBMITTED', 'DISQUALIFIED'].includes(ses.status)
    ? ses.status
    : 'NOT_STARTED';
  return stripUndefined({
    id,
    scheduleId: clampStr(ses.scheduleId, 128, 'sch'),
    studentId: clampStr(ses.studentId, 128, 'std'),
    studentNisn: optionalStr(ses.studentNisn, 40),
    studentName: clampStr(ses.studentName, 150, 'Peserta'),
    studentClass: optionalStr(ses.studentClass, 60),
    roomName: optionalStr(ses.roomName, 100),
    sessionShift: optionalStr(ses.sessionShift, 40),
    status: validStatus,
    startedAt: optionalNum(ses.startedAt),
    finishedAt: optionalNum(ses.finishedAt),
    remainingSeconds: Math.max(0, Math.min(86400, Number(ses.remainingSeconds) || 0)),
    answers: ses.answers && typeof ses.answers === 'object' ? ses.answers : undefined,
    doubtfulAnswers: ses.doubtfulAnswers && typeof ses.doubtfulAnswers === 'object' ? ses.doubtfulAnswers : undefined,
    essayCorrections: ses.essayCorrections && typeof ses.essayCorrections === 'object' ? ses.essayCorrections : undefined,
    violations: Array.isArray(ses.violations) ? ses.violations.slice(0, 200) : undefined,
    lockCount: optionalNum(ses.lockCount),
    unlockLog: Array.isArray(ses.unlockLog) ? ses.unlockLog.slice(0, 100) : undefined,
    score: optionalNum(ses.score),
    totalPoints: optionalNum(ses.totalPoints),
    gradePercentage: optionalNum(ses.gradePercentage),
    aiSnapshots: Array.isArray(ses.aiSnapshots) ? ses.aiSnapshots.slice(0, 200) : undefined,
    lastSeenAt: optionalNum(ses.lastSeenAt),
    lastSyncedAt: optionalNum(ses.lastSyncedAt),
    connectionStatus: ses.connectionStatus === 'ONLINE' || ses.connectionStatus === 'OFFLINE' ? ses.connectionStatus : undefined,
    authorizedEmails: withAuthorizedEmails((ses as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

function normalizeBroadcast(msg: BroadcastMessage & { sender?: string; timestamp?: number }, uid: string, sharedEmails: string[]) {
  const id = sanitizeId(msg.id, 'bc');
  const sentAt = typeof msg.sentAt === 'number' ? msg.sentAt : typeof msg.timestamp === 'number' ? msg.timestamp : Date.now();
  return stripUndefined({
    id,
    message: clampStr(msg.message, 2000, '-'),
    roomName: clampStr(msg.roomName, 120, 'Semua Ruangan'),
    senderName: optionalStr(msg.senderName || msg.sender || 'Pengawas Ruangan', 150),
    senderRole: msg.senderRole && ['admin', 'guru', 'pengawas', 'panitia', 'siswa'].includes(msg.senderRole) ? msg.senderRole : 'pengawas',
    targetClass: optionalStr(msg.targetClass, 80),
    sentAt: Math.max(0, Number(sentAt) || Date.now()),
    authorizedEmails: withAuthorizedEmails((msg as any).authorizedEmails, sharedEmails),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });
}

export async function pingFirestoreConnection(): Promise<{
  success: boolean;
  latencyMs: number;
  authenticated: boolean;
  email: string | null;
  projectId: string;
  databaseId: string;
  writeVerified: boolean;
  message: string;
}> {
  const started = performance.now();
  const path = 'test/connection';
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('the client is offline')) {
      throw new Error('Klien Firestore sedang offline atau konfigurasi Firebase tidak valid.');
    }
    handleFirestoreError(err, OperationType.GET, path);
  }

  let writeVerified = false;
  const user = auth.currentUser;
  if (user && user.emailVerified) {
    try {
      await setDoc(doc(db, 'test', 'connection'), {
        status: 'CONNECTED',
        updatedAt: serverTimestamp(),
        updatedBy: user.uid,
      });
      writeVerified = true;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }

  const latencyMs = Math.max(1, Math.round(performance.now() - started));
  return {
    success: true,
    latencyMs,
    authenticated: Boolean(user),
    email: user?.email ?? null,
    projectId: firebaseConfigMeta.projectId,
    databaseId: firebaseConfigMeta.firestoreDatabaseId,
    writeVerified,
    message: writeVerified
      ? `Terhubung penuh (Baca & Tulis Terverifikasi) ke Firebase Firestore [${firebaseConfigMeta.projectId}] dengan latensi ${latencyMs}ms.`
      : `Koneksi jaringan Firebase Firestore [${firebaseConfigMeta.projectId}] aktif (${latencyMs}ms). Login Google Staf/Admin untuk membuka akses Full Online.`,
  };
}

export async function syncStaffAccessDirectoryToFirestore(): Promise<number> {
  const uid = requireVerifiedFirebaseUid();
  const access = await resolveCurrentFirebaseStaffAccess();
  const { staffAccess } = await fetchAndCacheAuthorizedEmails(true);
  if (!access.isAdmin || staffAccess.length === 0) {
    return 0;
  }

  const BATCH_LIMIT = 400;
  let written = 0;
  for (let i = 0; i < staffAccess.length; i += BATCH_LIMIT) {
    const chunk = staffAccess.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const entry of chunk) {
      const normalized = normalizeStaffAccessRecord(entry, uid);
      if (normalized.email) {
        batch.set(doc(db, 'staff_access', normalized.id), normalized);
        written++;
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'staff_access');
    }
  }
  return written;
}

export async function saveConfigToFirestore(
  configType: 'system' | 'schoolProfile' | 'database',
  payload: Record<string, any>
): Promise<void> {
  const uid = requireVerifiedFirebaseUid();
  const docId = configType === 'system' ? 'system' : configType === 'schoolProfile' ? 'schoolProfile' : 'database';
  const path = `cbt_configs/${docId}`;
  const { emails } = await fetchAndCacheAuthorizedEmails();
  try {
    await setDoc(doc(db, 'cbt_configs', docId), stripUndefined({
      id: docId,
      configType,
      payload: stripUndefined(payload),
      authorizedEmails: configType === 'database' ? undefined : withAuthorizedEmails(undefined, emails),
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    }));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncAllCbtDataToFirestore(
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
  onProgress?: (progress: FirebaseSyncProgress) => void
): Promise<FirebaseSyncResult> {
  const uid = requireVerifiedFirebaseUid();
  const started = performance.now();
  const data = backupPayload.data || (backupPayload as any);

  const { emails: fetchedEmails, staffAccess } = await fetchAndCacheAuthorizedEmails(true);
  const sharedEmails = withAuthorizedEmails(undefined, fetchedEmails);

  const items: { collectionName: string; id: string; docData: Record<string, any> }[] = [];

  for (const entry of staffAccess) {
    const normalized = normalizeStaffAccessRecord(entry, uid);
    if (normalized.email) {
      items.push({
        collectionName: 'staff_access',
        id: normalized.id,
        docData: normalized,
      });
    }
  }

  if (data.config) {
    items.push({
      collectionName: 'cbt_configs',
      id: 'system',
      docData: {
        id: 'system',
        configType: 'system',
        payload: stripUndefined(data.config),
        authorizedEmails: sharedEmails,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }
  if (data.schoolProfile) {
    items.push({
      collectionName: 'cbt_configs',
      id: 'schoolProfile',
      docData: {
        id: 'schoolProfile',
        configType: 'schoolProfile',
        payload: stripUndefined(data.schoolProfile),
        authorizedEmails: sharedEmails,
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }
  if (data.dbConfig) {
    items.push({
      collectionName: 'cbt_configs',
      id: 'database',
      docData: {
        id: 'database',
        configType: 'database',
        payload: stripUndefined({
          ...data.dbConfig,
          password: '••••••••',
        }),
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      },
    });
  }

  const pushCollection = <T>(
    collectionName: string,
    list: T[] | undefined,
    normalizer: (item: T, ownerUid: string, authEmails: string[]) => Record<string, any>
  ) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const normalized = normalizer(item, uid, sharedEmails);
      items.push({
        collectionName,
        id: normalized.id,
        docData: normalized,
      });
    }
  };

  pushCollection('rooms', data.rooms, normalizeRoom);
  pushCollection('classes', data.classes, normalizeClass);
  pushCollection('subjects', data.subjects, normalizeSubject);
  pushCollection<Teacher>('teachers', data.teachers, (item, ownerUid) => normalizeTeacher(item, ownerUid));
  pushCollection('proctors', data.proctors, normalizeProctor);
  pushCollection('students', data.students, normalizeStudent);
  pushCollection('questions', data.questions, normalizeQuestion);
  pushCollection('schedules', data.schedules, normalizeSchedule);
  pushCollection('sessions', data.sessions, normalizeSession);
  pushCollection('broadcasts', data.broadcasts, normalizeBroadcast);

  const counts: Record<string, number> = {};
  const total = items.length;
  const BATCH_LIMIT = 400;

  for (let i = 0; i < total; i += BATCH_LIMIT) {
    const chunk = items.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    let currentCol = chunk[0]?.collectionName || 'cbt_configs';

    for (const entry of chunk) {
      currentCol = entry.collectionName;
      counts[entry.collectionName] = (counts[entry.collectionName] || 0) + 1;
      batch.set(doc(db, entry.collectionName, entry.id), entry.docData);
    }

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, currentCol);
    }

    onProgress?.({
      collection: currentCol,
      processed: Math.min(total, i + chunk.length),
      total,
    });
  }

  return {
    success: true,
    syncedAt: new Date().toISOString(),
    latencyMs: Math.max(1, Math.round(performance.now() - started)),
    counts,
    totalDocs: total,
  };
}

function stripFirestoreMeta<T extends Record<string, any>>(raw: T): Omit<T, 'updatedAt' | 'updatedBy' | 'authorizedEmails'> {
  const { updatedAt: _uAt, updatedBy: _uBy, authorizedEmails: _authEmails, ...rest } = raw;
  return rest;
}

export async function pullAllCbtDataFromFirestore(): Promise<FirebasePullResult> {
  requireVerifiedFirebaseUid();
  const user = auth.currentUser;
  const isBootstrapped = user?.email?.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && user?.emailVerified;
  const started = performance.now();

  const fetchCol = async <T>(colName: FirestoreCollectionName): Promise<T[]> => {
    try {
      const snap = await getDocs(buildStaffReadQuery(colName));
      return snap.docs.map(d => stripFirestoreMeta(d.data() as Record<string, any>) as T);
    } catch (err: any) {
      // Non-bootstrapped staff might not hold broad read access on PII/all docs
      if (!isBootstrapped && String(err?.code || err?.message || '').includes('permission')) {
        return [];
      }
      handleFirestoreError(err, OperationType.LIST, colName);
    }
  };

  const fetchConfigs = async (): Promise<{ id: string; configType: string; payload: any }[]> => {
    if (isBootstrapped) {
      return fetchCol<{ id: string; configType: string; payload: any }>('cbt_configs');
    }
    const results: { id: string; configType: string; payload: any }[] = [];
    for (const cfgId of ['system', 'schoolProfile'] as const) {
      try {
        const snap = await getDocFromServer(doc(db, 'cbt_configs', cfgId));
        if (snap.exists()) {
          results.push(stripFirestoreMeta(snap.data() as Record<string, any>) as any);
        }
      } catch {
        // Ignore if not yet seeded or unreadable
      }
    }
    return results;
  };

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
    fetchConfigs(),
    fetchCol<ExamRoom>('rooms'),
    fetchCol<ClassRoomGroup>('classes'),
    fetchCol<Subject>('subjects'),
    fetchCol<Teacher>('teachers'),
    fetchCol<Proctor>('proctors'),
    fetchCol<Student>('students'),
    fetchCol<Question>('questions'),
    fetchCol<ExamSchedule>('schedules'),
    fetchCol<StudentExamSession>('sessions'),
    fetchCol<BroadcastMessage>('broadcasts'),
  ]);

  const systemCfg = configsRaw.find(c => c.id === 'system' || c.configType === 'system')?.payload;
  const schoolProfileCfg = configsRaw.find(
    c => c.id === 'schoolProfile' || c.configType === 'schoolProfile'
  )?.payload;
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

export type FirestoreCollectionName =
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

function normalizeDocForCollection(
  colName: FirestoreCollectionName,
  record: any,
  uid: string,
  sharedEmails: string[]
): { id: string; docData: Record<string, any> } {
  if (colName === 'cbt_configs') {
    const docId = sanitizeId(record?.id || record?.configType || 'system', 'cfg');
    const configType = record?.configType || (docId === 'schoolProfile' ? 'schoolProfile' : docId === 'database' ? 'database' : 'system');
    const rawPayload = record?.payload !== undefined ? record.payload : record;
    const safePayload =
      configType === 'database'
        ? { ...rawPayload, password: '••••••••' }
        : rawPayload;
    return {
      id: docId,
      docData: stripUndefined({
        id: docId,
        configType,
        payload: stripUndefined(safePayload || {}),
        authorizedEmails: configType === 'database' ? undefined : withAuthorizedEmails(record?.authorizedEmails, sharedEmails),
        updatedAt: serverTimestamp(),
        updatedBy: uid,
      }),
    };
  }

  let normalized: Record<string, any>;
  switch (colName) {
    case 'staff_access':
      normalized = normalizeStaffAccessRecord(record, uid);
      break;
    case 'rooms':
      normalized = normalizeRoom(record, uid, sharedEmails);
      break;
    case 'classes':
      normalized = normalizeClass(record, uid, sharedEmails);
      break;
    case 'subjects':
      normalized = normalizeSubject(record, uid, sharedEmails);
      break;
    case 'teachers':
      normalized = normalizeTeacher(record, uid);
      break;
    case 'proctors':
      normalized = normalizeProctor(record, uid, sharedEmails);
      break;
    case 'students':
      normalized = normalizeStudent(record, uid, sharedEmails);
      break;
    case 'questions':
      normalized = normalizeQuestion(record, uid, sharedEmails);
      break;
    case 'schedules':
      normalized = normalizeSchedule(record, uid, sharedEmails);
      break;
    case 'sessions':
      normalized = normalizeSession(record, uid, sharedEmails);
      break;
    case 'broadcasts':
      normalized = normalizeBroadcast(record, uid, sharedEmails);
      break;
  }
  return { id: normalized.id, docData: normalized };
}

export async function patchSessionInFirestore(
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
  const uid = requireVerifiedFirebaseUid();
  const cleanId = sanitizeId(sessionId, 'ses');
  const docRef = doc(db, 'sessions', cleanId);
  const { emails } = await fetchAndCacheAuthorizedEmails();
  const sharedEmails = withAuthorizedEmails(undefined, emails);

  try {
    const access = await resolveCurrentFirebaseStaffAccess();
    const snap = await getDocFromServer(docRef);

    if (!snap.exists()) {
      if (!fullRecordFallback) return;
      const fullDoc = normalizeSession(fullRecordFallback, uid, sharedEmails);
      await setDoc(docRef, fullDoc);
      return;
    }

    if (access.isAdmin && fullRecordFallback) {
      await setDoc(docRef, normalizeSession(fullRecordFallback, uid, sharedEmails));
      return;
    }

    const partialPayload: Record<string, any> = {
      authorizedEmails: withAuthorizedEmails(snap.data()?.authorizedEmails, sharedEmails),
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    };

    if (patch.essayCorrections !== undefined) partialPayload.essayCorrections = patch.essayCorrections;
    if (patch.score !== undefined) partialPayload.score = patch.score;
    if (patch.totalPoints !== undefined) partialPayload.totalPoints = patch.totalPoints;
    if (patch.gradePercentage !== undefined) partialPayload.gradePercentage = patch.gradePercentage;
    if (patch.status !== undefined) partialPayload.status = patch.status;
    if (patch.unlockLog !== undefined) partialPayload.unlockLog = patch.unlockLog;
    if (patch.lockCount !== undefined) partialPayload.lockCount = patch.lockCount;
    if (patch.violations !== undefined) partialPayload.violations = patch.violations;
    if (patch.lastSeenAt !== undefined) partialPayload.lastSeenAt = patch.lastSeenAt;
    if (patch.lastSyncedAt !== undefined) partialPayload.lastSyncedAt = patch.lastSyncedAt;
    if (patch.connectionStatus !== undefined) partialPayload.connectionStatus = patch.connectionStatus;

    await updateDoc(docRef, stripUndefined(partialPayload));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `sessions/${cleanId}`);
  }
}

export async function upsertDocsToFirestore(
  colName: FirestoreCollectionName,
  records: any[]
): Promise<number> {
  if (!Array.isArray(records) || records.length === 0) return 0;
  const uid = requireVerifiedFirebaseUid();
  const { emails } = await fetchAndCacheAuthorizedEmails();
  const sharedEmails = withAuthorizedEmails(undefined, emails);
  const BATCH_LIMIT = 400;
  let totalWritten = 0;

  for (let i = 0; i < records.length; i += BATCH_LIMIT) {
    const chunk = records.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const raw of chunk) {
      if (!raw) continue;
      const { id, docData } = normalizeDocForCollection(colName, raw, uid, sharedEmails);
      batch.set(doc(db, colName, id), docData);
      totalWritten++;
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, colName);
    }
  }
  return totalWritten;
}

export async function deleteDocsFromFirestore(
  colName: FirestoreCollectionName,
  ids: string[]
): Promise<number> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean).map(id => sanitizeId(id))));
  if (uniqueIds.length === 0) return 0;
  requireVerifiedFirebaseUid();
  const BATCH_LIMIT = 400;

  for (let i = 0; i < uniqueIds.length; i += BATCH_LIMIT) {
    const chunk = uniqueIds.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.delete(doc(db, colName, id));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, colName);
    }
  }
  return uniqueIds.length;
}

export async function checkFirestoreSeedExists(): Promise<boolean> {
  requireVerifiedFirebaseUid();
  const path = 'cbt_configs/system';
  try {
    const snap = await getDocFromServer(doc(db, 'cbt_configs', 'system'));
    return snap.exists();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('the client is offline')) {
      return false;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export const SYNCED_FIRESTORE_COLLECTIONS: FirestoreCollectionName[] = [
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

export function subscribeFirestoreCollections(handlers: {
  onCollectionSnapshot: (colName: FirestoreCollectionName, docs: any[], isInitial: boolean) => void;
  onCollectionError?: (colName: FirestoreCollectionName, error: unknown) => void;
}): () => void {
  requireVerifiedFirebaseUid();
  const user = auth.currentUser;
  const isBootstrapped = user?.email?.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && user?.emailVerified;
  const unsubscribes: (() => void)[] = [];
  const initializedCols = new Set<FirestoreCollectionName>();

  // Cache merged cbt_configs documents for non-bootstrapped staff (system + schoolProfile)
  const partialConfigsMap = new Map<string, any>();

  for (const colName of SYNCED_FIRESTORE_COLLECTIONS) {
    if (colName === 'cbt_configs' && !isBootstrapped) {
      for (const cfgId of ['system', 'schoolProfile'] as const) {
        const unsub = onSnapshot(
          doc(db, 'cbt_configs', cfgId),
          snapshot => {
            if (snapshot.metadata.hasPendingWrites) return;
            if (snapshot.exists()) {
              partialConfigsMap.set(cfgId, stripFirestoreMeta(snapshot.data() as Record<string, any>));
            } else {
              partialConfigsMap.delete(cfgId);
            }
            const isInitial = !initializedCols.has('cbt_configs');
            initializedCols.add('cbt_configs');
            handlers.onCollectionSnapshot('cbt_configs', Array.from(partialConfigsMap.values()), isInitial);
          },
          err => {
            console.warn(`Firestore listener warning on cbt_configs/${cfgId}:`, err);
            handlers.onCollectionError?.('cbt_configs', err);
          }
        );
        unsubscribes.push(unsub);
      }
      continue;
    }

    const qRef = buildStaffReadQuery(colName);
    const unsub = onSnapshot(
      qRef,
      snapshot => {
        if (snapshot.metadata.hasPendingWrites) {
          return;
        }
        const isInitial = !initializedCols.has(colName);
        initializedCols.add(colName);
        const docs = snapshot.docs.map(d => stripFirestoreMeta(d.data() as Record<string, any>));
        handlers.onCollectionSnapshot(colName, docs, isInitial);
      },
      err => {
        console.warn(`Firestore listener warning on ${colName}:`, err);
        handlers.onCollectionError?.(colName, err);
      }
    );
    unsubscribes.push(unsub);
  }

  return () => {
    for (const unsub of unsubscribes) {
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
  };
}
