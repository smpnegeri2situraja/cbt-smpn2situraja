import {
  ExamSchedule,
  Question,
  Student,
  StudentExamSession,
  SystemConfig,
  ViolationRecord,
} from '../types/cbt';
import {
  StudentScoreRecapItem,
  fetchServerTime,
  finishExamSession,
  syncExamSessionData,
} from './api';

export interface OfflineExamSnapshot {
  sessionId: string;
  studentId: string;
  scheduleId: string;
  student: Student;
  session: StudentExamSession;
  schedule: ExamSchedule;
  questions: Question[];
  config: SystemConfig;
  answers: Record<string, any>;
  doubtfulAnswers: Record<string, boolean>;
  queuedViolations: ViolationRecord[];
  dirtyAnswers: boolean;
  pendingFinish: boolean;
  pendingFinishAt?: number;
  lastServerAnchorMs: number;
  lastRemainingSeconds: number;
  updatedAt: number;
}

export interface StudentPortalOfflineCache {
  schedules: ExamSchedule[];
  config?: SystemConfig;
  scoreRecapItems?: StudentScoreRecapItem[];
  showScoreAfterSubmit?: boolean;
  updatedAt: number;
}

const SNAPSHOT_PREFIX = 'cbt_offline_exam_v1_';
const ACTIVE_STUDENT_PREFIX = 'cbt_offline_active_std_v1_';
const PORTAL_CACHE_PREFIX = 'cbt_portal_cache_v1_';

function getSnapshotKey(sessionId: string): string {
  return `${SNAPSHOT_PREFIX}${sessionId}`;
}

function getStudentActiveKey(studentId: string): string {
  return `${ACTIVE_STUDENT_PREFIX}${studentId}`;
}

function getPortalCacheKey(studentId: string): string {
  return `${PORTAL_CACHE_PREFIX}${studentId}`;
}

export function saveActiveExamSnapshot(snapshot: OfflineExamSnapshot): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const payload: OfflineExamSnapshot = {
      ...snapshot,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(getSnapshotKey(snapshot.sessionId), JSON.stringify(payload));
    window.localStorage.setItem(getStudentActiveKey(snapshot.studentId), snapshot.sessionId);
  } catch (err) {
    console.warn('Gagal menyimpan snapshot ujian offline ke localStorage:', err);
  }
}

export function loadOfflineExamSnapshot(sessionId: string): OfflineExamSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage || !sessionId) return null;
  try {
    const raw = window.localStorage.getItem(getSnapshotKey(sessionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineExamSnapshot;
    if (!parsed || !parsed.sessionId || !parsed.studentId || !Array.isArray(parsed.questions)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function loadActiveExamSnapshotForStudent(studentId: string): OfflineExamSnapshot | null {
  if (typeof window === 'undefined' || !window.localStorage || !studentId) return null;
  try {
    const activeSessionId = window.localStorage.getItem(getStudentActiveKey(studentId));
    if (!activeSessionId) return null;
    const snap = loadOfflineExamSnapshot(activeSessionId);
    if (!snap) return null;
    if (snap.session?.status === 'SUBMITTED' && !snap.pendingFinish) {
      return null;
    }
    return snap;
  } catch {
    return null;
  }
}

export function updateOfflineAnswersSnapshot(
  sessionId: string,
  answers: Record<string, any>,
  doubtfulAnswers: Record<string, boolean>,
  remainingSeconds: number,
  markDirty: boolean
): void {
  const existing = loadOfflineExamSnapshot(sessionId);
  if (!existing) return;
  saveActiveExamSnapshot({
    ...existing,
    answers: { ...answers },
    doubtfulAnswers: { ...doubtfulAnswers },
    dirtyAnswers: Boolean(markDirty),
    lastRemainingSeconds: remainingSeconds,
    session: {
      ...existing.session,
      answers: { ...answers },
      doubtfulAnswers: { ...doubtfulAnswers },
      remainingSeconds,
    },
  });
}

export function markOfflineServerAnchor(sessionId: string, serverTimeMs: number, remainingSeconds: number): void {
  const existing = loadOfflineExamSnapshot(sessionId);
  if (!existing) return;
  saveActiveExamSnapshot({
    ...existing,
    lastServerAnchorMs: serverTimeMs,
    lastRemainingSeconds: remainingSeconds,
  });
}

export function queueOfflineViolation(sessionId: string, violation: ViolationRecord): void {
  const existing = loadOfflineExamSnapshot(sessionId);
  if (!existing) return;
  const currentQueue = Array.isArray(existing.queuedViolations) ? existing.queuedViolations : [];
  if (currentQueue.some(v => v.id === violation.id)) return;
  const nextViolations = existing.session?.violations
    ? existing.session.violations.some(v => v.id === violation.id)
      ? existing.session.violations
      : [...existing.session.violations, violation]
    : [violation];

  saveActiveExamSnapshot({
    ...existing,
    queuedViolations: [...currentQueue, violation],
    session: {
      ...existing.session,
      violations: nextViolations,
    },
  });
}

export function markPendingOfflineFinish(
  sessionId: string,
  answers: Record<string, any>,
  doubtfulAnswers: Record<string, boolean>,
  remainingSeconds: number
): void {
  const existing = loadOfflineExamSnapshot(sessionId);
  if (!existing) return;
  saveActiveExamSnapshot({
    ...existing,
    answers: { ...answers },
    doubtfulAnswers: { ...doubtfulAnswers },
    dirtyAnswers: true,
    pendingFinish: true,
    pendingFinishAt: Date.now(),
    lastRemainingSeconds: remainingSeconds,
    session: {
      ...existing.session,
      answers: { ...answers },
      doubtfulAnswers: { ...doubtfulAnswers },
      remainingSeconds,
    },
  });
}

export function clearOfflineExamSnapshot(sessionId: string, studentId?: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const snap = loadOfflineExamSnapshot(sessionId);
    const sid = studentId || snap?.studentId;
    window.localStorage.removeItem(getSnapshotKey(sessionId));
    if (sid) {
      const activeId = window.localStorage.getItem(getStudentActiveKey(sid));
      if (activeId === sessionId) {
        window.localStorage.removeItem(getStudentActiveKey(sid));
      }
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

export async function flushOfflineExamQueue(
  sessionId: string,
  options?: { urgentOnly?: boolean }
): Promise<{
  synced: boolean;
  submitted: boolean;
  wasReset?: boolean;
  resetReason?: string;
  session?: StudentExamSession;
}> {
  const snap = loadOfflineExamSnapshot(sessionId);
  if (!snap) {
    return { synced: false, submitted: false };
  }

  const hasQueuedViolations = Array.isArray(snap.queuedViolations) && snap.queuedViolations.length > 0;
  if (options?.urgentOnly && !snap.pendingFinish && !hasQueuedViolations) {
    return { synced: true, submitted: false };
  }
  if (!snap.dirtyAnswers && !hasQueuedViolations && !snap.pendingFinish) {
    return { synced: true, submitted: false };
  }

  if (snap.pendingFinish) {
    try {
      const res = await finishExamSession(sessionId, {
        answers: snap.answers,
        doubtfulAnswers: snap.doubtfulAnswers,
        violations: snap.queuedViolations,
        offlineQueued: true,
      });
      if (res?.session) {
        clearOfflineExamSnapshot(sessionId, snap.studentId);
        return { synced: true, submitted: true, session: res.session };
      }
    } catch (err) {
      const timeState = await fetchServerTime(sessionId);
      if (!timeState.isOfflineFallback && timeState.isReset) {
        clearOfflineExamSnapshot(sessionId, snap.studentId);
        return { synced: false, submitted: false, wasReset: true, resetReason: timeState.resetReason };
      }
      if (!timeState.isOfflineFallback && timeState.status === 'SUBMITTED') {
        clearOfflineExamSnapshot(sessionId, snap.studentId);
        return { synced: true, submitted: true, session: snap.session };
      }
      throw err;
    }
    return { synced: false, submitted: false };
  }

  try {
    const syncRes = await syncExamSessionData(sessionId, {
      answers: snap.answers,
      doubtfulAnswers: snap.doubtfulAnswers,
      remainingSeconds: snap.lastRemainingSeconds,
      violations: snap.queuedViolations,
    });

    if (syncRes?.session) {
      const latest = loadOfflineExamSnapshot(sessionId);
      if (latest) {
        const sentViolationIds = new Set((snap.queuedViolations || []).map(v => v.id));
        saveActiveExamSnapshot({
          ...latest,
          dirtyAnswers: false,
          queuedViolations: (latest.queuedViolations || []).filter(v => !sentViolationIds.has(v.id)),
          session: syncRes.session,
        });
      }
      return { synced: true, submitted: false, session: syncRes.session };
    }
  } catch (err) {
    const timeState = await fetchServerTime(sessionId);
    if (!timeState.isOfflineFallback && timeState.isReset) {
      clearOfflineExamSnapshot(sessionId, snap.studentId);
      return { synced: false, submitted: false, wasReset: true, resetReason: timeState.resetReason };
    }
    throw err;
  }

  return { synced: false, submitted: false };
}

export function saveStudentPortalCache(studentId: string, patch: Partial<StudentPortalOfflineCache>): void {
  if (typeof window === 'undefined' || !window.localStorage || !studentId) return;
  try {
    const existing = loadStudentPortalCache(studentId);
    const next: StudentPortalOfflineCache = {
      schedules: patch.schedules ?? existing?.schedules ?? [],
      config: patch.config ?? existing?.config,
      scoreRecapItems: patch.scoreRecapItems ?? existing?.scoreRecapItems,
      showScoreAfterSubmit: patch.showScoreAfterSubmit ?? existing?.showScoreAfterSubmit,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(getPortalCacheKey(studentId), JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
}

export function loadStudentPortalCache(studentId: string): StudentPortalOfflineCache | null {
  if (typeof window === 'undefined' || !window.localStorage || !studentId) return null;
  try {
    const raw = window.localStorage.getItem(getPortalCacheKey(studentId));
    if (!raw) return null;
    return JSON.parse(raw) as StudentPortalOfflineCache;
  } catch {
    return null;
  }
}
