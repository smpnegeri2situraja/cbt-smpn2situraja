import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Student,
  ExamSchedule,
  Question,
  SystemConfig,
  StudentExamSession,
  ViolationRecord,
} from '../types/cbt.ts';
import {
  syncExamSessionData,
  reportExamViolation,
  finishExamSession,
  analyzeAIProctorSnapshot,
  fetchServerTime,
  sendExamHeartbeat,
  subscribeRealtimeStream,
} from '../utils/api.ts';
import { tryParseJsonResponse } from '../utils/httpSafe.ts';
import {
  saveActiveExamSnapshot,
  loadOfflineExamSnapshot,
  updateOfflineAnswersSnapshot,
  markOfflineServerAnchor,
  queueOfflineViolation,
  markPendingOfflineFinish,
  clearOfflineExamSnapshot,
  flushOfflineExamQueue,
} from '../utils/offlineExamSync.ts';
import {
  playViolationAlarm,
  requestExamFullscreen,
  isFullscreen,
} from '../utils/antiCheat.ts';
import {
  ShieldAlert,
  Loader2,
  Lock,
  CheckCircle2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Grid,
  Check,
  Send,
  Camera,
  Eye,
  Type,
  Minimize2,
  Maximize2,
  Volume2,
  Video,
  FileText,
  Layers,
  Flag,
  Wifi,
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import { MathRenderer, RichContentRenderer } from './MathRenderer.tsx';
import { richTextToPlainText } from '../utils/richText.ts';
import { ExamCountdownTimer, formatExamTime } from './ExamCountdownTimer.tsx';
import { DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';

interface ExamRunnerProps {
  student: Student;
  schedule: ExamSchedule;
  questions: Question[];
  initialSession: StudentExamSession;
  config: SystemConfig;
  onExit: () => void;
}

export const ExamRunner: React.FC<ExamRunnerProps> = ({
  student,
  schedule,
  questions,
  initialSession,
  config,
  onExit,
}) => {
  const [session, setSession] = useState<StudentExamSession>(() => {
    const cached = loadOfflineExamSnapshot(initialSession.id);
    if (cached && (cached.dirtyAnswers || (cached.queuedViolations && cached.queuedViolations.length > 0))) {
      return {
        ...initialSession,
        answers: { ...(initialSession.answers || {}), ...(cached.answers || {}) },
        doubtfulAnswers: { ...(initialSession.doubtfulAnswers || {}), ...(cached.doubtfulAnswers || {}) },
        violations:
          (cached.session?.violations?.length || 0) > (initialSession.violations?.length || 0)
            ? cached.session.violations
            : initialSession.violations,
      };
    }
    return initialSession;
  });
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>(() => {
    const cached = loadOfflineExamSnapshot(initialSession.id);
    if (
      cached &&
      cached.answers &&
      (cached.dirtyAnswers || Object.keys(cached.answers).length >= Object.keys(initialSession.answers || {}).length)
    ) {
      return { ...(initialSession.answers || {}), ...cached.answers };
    }
    return initialSession.answers || {};
  });
  const [doubtfuls, setDoubtfuls] = useState<Record<string, boolean>>(() => {
    const cached = loadOfflineExamSnapshot(initialSession.id);
    if (cached && cached.doubtfulAnswers) {
      return { ...(initialSession.doubtfulAnswers || {}), ...cached.doubtfulAnswers };
    }
    return initialSession.doubtfulAnswers || {};
  });
  const [isLocked, setIsLocked] = useState(initialSession.status === 'LOCKED');
  const [isSubmitted, setIsSubmitted] = useState(initialSession.status === 'SUBMITTED');
  const initialRemainingSeconds = Math.max(
    0,
    initialSession.remainingSeconds ?? schedule.durationMinutes * 60
  );
  const [syncedRemainingSec, setSyncedRemainingSec] = useState<number>(initialRemainingSeconds);
  const [timerSyncRevision, setTimerSyncRevision] = useState<number>(0);
  const [isAutoSubmitting, setIsAutoSubmitting] = useState<boolean>(false);
  const [fullscreenWarning, setFullscreenWarning] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [fontSize, setFontSize] = useState<'normal' | 'large' | 'xl'>('normal');
  const [savingStatus, setSavingStatus] = useState<string>('Tersimpan');
  const [recentWarning, setRecentWarning] = useState<string | null>(null);
  const [isOfflineMode, setIsOfflineMode] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [hasPendingOfflineSync, setHasPendingOfflineSync] = useState<boolean>(() => {
    const cached = loadOfflineExamSnapshot(initialSession.id);
    return Boolean(cached && (cached.dirtyAnswers || (cached.queuedViolations && cached.queuedViolations.length > 0) || cached.pendingFinish));
  });
  const [pendingOfflineSubmit, setPendingOfflineSubmit] = useState<boolean>(() => {
    const cached = loadOfflineExamSnapshot(initialSession.id);
    return Boolean(cached?.pendingFinish);
  });
  const [finishErrorMsg, setFinishErrorMsg] = useState<string | null>(null);
  const [isFlushingOffline, setIsFlushingOffline] = useState<boolean>(false);

  // Server-Synchronized Countdown Timer & Anti-Clock Manipulation State
  const [syncLatencyMs, setSyncLatencyMs] = useState<number | null>(null);
  const [isTimeSyncing, setIsTimeSyncing] = useState<boolean>(false);
  const [clockTamperNotice, setClockTamperNotice] = useState<string | null>(null);
  const [liveRemainingSec, setLiveRemainingSec] = useState<number>(initialRemainingSeconds);
  const [finishLockMin, setFinishLockMin] = useState<number>(() => {
    const raw = schedule.finishLockMinutesBeforeEnd ?? config.finishLockMinutesBeforeEnd ?? 15;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(600, Math.round(parsed))) : 15;
  });
  const [scheduleRemainingAnchor, setScheduleRemainingAnchor] = useState<{
    scheduleRemainingSec: number | null;
    durationRemainingAnchorSec: number;
  }>(() => {
    let initialSchedRem: number | null = null;
    try {
      if (schedule.endTime) {
        const tzOffset = Number.isFinite(Number(config.timezoneOffsetMinutes))
          ? Number(config.timezoneOffsetMinutes)
          : new Date().getTimezoneOffset();
        let effectiveEndTime = schedule.endTime;
        if (
          config.useSessionSystem &&
          schedule.autoScheduleMode !== true &&
          schedule.sessionShift &&
          schedule.sessionShift !== 'Sesi 0'
        ) {
          const matched = (config.sessionSchedules || []).find(
            ss => ss.sessionKey === schedule.sessionShift
          );
          if (matched?.endTime) {
            effectiveEndTime = matched.endTime;
          }
        }
        const dateStr = schedule.endDate || schedule.date;
        const dMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
        const tMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(effectiveEndTime || '').trim());
        if (dMatch && tMatch) {
          const endMs =
            Date.UTC(
              Number(dMatch[1]),
              Number(dMatch[2]) - 1,
              Number(dMatch[3]),
              Number(tMatch[1]),
              Number(tMatch[2]),
              tMatch[3] ? Number(tMatch[3]) : 0
            ) +
            tzOffset * 60_000;
          if (endMs > Date.now()) {
            initialSchedRem = Math.max(0, Math.floor((endMs - Date.now()) / 1000));
          }
        }
      }
    } catch {
      initialSchedRem = null;
    }
    return {
      scheduleRemainingSec: initialSchedRem,
      durationRemainingAnchorSec: initialRemainingSeconds,
    };
  });
  const remainingSecRef = useRef<number>(initialRemainingSeconds);
  const answersRef = useRef<Record<string, any>>(answers);
  const doubtfulsRef = useRef<Record<string, boolean>>(doubtfuls);
  const autoSubmittingRef = useRef<boolean>(false);
  const isSubmittedRef = useRef<boolean>(initialSession.status === 'SUBMITTED');
  const isLockedRef = useRef<boolean>(initialSession.status === 'LOCKED');
  const autoSubmitRetryTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const warningClearTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clockNoticeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFlaggedClockDiffMsRef = useRef<number | null>(null);
  const lastClockViolationAtRef = useRef<number>(0);
  const lastNavViolationAtRef = useRef<number>(0);
  const pendingWarningOnReturnRef = useRef<string | null>(null);
  const sessionViolationsRef = useRef<ViolationRecord[]>(initialSession.violations || []);
  const [lastAutoSyncAt, setLastAutoSyncAt] = useState<number | null>(null);
  const [isAutoSyncingDb, setIsAutoSyncingDb] = useState<boolean>(false);
  const [resetByAdminInfo, setResetByAdminInfo] = useState<{ reason: string } | null>(null);
  const isResetRef = useRef<boolean>(false);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    doubtfulsRef.current = doubtfuls;
  }, [doubtfuls]);

  useEffect(() => {
    isSubmittedRef.current = isSubmitted;
  }, [isSubmitted]);

  useEffect(() => {
    isLockedRef.current = isLocked;
  }, [isLocked]);

  useEffect(() => {
    sessionViolationsRef.current = session.violations || [];
  }, [session.violations]);

  useEffect(() => {
    return () => {
      if (autoSubmitRetryTimeoutRef.current) {
        clearTimeout(autoSubmitRetryTimeoutRef.current);
      }
      if (warningClearTimeoutRef.current) {
        clearTimeout(warningClearTimeoutRef.current);
      }
      if (clockNoticeTimeoutRef.current) {
        clearTimeout(clockNoticeTimeoutRef.current);
      }
    };
  }, []);

  // Broadcast banner
  const [roomBroadcast, setRoomBroadcast] = useState<string | null>(null);

  // AI proctoring camera
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [aiProctorStatus, setAiProctorStatus] = useState<'NORMAL' | 'SUSPICIOUS' | 'WARNING'>('NORMAL');
  const [camMinimized, setCamMinimized] = useState(false);

  const currentQ = questions[currentIndex] || questions[0];

  // Ensure durable local offline snapshot exists as soon as ExamRunner mounts
  useEffect(() => {
    if (isSubmitted) {
      clearOfflineExamSnapshot(session.id, student.id);
      return;
    }
    const existing = loadOfflineExamSnapshot(session.id);
    saveActiveExamSnapshot({
      sessionId: session.id,
      studentId: student.id,
      scheduleId: schedule.id,
      student,
      session: {
        ...session,
        answers: answersRef.current,
        doubtfulAnswers: doubtfulsRef.current,
      },
      schedule,
      questions,
      config,
      answers: answersRef.current,
      doubtfulAnswers: doubtfulsRef.current,
      queuedViolations: existing?.queuedViolations || [],
      dirtyAnswers: existing?.dirtyAnswers || false,
      pendingFinish: existing?.pendingFinish || false,
      pendingFinishAt: existing?.pendingFinishAt,
      lastServerAnchorMs: existing?.lastServerAnchorMs || Date.now(),
      lastRemainingSeconds: remainingSecRef.current,
      updatedAt: Date.now(),
    });
  }, [session.id, student.id, schedule.id, isSubmitted]);

  // 1. Handlers for Auto-Submit, Remote Force Close, Remote Reset, and Violation Reporting
  const handleRemoteSessionReset = useCallback(
    (reason?: string) => {
      if (isResetRef.current) return;
      isResetRef.current = true;
      isSubmittedRef.current = true;
      isLockedRef.current = false;
      autoSubmittingRef.current = false;
      if (autoSubmitRetryTimeoutRef.current) {
        clearTimeout(autoSubmitRetryTimeoutRef.current);
      }
      clearOfflineExamSnapshot(session.id, student.id);
      setIsLocked(false);
      setFullscreenWarning(false);
      setConfirmModalOpen(false);
      setIsAutoSubmitting(false);
      setPendingOfflineSubmit(false);
      setHasPendingOfflineSync(false);
      setResetByAdminInfo({
        reason:
          String(reason || '').trim() ||
          'Sesi pengerjaan Anda direset mulai dari awal oleh Administrator CBT karena kendala perangkat.',
      });
    },
    [session.id, student.id]
  );

  const handleRemoteForceSubmit = useCallback(
    (authoritativeSession?: StudentExamSession) => {
      if (isResetRef.current || isSubmittedRef.current) return;
      isSubmittedRef.current = true;
      isLockedRef.current = false;
      autoSubmittingRef.current = false;
      if (autoSubmitRetryTimeoutRef.current) {
        clearTimeout(autoSubmitRetryTimeoutRef.current);
      }
      clearOfflineExamSnapshot(session.id, student.id);
      setIsLocked(false);
      setFullscreenWarning(false);
      setConfirmModalOpen(false);
      setIsAutoSubmitting(false);
      setPendingOfflineSubmit(false);
      setHasPendingOfflineSync(false);
      setIsOfflineMode(false);
      if (authoritativeSession) {
        setSession(authoritativeSession);
      }
      setIsSubmitted(true);
    },
    [session.id, student.id]
  );

  const handleAutoSubmit = useCallback(async () => {
    if (isSubmittedRef.current || isResetRef.current || autoSubmittingRef.current) return;
    autoSubmittingRef.current = true;
    setIsAutoSubmitting(true);
    try {
      const res = await finishExamSession(session.id, {
        answers: answersRef.current,
        doubtfulAnswers: doubtfulsRef.current,
        violations: sessionViolationsRef.current,
        offlineQueued: true,
      });
      clearOfflineExamSnapshot(session.id, student.id);
      setPendingOfflineSubmit(false);
      setHasPendingOfflineSync(false);
      setIsOfflineMode(false);
      setSession(res.session);
      setIsSubmitted(true);
      setConfirmModalOpen(false);
    } catch (e) {
      console.warn('Auto-submit tertunda (koneksi offline), menyimpan antrean lokal:', e);
      markPendingOfflineFinish(
        session.id,
        answersRef.current,
        doubtfulsRef.current,
        remainingSecRef.current
      );
      setPendingOfflineSubmit(true);
      setHasPendingOfflineSync(true);
      setIsOfflineMode(true);
      autoSubmittingRef.current = false;
      setIsAutoSubmitting(false);
      if (autoSubmitRetryTimeoutRef.current) {
        clearTimeout(autoSubmitRetryTimeoutRef.current);
      }
      autoSubmitRetryTimeoutRef.current = setTimeout(() => {
        if (!isSubmittedRef.current && (typeof navigator === 'undefined' || navigator.onLine)) {
          void handleAutoSubmit();
        }
      }, 5000);
    }
  }, [session.id, student.id]);

  const handleTimerTick = useCallback((seconds: number) => {
    remainingSecRef.current = seconds;
    setLiveRemainingSec(seconds);
  }, []);

  const showWarningToast = useCallback((message: string) => {
    setRecentWarning(message);
    if (warningClearTimeoutRef.current) {
      clearTimeout(warningClearTimeoutRef.current);
    }
    warningClearTimeoutRef.current = setTimeout(() => {
      setRecentWarning(null);
    }, 5000);
  }, []);

  const triggerViolation = useCallback(
    async (
      type: ViolationRecord['type'],
      message: string,
      options?: { skipNetworkSync?: boolean }
    ) => {
      if (isSubmittedRef.current || isResetRef.current || isLockedRef.current || autoSubmittingRef.current) return;

      const optimisticViolation: ViolationRecord = {
        id: `vio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type,
        message,
        timestamp: Date.now(),
      };

      const maxViolations = Math.max(1, config?.maxViolations || 3);
      const nextViolations = [...sessionViolationsRef.current, optimisticViolation];
      sessionViolationsRef.current = nextViolations;
      const reachedLockThreshold = nextViolations.length >= maxViolations;

      // Immediately record violation into exam session state so UI and session reflect it without delay
      setSession(prev => ({
        ...prev,
        violations:
          nextViolations.length >= (prev.violations?.length || 0)
            ? nextViolations
            : [...(prev.violations || []), optimisticViolation],
        status: reachedLockThreshold ? 'LOCKED' : prev.status,
        lockCount: reachedLockThreshold ? (prev.lockCount || 0) + 1 : prev.lockCount,
      }));

      if (reachedLockThreshold) {
        isLockedRef.current = true;
        setIsLocked(true);
        playViolationAlarm('lock');
      } else {
        playViolationAlarm('warning');
      }

      if (document.hidden) {
        pendingWarningOnReturnRef.current = message;
      }
      showWarningToast(message);

      if (options?.skipNetworkSync) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        queueOfflineViolation(session.id, optimisticViolation);
        setIsOfflineMode(true);
        setHasPendingOfflineSync(true);
        return;
      }

      try {
        const res = await reportExamViolation(session.id, type, message, undefined, {
          id: optimisticViolation.id,
          timestamp: optimisticViolation.timestamp,
        });
        setIsOfflineMode(false);
        if (res?.isLocked) {
          isLockedRef.current = true;
          playViolationAlarm('lock');
          setIsLocked(true);
        }
        if (Array.isArray(res?.violations)) {
          if (res.violations.length >= sessionViolationsRef.current.length) {
            sessionViolationsRef.current = res.violations;
          }
          setSession(prev => ({
            ...prev,
            violations:
              res.violations.length >= (prev.violations?.length || 0)
                ? res.violations
                : prev.violations,
            status: res.status || prev.status,
          }));
        }
      } catch (err) {
        console.warn('Pelanggaran disimpan ke antrean offline untuk disinkronkan saat koneksi kembali:', err);
        queueOfflineViolation(session.id, optimisticViolation);
        setIsOfflineMode(true);
        setHasPendingOfflineSync(true);
      }
    },
    [session.id, config?.maxViolations, showWarningToast]
  );

  const flushQueuedOfflineWork = useCallback(async (options?: { urgentOnly?: boolean }) => {
    if (isSubmittedRef.current || isResetRef.current) return false;
    const snap = loadOfflineExamSnapshot(session.id);
    if (!snap) return false;
    const hasViolations = Array.isArray(snap.queuedViolations) && snap.queuedViolations.length > 0;
    if (options?.urgentOnly && !snap.pendingFinish && !hasViolations) {
      return true;
    }
    const hasWork = snap.dirtyAnswers || hasViolations || snap.pendingFinish;
    if (!hasWork) {
      setHasPendingOfflineSync(false);
      return true;
    }

    setIsFlushingOffline(true);
    setSavingStatus('Menyinkronkan ke DB...');
    try {
      const result = await flushOfflineExamQueue(session.id, options);
      if (result.wasReset) {
        handleRemoteSessionReset(result.resetReason);
        return false;
      }
      if (result.submitted && result.session) {
        setPendingOfflineSubmit(false);
        setHasPendingOfflineSync(false);
        setIsOfflineMode(false);
        setSession(result.session);
        setIsSubmitted(true);
        setConfirmModalOpen(false);
        setSavingStatus('Tersimpan di Server');
        return true;
      }
      if (result.synced) {
        if (!options?.urgentOnly) {
          setHasPendingOfflineSync(false);
          setSavingStatus('Tersinkron ke DB');
        }
        setIsOfflineMode(false);
        setLastAutoSyncAt(Date.now());
        if (result.session) {
          setSession(prev => ({
            ...prev,
            status: result.session!.status,
            violations: result.session!.violations || prev.violations,
          }));
          if (result.session.status === 'IN_PROGRESS' && isLockedRef.current) {
            isLockedRef.current = false;
            setIsLocked(false);
          } else if (result.session.status === 'LOCKED' && !isLockedRef.current) {
            isLockedRef.current = true;
            setIsLocked(true);
          }
        }
        return true;
      }
    } catch {
      setIsOfflineMode(true);
      setHasPendingOfflineSync(true);
      setSavingStatus('Tersimpan Lokal (Offline)');
    } finally {
      setIsFlushingOffline(false);
    }
    return false;
  }, [session.id, handleRemoteSessionReset]);

  // 2. Real-Time Server-Synchronized Clock with 60s Tolerance & Offline-Safe Fallback
  const TIME_DIFF_TOLERANCE_SEC = 60;
  const syncWithServer = useCallback(async (isInitial = false) => {
    if (isSubmitted || isResetRef.current) return;
    setIsTimeSyncing(true);
    const t0 = performance.now();
    try {
      const syncData = await fetchServerTime(session.id);
      if (syncData.isOfflineFallback) {
        setIsOfflineMode(true);
        setSavingStatus(prev => (prev === 'Tersimpan' ? 'Mode Offline (Lokal)' : prev));
        return;
      }

      const rtt = performance.now() - t0;
      setSyncLatencyMs(Math.round(rtt));
      setIsOfflineMode(false);

      // 1) Check if Admin reset this student's exam attempt from scratch
      if (syncData.isReset || syncData.sessionNotFound) {
        handleRemoteSessionReset(syncData.resetReason);
        return;
      }

      // 2) Check if Admin already force-closed/submitted this session remotely
      if (syncData.status === 'SUBMITTED') {
        let latestSess: StudentExamSession | undefined;
        try {
          const sRes = await fetch(`/api/proctor/sessions?scheduleId=${encodeURIComponent(schedule.id)}`);
          if (sRes.ok) {
            const list = await tryParseJsonResponse<StudentExamSession[]>(sRes);
            if (Array.isArray(list)) {
              latestSess = list.find(s => s.id === session.id);
            }
          }
        } catch {
          // Use inline score summary if session fetch fails
        }
        handleRemoteForceSubmit(
          latestSess || {
            ...session,
            status: 'SUBMITTED',
            remainingSeconds: 0,
            finishedAt: syncData.finishedAt ?? Date.now(),
            score: syncData.score ?? session.score,
            totalPoints: syncData.totalPoints ?? session.totalPoints,
            gradePercentage: syncData.gradePercentage ?? session.gradePercentage,
          }
        );
        return;
      }

      // Only flush urgent items (violations / pending finish) during 10s heartbeat; regular answers batch-sync every 5 minutes
      void flushQueuedOfflineWork({ urgentOnly: true });

      if (syncData.status === 'IN_PROGRESS' && isLockedRef.current) {
        isLockedRef.current = false;
        setIsLocked(false);
        setRecentWarning('Sesi Anda telah dibuka kembali oleh Admin / Pengawas!');
        setTimeout(() => setRecentWarning(null), 5000);
      } else if (syncData.status === 'LOCKED' && !isLockedRef.current) {
        isLockedRef.current = true;
        setIsLocked(true);
      }

      // If server declares the active session expired, auto submit immediately
      if (syncData.isExpired) {
        setSyncedRemainingSec(0);
        setLiveRemainingSec(0);
        setTimerSyncRevision(r => r + 1);
        remainingSecRef.current = 0;
        handleAutoSubmit();
        return;
      }

      if (typeof syncData.finishLockMinutesBeforeEnd === 'number') {
        setFinishLockMin(Math.max(0, Math.min(600, Math.round(syncData.finishLockMinutesBeforeEnd))));
      }

      // Check participant device clock difference vs authoritative server clock (tolerance: <= 60 seconds)
      let clockViolationTriggeredThisSync = false;
      if (typeof syncData.serverTime === 'number') {
        const serverNowEstimateMs = syncData.serverTime + rtt / 2;
        const signedClockDiffMs = Date.now() - serverNowEstimateMs;
        const absClockDiffSec = Math.abs(signedClockDiffMs) / 1000;

        if (absClockDiffSec > TIME_DIFF_TOLERANCE_SEC) {
          const prevOffset = lastFlaggedClockDiffMsRef.current;
          const offsetChangedSignificantly =
            prevOffset === null || Math.abs(signedClockDiffMs - prevOffset) > 15_000;
          const cooldownElapsed = Date.now() - lastClockViolationAtRef.current >= 5 * 60 * 1000;

          if (offsetChangedSignificantly || cooldownElapsed) {
            lastFlaggedClockDiffMsRef.current = signedClockDiffMs;
            lastClockViolationAtRef.current = Date.now();
            clockViolationTriggeredThisSync = true;
            const diffRounded = Math.round(absClockDiffSec);
            const warningMsg = `Selisih waktu perangkat peserta dengan server (${diffRounded} detik) melebihi toleransi 60 detik! Pelanggaran tercatat dan waktu disinkronkan dengan server.`;
            setClockTamperNotice(warningMsg);
            triggerViolation('DEVTOOLS_ATTEMPT', warningMsg);
            if (clockNoticeTimeoutRef.current) clearTimeout(clockNoticeTimeoutRef.current);
            clockNoticeTimeoutRef.current = setTimeout(() => setClockTamperNotice(null), 6000);
          }
        } else {
          lastFlaggedClockDiffMsRef.current = null;
        }
      }

      if (typeof syncData.remainingSeconds === 'number') {
        const halfRttSec = Math.floor((rtt / 2) / 1000);
        const authoritativeRemaining = Math.max(0, syncData.remainingSeconds - halfRttSec);
        markOfflineServerAnchor(session.id, syncData.serverTime, authoritativeRemaining);

        setScheduleRemainingAnchor(prev => ({
          scheduleRemainingSec:
            syncData.scheduleRemainingSeconds !== undefined
              ? syncData.scheduleRemainingSeconds
              : prev.scheduleRemainingSec,
          durationRemainingAnchorSec: authoritativeRemaining,
        }));

        if (isInitial) {
          setSyncedRemainingSec(authoritativeRemaining);
          setLiveRemainingSec(authoritativeRemaining);
          setTimerSyncRevision(r => r + 1);
          remainingSecRef.current = authoritativeRemaining;
        } else {
          const localRemaining = remainingSecRef.current;
          const drift = localRemaining - authoritativeRemaining;
          const absDrift = Math.abs(drift);

          if (absDrift > TIME_DIFF_TOLERANCE_SEC) {
            const warningMsg = `Selisih waktu ujian peserta dengan server terdeteksi (${Math.round(absDrift)} detik, melebihi toleransi 60 detik)! Waktu ujian otomatis disinkronkan kembali dengan server pusat.`;
            setClockTamperNotice(warningMsg);
            if (!clockViolationTriggeredThisSync) {
              triggerViolation('DEVTOOLS_ATTEMPT', warningMsg);
            }
            setSyncedRemainingSec(authoritativeRemaining);
            setLiveRemainingSec(authoritativeRemaining);
            setTimerSyncRevision(r => r + 1);
            remainingSecRef.current = authoritativeRemaining;
            if (clockNoticeTimeoutRef.current) clearTimeout(clockNoticeTimeoutRef.current);
            clockNoticeTimeoutRef.current = setTimeout(() => setClockTamperNotice(null), 6000);
          } else if (absDrift >= 4) {
            setSyncedRemainingSec(authoritativeRemaining);
            setLiveRemainingSec(authoritativeRemaining);
            setTimerSyncRevision(r => r + 1);
            remainingSecRef.current = authoritativeRemaining;
          }
        }

        if (authoritativeRemaining <= 0) {
          handleAutoSubmit();
        }
      }
    } catch (err) {
      setIsOfflineMode(true);
      console.warn('Mode offline aktif sementara, timer dan penyimpanan jawaban berjalan lokal:', err);
    } finally {
      setIsTimeSyncing(false);
    }
  }, [isSubmitted, schedule.id, session, handleAutoSubmit, triggerViolation, flushQueuedOfflineWork, handleRemoteSessionReset, handleRemoteForceSubmit]);

  // Periodic server sync (every 10s), online/offline listeners, and immediate sync on focus
  useEffect(() => {
    if (isSubmitted) return;

    syncWithServer(true);

    const syncInterval = setInterval(() => {
      syncWithServer(false);
    }, 10000);

    const handleReactivation = () => {
      if (!document.hidden) {
        syncWithServer(false);
      }
    };

    const handleOnline = () => {
      setIsOfflineMode(false);
      void sendExamHeartbeat(session.id).catch(() => {});
      void flushQueuedOfflineWork({ urgentOnly: false }).then(() => {
        void syncWithServer(false);
      });
    };

    const handleOffline = () => {
      setIsOfflineMode(true);
      setSavingStatus('Tersimpan Lokal (Offline)');
    };

    const handlePageHide = () => {
      if (isSubmittedRef.current || isResetRef.current) return;
      const snap = loadOfflineExamSnapshot(session.id);
      if (!snap?.dirtyAnswers) return;
      if (typeof navigator !== 'undefined' && navigator.onLine && typeof navigator.sendBeacon === 'function') {
        try {
          const payload = JSON.stringify({
            sessionId: session.id,
            answers: answersRef.current,
            doubtfulAnswers: doubtfulsRef.current,
            remainingSeconds: remainingSecRef.current,
            violations: sessionViolationsRef.current,
          });
          navigator.sendBeacon('/api/exam/sync', new Blob([payload], { type: 'application/json' }));
        } catch {
          // Ignore beacon errors; localStorage cache retains answers
        }
      }
    };

    window.addEventListener('focus', handleReactivation);
    document.addEventListener('visibilitychange', handleReactivation);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(syncInterval);
      window.removeEventListener('focus', handleReactivation);
      document.removeEventListener('visibilitychange', handleReactivation);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [syncWithServer, isSubmitted, session.id, flushQueuedOfflineWork]);

  // 2b. Automatic Database Synchronization Every 5 Minutes (300.000 ms)
  const performFullDatabaseSync = useCallback(async () => {
    if (isSubmittedRef.current || autoSubmittingRef.current || isResetRef.current) return;
    setIsAutoSyncingDb(true);
    setSavingStatus('Sinkronisasi DB (5 Mnt)...');
    try {
      await syncExamSessionData(session.id, {
        answers: answersRef.current,
        doubtfulAnswers: doubtfulsRef.current,
        remainingSeconds: remainingSecRef.current,
        violations: sessionViolationsRef.current,
      });
      updateOfflineAnswersSnapshot(
        session.id,
        answersRef.current,
        doubtfulsRef.current,
        remainingSecRef.current,
        false
      );
      setLastAutoSyncAt(Date.now());
      setIsOfflineMode(false);
      setHasPendingOfflineSync(false);
      setSavingStatus('Tersinkron ke DB');
    } catch (err) {
      console.warn('Koneksi belum tersedia untuk sinkronisasi otomatis, disimpan lokal:', err);
      updateOfflineAnswersSnapshot(
        session.id,
        answersRef.current,
        doubtfulsRef.current,
        remainingSecRef.current,
        true
      );
      setIsOfflineMode(true);
      setHasPendingOfflineSync(true);
      setSavingStatus('Tersimpan Lokal (Offline)');
    } finally {
      setIsAutoSyncingDb(false);
    }
  }, [session.id]);

  useEffect(() => {
    if (isSubmitted) return;
    const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000;
    const autoSyncTimer = setInterval(() => {
      void performFullDatabaseSync();
    }, AUTO_SYNC_INTERVAL_MS);

    return () => {
      clearInterval(autoSyncTimer);
    };
  }, [isSubmitted, performFullDatabaseSync]);

  // 3. Real-Time SSE + Fallback Poll for Remote Admin/Proctor Unlock, Force Close, Reset & Broadcasts
  const checkLockAndBroadcasts = useCallback(async () => {
    if (isSubmittedRef.current || isResetRef.current) return;
    try {
      const res = await fetch(`/api/proctor/sessions?scheduleId=${encodeURIComponent(schedule.id)}`);
      if (!res.ok) return;
      const parsedSessions = await tryParseJsonResponse<StudentExamSession[]>(res);
      if (!Array.isArray(parsedSessions)) return;
      const mySession = parsedSessions.find(s => s.id === session.id);

      if (mySession) {
        if (mySession.status === 'IN_PROGRESS' && isLockedRef.current) {
          isLockedRef.current = false;
          setIsLocked(false);
          setSession(mySession);
          setRecentWarning('Sesi Anda telah dibuka kembali oleh Pengawas / Administrator CBT!');
          setTimeout(() => setRecentWarning(null), 5000);
        } else if (mySession.status === 'LOCKED' && !isLockedRef.current) {
          isLockedRef.current = true;
          setIsLocked(true);
          setSession(mySession);
        } else if (mySession.status === 'SUBMITTED' && !isSubmittedRef.current) {
          handleRemoteForceSubmit(mySession);
          return;
        }
      } else {
        const verifyState = await fetchServerTime(session.id);
        if (!verifyState.isOfflineFallback && (verifyState.isReset || verifyState.sessionNotFound)) {
          handleRemoteSessionReset(verifyState.resetReason);
          return;
        }
      }

      const bcRes = await fetch(`/api/proctor/broadcasts?roomName=${encodeURIComponent(student.roomName)}`);
      if (bcRes.ok) {
        const bcList = await tryParseJsonResponse<any[]>(bcRes);
        if (Array.isArray(bcList) && bcList.length > 0) {
          const latest = bcList[bcList.length - 1];
          const ts = latest.timestamp || latest.sentAt || 0;
          if (Date.now() - ts < 1000 * 60 * 3) {
            setRoomBroadcast(`${latest.sender || latest.senderName || 'Pengawas'}: "${latest.message}"`);
          }
        }
      }
      setIsOfflineMode(false);
    } catch {
      // Network jitter / offline
    }
  }, [schedule.id, session.id, student.roomName, handleRemoteForceSubmit, handleRemoteSessionReset]);

  useEffect(() => {
    if (isSubmitted || resetByAdminInfo) return;
    const unsubscribeSse = subscribeRealtimeStream(
      { sessionId: session.id, scheduleId: schedule.id, roomName: student.roomName },
      evt => {
        if (evt.type === 'session_reset' && (!evt.sessionId || evt.sessionId === session.id)) {
          void checkLockAndBroadcasts();
          return;
        }
        if (evt.type === 'session_unlocked' || evt.type === 'session_update' || evt.type === 'broadcast_new') {
          void checkLockAndBroadcasts();
        }
      }
    );

    const pollMs = isLocked ? 2500 : 6000;
    const pollInterval = setInterval(() => {
      void checkLockAndBroadcasts();
    }, pollMs);

    return () => {
      unsubscribeSse();
      clearInterval(pollInterval);
    };
  }, [session.id, schedule.id, isLocked, isSubmitted, resetByAdminInfo, student.roomName, checkLockAndBroadcasts]);

  // 5. Anti-Cheat Event Listeners (Tab switch, Window Blur, Navigation Away, Shortcuts, Fullscreen exit)
  useEffect(() => {
    const isExamGuardActive = () =>
      !isSubmittedRef.current && !isResetRef.current && !isLockedRef.current && !autoSubmittingRef.current;

    let blurCheckTimer: ReturnType<typeof setTimeout> | null = null;

    const clearPendingBlurCheck = () => {
      if (blurCheckTimer) {
        clearTimeout(blurCheckTimer);
        blurCheckTimer = null;
      }
    };

    const recordNavigationViolation = (
      type: 'TAB_SWITCH' | 'WINDOW_BLUR',
      message: string,
      options?: { useBeacon?: boolean }
    ) => {
      if (!isExamGuardActive()) return;
      const now = Date.now();
      if (now - lastNavViolationAtRef.current < 1200) {
        return;
      }
      lastNavViolationAtRef.current = now;

      let beaconSent = false;
      if (options?.useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          const payload = new Blob(
            [JSON.stringify({ sessionId: session.id, type, message })],
            { type: 'application/json' }
          );
          beaconSent = navigator.sendBeacon('/api/exam/violation', payload);
        } catch {
          beaconSent = false;
        }
      }

      void triggerViolation(type, message, { skipNetworkSync: beaconSent });
    };

    const handleVisibilityChange = () => {
      if (!isExamGuardActive()) return;

      if (document.hidden || document.visibilityState === 'hidden') {
        clearPendingBlurCheck();
        recordNavigationViolation(
          'TAB_SWITCH',
          'Terdeteksi menavigasi keluar dari tab ujian atau meminimalkan peramban!'
        );
      } else if (pendingWarningOnReturnRef.current) {
        const pendingMsg = pendingWarningOnReturnRef.current;
        pendingWarningOnReturnRef.current = null;
        showWarningToast(pendingMsg);
      }
    };

    const handleWindowBlur = () => {
      if (!isExamGuardActive()) return;

      clearPendingBlurCheck();
      // Defer slightly so if a tab switch triggers both blur + visibilitychange,
      // visibilitychange handles it once as TAB_SWITCH without double-counting.
      blurCheckTimer = setTimeout(() => {
        blurCheckTimer = null;
        if (!isExamGuardActive()) return;
        if (!document.hidden && !document.hasFocus()) {
          recordNavigationViolation(
            'WINDOW_BLUR',
            'Terdeteksi mencoba pindah jendela aplikasi atau membuka split-screen saat ujian aktif!'
          );
        }
      }, 150);
    };

    const handleWindowFocus = () => {
      clearPendingBlurCheck();
      if (pendingWarningOnReturnRef.current) {
        const pendingMsg = pendingWarningOnReturnRef.current;
        pendingWarningOnReturnRef.current = null;
        showWarningToast(pendingMsg);
      }
    };

    const handlePageHide = (e: PageTransitionEvent) => {
      if (!isExamGuardActive() || e.persisted) return;
      recordNavigationViolation(
        'TAB_SWITCH',
        'Terdeteksi meninggalkan atau menutup halaman ujian saat sesi aktif!',
        { useBeacon: true }
      );
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isExamGuardActive()) return;
      e.preventDefault();
      e.returnValue = '';
    };

    // Guard browser back/forward button during active exam
    try {
      if (isExamGuardActive() && !(window.history.state && window.history.state.cbtExamGuard)) {
        window.history.pushState({ cbtExamGuard: true }, '', window.location.href);
      }
    } catch {
      // Ignore history API restrictions in sandboxed environments
    }

    const handlePopState = () => {
      if (!isExamGuardActive()) return;
      try {
        window.history.pushState({ cbtExamGuard: true }, '', window.location.href);
      } catch {
        // Ignore history restrictions
      }
      recordNavigationViolation(
        'TAB_SWITCH',
        'Terdeteksi mencoba menavigasi kembali keluar dari halaman ujian!'
      );
    };

    const handleFullscreenChange = () => {
      if (config.lockscreenStrict && !isFullscreen() && isExamGuardActive()) {
        setFullscreenWarning(true);
        void triggerViolation(
          'FULLSCREEN_EXIT',
          'Terdeteksi keluar dari mode layar penuh (Fullscreen Exit)!'
        );
      } else {
        setFullscreenWarning(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Block common forbidden shortcuts
      const key = e.key;
      const isCtrl = e.ctrlKey || e.metaKey;

      if (
        key === 'F12' ||
        key === 'F11' ||
        (isCtrl && (key === 'c' || key === 'C' || key === 'v' || key === 'V' || key === 'u' || key === 'U' || key === 'p' || key === 'P' || key === 's' || key === 'S')) ||
        (isCtrl && e.shiftKey && (key === 'I' || key === 'i' || key === 'J' || key === 'j' || key === 'C' || key === 'c'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        void triggerViolation(
          'SHORTCUT_BLOCKED',
          `Kombinasi tombol terlarang '${e.ctrlKey ? 'Ctrl+' : ''}${key}' diblokir oleh sistem anti-curang.`
        );
      }

      // Keyboard navigation for exam answering (A, B, C, D, E)
      if (!isLocked && !isSubmitted && currentQ?.type === 'pg' && !isCtrl && !e.altKey) {
        const upper = key.toUpperCase();
        if (['A', 'B', 'C', 'D', 'E'].includes(upper)) {
          const opt = currentQ.options?.find(o => o.id === upper);
          if (opt) {
            handleSelectOption(currentQ.id, upper);
          }
        }
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      if (config.blockRightClick) {
        e.preventDefault();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('popstate', handlePopState);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('contextmenu', handleContextMenu);

    return () => {
      clearPendingBlurCheck();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('popstate', handlePopState);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('contextmenu', handleContextMenu);
    };
  }, [
    config.lockscreenStrict,
    config.blockRightClick,
    isSubmitted,
    isLocked,
    session.id,
    triggerViolation,
    showWarningToast,
    currentQ,
  ]);

  // 6. Lightweight AI Proctoring WebCam Capture
  useEffect(() => {
    let stream: MediaStream | null = null;
    let captureInterval: NodeJS.Timeout | null = null;

    if (config.aiProctoringEnabled && !isSubmitted) {
      navigator.mediaDevices
        ?.getUserMedia({
          video: { width: 320, height: 240, frameRate: 10 },
          audio: false,
        })
        .then(s => {
          stream = s;
          setCameraActive(true);
          if (videoRef.current) {
            videoRef.current.srcObject = s;
          }

          // Periodic lightweight snapshot analysis
          const intervalMs = (config.aiProctoringIntervalSec || 45) * 1000;
          captureInterval = setInterval(() => {
            if (videoRef.current && !isLocked && !isSubmitted) {
              try {
                const canvas = document.createElement('canvas');
                canvas.width = 240;
                canvas.height = 180;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                  ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
                  const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
                  analyzeAIProctorSnapshot(session.id, dataUrl).then(res => {
                    if (res && res.status) {
                      setAiProctorStatus(res.status);
                      if (res.status === 'WARNING') {
                        triggerViolation('AI_PROCTOR_SUSPICIOUS', `AI Proctor: ${res.note}`);
                      }
                    }
                  });
                }
              } catch (e) {
                // Ignore canvas errors
              }
            }
          }, intervalMs);
        })
        .catch(err => {
          console.warn('Camera access denied or not present for AI proctoring:', err);
        });
    }

    return () => {
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
      }
      if (captureInterval) clearInterval(captureInterval);
    };
  }, [config.aiProctoringEnabled, config.aiProctoringIntervalSec, isSubmitted, isLocked, session.id, triggerViolation]);

  // Handle Answer Selection with localStorage-first caching (synced to DB every 5 minutes or on submit)
  const persistAnswerWithOfflineSupport = async (
    _qId: string,
    _val: any,
    _isDoubtful: boolean,
    nextAnswersMap: Record<string, any>,
    nextDoubtfulsMap: Record<string, boolean>
  ) => {
    updateOfflineAnswersSnapshot(
      session.id,
      nextAnswersMap,
      nextDoubtfulsMap,
      remainingSecRef.current,
      true
    );
    setHasPendingOfflineSync(true);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOfflineMode(true);
      setSavingStatus('Tersimpan Lokal (Offline)');
      return;
    }

    setIsOfflineMode(false);
    setSavingStatus('Tersimpan di Perangkat (Sync 5 Mnt)');
  };

  const handleSelectOption = async (qId: string, optionId: string) => {
    const isDoubtful = Boolean(doubtfuls[qId]);
    const nextAnswers = { ...answersRef.current, [qId]: optionId };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    await persistAnswerWithOfflineSupport(qId, optionId, isDoubtful, nextAnswers, doubtfulsRef.current);
  };

  const handleToggleComplexOption = async (qId: string, optionId: string) => {
    const currentList = Array.isArray(answersRef.current[qId]) ? (answersRef.current[qId] as string[]) : [];
    const updatedList = currentList.includes(optionId)
      ? currentList.filter(o => o !== optionId)
      : [...currentList, optionId];
    const nextAnswers = { ...answersRef.current, [qId]: updatedList };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    await persistAnswerWithOfflineSupport(
      qId,
      updatedList,
      Boolean(doubtfulsRef.current[qId]),
      nextAnswers,
      doubtfulsRef.current
    );
  };

  const handleEssayChange = async (qId: string, text: string) => {
    const nextAnswers = { ...answersRef.current, [qId]: text };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    await persistAnswerWithOfflineSupport(
      qId,
      text,
      Boolean(doubtfulsRef.current[qId]),
      nextAnswers,
      doubtfulsRef.current
    );
  };

  const handleMatchingSelect = async (qId: string, pairId: string, value: string) => {
    const raw = answersRef.current[qId];
    const current: Record<string, string> =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? { ...(raw as Record<string, string>) }
        : {};
    if (value.trim() === '') {
      delete current[pairId];
    } else {
      current[pairId] = value;
    }
    const nextAnswers = { ...answersRef.current, [qId]: current };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    await persistAnswerWithOfflineSupport(
      qId,
      current,
      Boolean(doubtfulsRef.current[qId]),
      nextAnswers,
      doubtfulsRef.current
    );
  };

  const handleTrueFalseSelect = async (qId: string, itemId: string, value: boolean) => {
    const raw = answersRef.current[qId];
    const current: Record<string, boolean> =
      typeof raw === 'object' && raw !== null && !Array.isArray(raw)
        ? { ...(raw as Record<string, boolean>) }
        : {};
    current[itemId] = value;
    const nextAnswers = { ...answersRef.current, [qId]: current };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    await persistAnswerWithOfflineSupport(
      qId,
      current,
      Boolean(doubtfulsRef.current[qId]),
      nextAnswers,
      doubtfulsRef.current
    );
  };

  const handleShortAnswerChange = async (qId: string, text: string) => {
    const nextAnswers = { ...answersRef.current, [qId]: text };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    await persistAnswerWithOfflineSupport(
      qId,
      text,
      Boolean(doubtfulsRef.current[qId]),
      nextAnswers,
      doubtfulsRef.current
    );
  };

  const handleToggleDoubtful = async (qId: string) => {
    const nextVal = !doubtfulsRef.current[qId];
    const nextDoubtfuls = { ...doubtfulsRef.current, [qId]: nextVal };
    doubtfulsRef.current = nextDoubtfuls;
    setDoubtfuls(nextDoubtfuls);
    const currentAns = answersRef.current[qId] !== undefined ? answersRef.current[qId] : '';
    await persistAnswerWithOfflineSupport(
      qId,
      currentAns,
      nextVal,
      answersRef.current,
      nextDoubtfuls
    );
  };

  const handleJumpToFirstDoubtful = () => {
    const firstDoubtIdx = questions.findIndex(q => Boolean(doubtfuls[q.id]));
    if (firstDoubtIdx !== -1) {
      setCurrentIndex(firstDoubtIdx);
      setConfirmModalOpen(false);
      setDrawerOpen(false);
    }
  };

  const handleConfirmFinish = async () => {
    if (autoSubmittingRef.current || isSubmittedRef.current) return;
    setFinishErrorMsg(null);
    autoSubmittingRef.current = true;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      markPendingOfflineFinish(
        session.id,
        answersRef.current,
        doubtfulsRef.current,
        remainingSecRef.current
      );
      setPendingOfflineSubmit(true);
      setHasPendingOfflineSync(true);
      setIsOfflineMode(true);
      setConfirmModalOpen(false);
      autoSubmittingRef.current = false;
      return;
    }

    try {
      const res = await finishExamSession(session.id, {
        answers: answersRef.current,
        doubtfulAnswers: doubtfulsRef.current,
        violations: sessionViolationsRef.current,
      });
      clearOfflineExamSnapshot(session.id, student.id);
      setPendingOfflineSubmit(false);
      setHasPendingOfflineSync(false);
      setIsOfflineMode(false);
      setSession(res.session);
      setIsSubmitted(true);
      setConfirmModalOpen(false);
    } catch (e: any) {
      autoSubmittingRef.current = false;
      const msg = String(e?.message || '');
      const isNetworkErr =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        e instanceof TypeError ||
        /failed to fetch|network|load failed/i.test(msg);

      if (isNetworkErr) {
        markPendingOfflineFinish(
          session.id,
          answersRef.current,
          doubtfulsRef.current,
          remainingSecRef.current
        );
        setPendingOfflineSubmit(true);
        setHasPendingOfflineSync(true);
        setIsOfflineMode(true);
        setConfirmModalOpen(false);
      } else {
        setFinishErrorMsg(msg || 'Gagal mengirim ujian. Silakan coba lagi.');
      }
    }
  };

  const hasQuestionAnswer = (v: any): boolean => {
    if (v === undefined || v === null) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') {
      return Object.values(v).some(val => {
        if (typeof val === 'boolean') return true;
        if (typeof val === 'string') return val.trim() !== '';
        return val !== undefined && val !== null;
      });
    }
    return String(v).trim() !== '';
  };

  // Count answered vs unanswered
  const answeredCount = questions.filter(q => hasQuestionAnswer(answers[q.id])).length;
  const doubtfulCount = Object.values(doubtfuls).filter(Boolean).length;
  const unansweredCount = questions.length - answeredCount;

  // Finish button lock computation (disabled from start until finishLockMin minutes before duration or schedule end)
  const elapsedSinceAnchorSec = Math.max(
    0,
    scheduleRemainingAnchor.durationRemainingAnchorSec - liveRemainingSec
  );
  const liveScheduleRemainingSec =
    scheduleRemainingAnchor.scheduleRemainingSec !== null
      ? Math.max(0, scheduleRemainingAnchor.scheduleRemainingSec - elapsedSinceAnchorSec)
      : null;
  const effectiveRemainingForFinishSec =
    liveScheduleRemainingSec !== null
      ? Math.min(liveRemainingSec, liveScheduleRemainingSec)
      : liveRemainingSec;
  const lockThresholdSec = finishLockMin * 60;
  const canFinishExam =
    lockThresholdSec <= 0 ||
    liveRemainingSec <= 0 ||
    effectiveRemainingForFinishSec <= lockThresholdSec;
  const finishUnlockRemainingSec = canFinishExam
    ? 0
    : Math.max(0, effectiveRemainingForFinishSec - lockThresholdSec);

  // Render Admin Session Reset Screen (when Admin resets student attempt from scratch)
  if (resetByAdminInfo) {
    return (
      <div className="min-h-screen bg-[#f6f8fb] text-slate-800 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white rounded-2xl p-6 sm:p-8 border border-amber-200 shadow-sm text-center space-y-5">
          <div className="w-16 h-16 bg-amber-50 text-amber-600 border border-amber-200 rounded-2xl flex items-center justify-center mx-auto">
            <RefreshCw className="w-8 h-8" />
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-700 mb-1.5">
              Reset Sesi oleh Administrator
            </p>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Pengerjaan Ujian Direset Dari Awal
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
              Sesi ujian Anda untuk mata pelajaran <strong>{schedule.subjectName}</strong> telah direset mulai dari awal oleh Administrator CBT agar Anda dapat mengulang pengerjaan dengan lancar.
            </p>
          </div>

          <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 text-left text-xs text-amber-950 space-y-1">
            <div className="font-semibold">Keterangan Reset</div>
            <div className="text-slate-700 leading-relaxed">{resetByAdminInfo.reason}</div>
          </div>

          <button
            type="button"
            onClick={onExit}
            className="w-full min-h-[46px] py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl transition-colors cursor-pointer"
          >
            Kembali ke Portal &amp; Mulai Ujian Baru
          </button>
        </div>
      </div>
    );
  }

  // Render Post-Exam Submitted Screen
  if (isSubmitted) {
    const kkm = schedule.kkm || 75;
    const isPassed = (session.gradePercentage || 0) >= kkm;

    return (
      <div className="min-h-screen bg-[#f6f8fb] text-slate-800 flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white rounded-2xl p-6 sm:p-8 border border-slate-200 shadow-sm text-center space-y-5">
          <div className="w-16 h-16 bg-emerald-50 text-emerald-600 border border-emerald-200 rounded-2xl flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-9 h-9" />
          </div>

          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              Ujian Berhasil Diselesaikan
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Jawaban Anda untuk mata pelajaran <strong>{schedule.subjectName}</strong> telah tersimpan aman di server pusat.
            </p>
          </div>

          {/* Student & Score card if permitted */}
          <div className="bg-slate-50 rounded-xl p-4 sm:p-5 border border-slate-200 text-left space-y-2.5 text-xs text-slate-700">
            <div className="flex justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="text-slate-500">Nama Peserta</span>
              <span className="font-semibold text-slate-900 text-right">{student.name}</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="text-slate-500">Nomor Peserta / NISN</span>
              <span className="font-mono tabular-nums text-slate-800">{student.noPeserta} ({student.nisn})</span>
            </div>
            <div className="flex justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="text-slate-500">Waktu Selesai</span>
              <span className="font-mono tabular-nums text-slate-800">
                {new Date(session.finishedAt || Date.now()).toLocaleTimeString('id-ID')} WIB
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">Pelanggaran Tercatat</span>
              <span className={`font-mono tabular-nums font-semibold ${session.violations.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                {session.violations.length} Kali
              </span>
            </div>

            {config.showScoreAfterSubmit && (
              <div className="mt-3 pt-4 border-t border-slate-200 text-center">
                <span className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold block mb-1">
                  Nilai Perolehan CBT
                </span>
                <div className="text-4xl sm:text-5xl font-bold font-mono tabular-nums text-blue-600">
                  {session.gradePercentage ?? 0}
                </div>
                <div className="text-xs mt-1.5 font-semibold">
                  Status:{' '}
                  {isPassed ? (
                    <span className="text-emerald-700">Tuntas (KKM {kkm})</span>
                  ) : (
                    <span className="text-amber-700">Belum Tuntas (KKM {kkm})</span>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onExit}
            className="w-full min-h-[46px] py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-xl transition-colors cursor-pointer"
          >
            Kembali ke Beranda Peserta
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f6f8fb] text-slate-800 flex flex-col select-none">
      {/* 1. BROADCAST NOTIFICATION BANNER */}
      {roomBroadcast && (
        <div className="bg-amber-600 text-white px-4 py-2 text-xs font-semibold flex items-center justify-between shadow-sm">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>PENGUMUMAN PENGAWAS: {roomBroadcast}</span>
          </div>
          <button
            onClick={() => setRoomBroadcast(null)}
            className="text-amber-100 hover:text-white underline ml-4 text-[11px] cursor-pointer"
          >
            Tutup
          </button>
        </div>
      )}

      {/* 2. RECENT VIOLATION TOAST ALERT */}
      {recentWarning && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-rose-600 text-white px-6 py-3 rounded-2xl shadow-xl flex items-center space-x-3 text-xs font-bold border border-white/30">
          <ShieldAlert className="w-5 h-5 shrink-0" />
          <span>{recentWarning}</span>
        </div>
      )}

      {/* 2b. CLOCK TAMPER / MANIPULATION ALERT */}
      {clockTamperNotice && (
        <div className="fixed top-36 left-1/2 -translate-x-1/2 z-50 bg-rose-700 text-white px-6 py-3.5 rounded-2xl shadow-xl flex items-center space-x-3 text-xs font-bold border border-amber-300 max-w-lg text-center">
          <AlertTriangle className="w-6 h-6 shrink-0 text-amber-300" />
          <span>{clockTamperNotice}</span>
        </div>
      )}

      {/* 2c. AUTO-SUBMITTING ON TIME EXPIRATION OVERLAY */}
      {isAutoSubmitting && !isSubmitted && (
        <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-sm w-full bg-white rounded-3xl p-6 border border-slate-200 shadow-2xl text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
            <h3 className="text-base font-bold text-slate-900">Waktu Ujian Habis</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Sesi ujian telah berakhir. Sistem sedang mengirim dan menyimpan seluruh jawaban Anda secara otomatis...
            </p>
          </div>
        </div>
      )}

      {/* 3. FULLSCREEN EXIT RESTORATION MODAL */}
      {fullscreenWarning && !isLocked && (
        <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-slate-800 rounded-3xl p-6 text-center border-2 border-rose-500 shadow-2xl space-y-4">
            <div className="w-16 h-16 bg-rose-500/20 text-rose-500 rounded-full flex items-center justify-center mx-auto">
              <ShieldAlert className="w-10 h-10" />
            </div>
            <h2 className="text-xl font-bold text-white">Mode Layar Penuh Terputus!</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Sistem mendeteksi Anda keluar dari layar penuh. Untuk menjaga integritas ujian, Anda wajib mengaktifkan kembali mode layar penuh.
            </p>
            <button
              onClick={async () => {
                try {
                  await requestExamFullscreen();
                  setFullscreenWarning(false);
                } catch {
                  setFullscreenWarning(false);
                }
              }}
              className="w-full py-3 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-sm"
            >
              KEMBALIKAN KE LAYAR PENUH
            </button>
          </div>
        </div>
      )}

      {/* 4. TOTAL LOCKDOWN SCREEN (Terkunci oleh Sistem Anti-Curang) */}
      {isLocked && (
        <div className="fixed inset-0 z-50 bg-gradient-to-br from-rose-950 via-slate-950 to-black text-white flex items-center justify-center p-4">
          <div className="max-w-xl w-full bg-slate-900/95 backdrop-blur-xl rounded-3xl p-8 border border-rose-600 shadow-2xl text-center space-y-6">
            <div className="w-20 h-20 bg-rose-600/25 text-rose-400 border border-rose-500/40 rounded-full flex items-center justify-center mx-auto">
              <Lock className="w-10 h-10" />
            </div>

            <div>
              <span className="text-xs uppercase font-bold tracking-widest text-rose-400 bg-rose-500/10 px-3 py-1 rounded-full border border-rose-500/30">
                KUNCI KEAMANAN AKTIF
              </span>
              <h1 className="text-2xl font-black text-white mt-3">
                UJIAN ANDA TERKUNCI OLEH SISTEM
              </h1>
              <p className="text-xs text-slate-300 mt-2 max-w-md mx-auto leading-relaxed">
                Anda telah melampaui batas toleransi perpindahan layar ({session.violations.length}/{config.maxViolations} pelanggaran). 
                Sesi ujian dihentikan sementara demi mencegah kecurangan.
              </p>
            </div>

            {/* Violation Details */}
            <div className="bg-black/60 rounded-2xl p-4 border border-rose-900/60 text-left font-mono text-xs max-h-40 overflow-y-auto space-y-2">
              <div className="text-[11px] font-bold text-rose-400 uppercase">
                Riwayat Pelanggaran:
              </div>
              {session.violations.map((v, i) => (
                <div key={v.id || i} className="text-[11px] text-slate-300 flex items-start space-x-2">
                  <span className="text-rose-500 font-bold">•</span>
                  <span>[{new Date(v.timestamp).toLocaleTimeString('id-ID')}] {v.message}</span>
                </div>
              ))}
            </div>

            {/* Instruction for Proctor / Admin Reset */}
            <div className="p-4 bg-slate-800/80 rounded-2xl border border-slate-700 text-xs text-slate-300 space-y-2">
              <p className="font-semibold text-white">
                Cara Membuka Kunci:
              </p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Silakan lapor kepada <b>Pengawas Ruangan ({student.roomName})</b> atau <b>Administrator CBT</b>.
                Pengawas/Admin akan meninjau dan membuka kunci layar Anda secara real-time.
                Layar ini akan <b>terbuka otomatis secara langsung</b> tanpa Anda perlu me-refresh halaman.
              </p>
            </div>

            <div className="flex items-center justify-center space-x-2 text-[11px] font-mono text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              <span>Menunggu sinyal buka kunci real-time dari Admin / Pengawas...</span>
            </div>
          </div>
        </div>
      )}

      {/* 5. TOP EXAM HEADER */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-slate-200 px-3 sm:px-5 h-14 flex items-center sticky top-0 z-30">
        <div className="max-w-7xl w-full mx-auto flex items-center justify-between gap-2 sm:gap-4">
          {/* Left: Exam and Student info */}
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={config?.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt={config?.schoolName || 'Logo Sekolah'}
              className="w-8 h-8 object-contain rounded-lg bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 truncate max-w-[140px] sm:max-w-xs">
                {schedule.subjectName} · {schedule.title}
              </div>
              <div className="text-[11px] text-slate-500 font-mono truncate">
                {student.name} ({student.classRoom})
              </div>
            </div>
          </div>

          {/* Center: Server-Synchronized Countdown Timer */}
          <div className="flex items-center gap-2 shrink-0">
            <ExamCountdownTimer
              remainingSeconds={syncedRemainingSec}
              syncRevision={timerSyncRevision}
              totalDurationSeconds={schedule.durationMinutes * 60}
              isPaused={isLocked}
              isSubmitted={isSubmitted}
              isAutoSubmitting={isAutoSubmitting}
              syncLatencyMs={syncLatencyMs}
              isTimeSyncing={isTimeSyncing}
              onTick={handleTimerTick}
              onTimeUp={handleAutoSubmit}
            />

            {/* Violation Counter Badge */}
            <div
              title={`Pelanggaran tercatat: ${session.violations.length} dari batas ${config.maxViolations}`}
              className={`hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border tabular-nums ${
                session.violations.length > 0
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
              }`}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>{session.violations.length}/{config.maxViolations}</span>
            </div>
          </div>

          {/* Right: Drawer & Finish buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Font size toggle */}
            <div className="hidden md:flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-xl border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setFontSize('normal')}
                className={`px-2 py-1 rounded-lg cursor-pointer ${fontSize === 'normal' ? 'bg-white font-semibold shadow-xs text-slate-900' : 'text-slate-500'}`}
              >
                A
              </button>
              <button
                type="button"
                onClick={() => setFontSize('large')}
                className={`px-2 py-1 rounded-lg text-sm cursor-pointer ${fontSize === 'large' ? 'bg-white font-semibold shadow-xs text-slate-900' : 'text-slate-500'}`}
              >
                A+
              </button>
              <button
                type="button"
                onClick={() => setFontSize('xl')}
                className={`px-2 py-1 rounded-lg text-base cursor-pointer ${fontSize === 'xl' ? 'bg-white font-semibold shadow-xs text-slate-900' : 'text-slate-500'}`}
              >
                A++
              </button>
            </div>

            {/* Question Drawer button */}
            <button
              type="button"
              onClick={() => setDrawerOpen(!drawerOpen)}
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] bg-slate-100 hover:bg-slate-200/80 text-slate-700 rounded-xl text-xs font-semibold transition-colors border border-slate-200 cursor-pointer whitespace-nowrap"
            >
              <Grid className="w-4 h-4" />
              <span className="hidden sm:inline">Daftar Soal</span>
              <span className="sm:hidden tabular-nums">{currentIndex + 1}/{questions.length}</span>
            </button>

            {/* Selesai button */}
            <button
              type="button"
              disabled={!canFinishExam}
              onClick={() => {
                if (canFinishExam) setConfirmModalOpen(true);
              }}
              title={
                canFinishExam
                  ? 'Selesaikan dan kirim jawaban ujian'
                  : `Tombol Selesai dinonaktifkan hingga ${finishLockMin} menit sebelum durasi/jadwal akhir berakhir (aktif dalam ${formatExamTime(finishUnlockRemainingSec)}).`
              }
              className={`flex items-center gap-1.5 px-3.5 py-1.5 min-h-[38px] rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                canFinishExam
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                  : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
              }`}
            >
              {canFinishExam ? <Check className="w-4 h-4" /> : <Lock className="w-3.5 h-3.5" />}
              <span className="tabular-nums">
                {canFinishExam
                  ? 'Selesai'
                  : `Selesai (${formatExamTime(finishUnlockRemainingSec)})`}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* 5b. REAL-TIME CONNECTION & OFFLINE RESILIENCE BANNER */}
      {(pendingOfflineSubmit || isOfflineMode || isFlushingOffline || isAutoSyncingDb) && (
        <div
          className={`px-4 py-2 text-xs font-medium border-b ${
            pendingOfflineSubmit
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : isOfflineMode
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {isOfflineMode ? (
                <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              ) : (
                <Wifi className="w-4 h-4 text-emerald-700 shrink-0" />
              )}
              <span>
                {pendingOfflineSubmit
                  ? 'Jawaban akhir tersimpan aman di perangkat. Menunggu koneksi untuk mengirim otomatis.'
                  : isOfflineMode
                  ? 'Mode Offline — Anda tetap dapat mengerjakan & menandai soal. Jawaban disinkronkan saat tersambung kembali.'
                  : 'Menyinkronkan jawaban lokal ke database pusat...'}
              </span>
            </div>
            <button
              type="button"
              disabled={isFlushingOffline}
              onClick={() => void flushQueuedOfflineWork({ urgentOnly: false })}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-[11px] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isFlushingOffline ? 'animate-spin' : ''}`} />
              <span>{pendingOfflineSubmit ? 'Coba Kirim' : 'Sinkronkan'}</span>
            </button>
          </div>
        </div>
      )}

      {/* 6. MAIN QUESTION AREA */}
      <div className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Left: Question Box (3 cols on desktop) */}
        <div className="lg:col-span-3 flex flex-col space-y-4">
          <div className="bg-white rounded-2xl p-5 sm:p-7 border border-slate-200 shadow-xs flex-1 flex flex-col justify-between">
            <div>
              {/* Question Header */}
              <div className="flex flex-wrap items-center justify-between pb-3.5 border-b border-slate-100 mb-5 gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-base font-bold text-slate-900 tabular-nums">
                    Soal No. {currentIndex + 1}
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums">/ {questions.length}</span>

                  <span className="text-slate-300">·</span>

                  <span className="font-semibold text-blue-700">
                    {currentQ?.type === 'pg' && 'Pilihan Ganda'}
                    {currentQ?.type === 'pg_kompleks' && 'PG Kompleks'}
                    {currentQ?.type === 'menjodohkan' && 'Menjodohkan'}
                    {currentQ?.type === 'isian' && 'Isian Singkat'}
                    {currentQ?.type === 'benar_salah' && 'Benar / Salah'}
                    {currentQ?.type === 'uraian' && 'Uraian'}
                  </span>

                  {currentQ?.level && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span
                        className={`font-semibold ${
                          currentQ.level === 'HOTS'
                            ? 'text-rose-700'
                            : currentQ.level === 'MOTS'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {currentQ.level}
                      </span>
                    </>
                  )}

                  {currentQ?.topic && (
                    <>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-500 font-medium">{currentQ.topic}</span>
                    </>
                  )}

                  {/* Active Flag */}
                  {doubtfuls[currentQ?.id] && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
                      <Flag className="w-3 h-3 fill-amber-600 text-amber-600" />
                      <span>Ragu-ragu</span>
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-slate-500 tabular-nums">Bobot: <strong className="text-slate-800">{currentQ?.points} Poin</strong></span>
                  <span
                    title={
                      lastAutoSyncAt
                        ? `Auto-sinkronisasi DB setiap 5 menit aktif. Sinkronisasi terakhir: ${new Date(lastAutoSyncAt).toLocaleTimeString('id-ID')}`
                        : 'Auto-sinkronisasi database otomatis aktif setiap 5 menit'
                    }
                    className={`text-[11px] font-mono tabular-nums flex items-center gap-1.5 ${
                      isAutoSyncingDb ? 'text-blue-600' : 'text-emerald-700'
                    }`}
                  >
                    <span>
                      {savingStatus}
                      {lastAutoSyncAt
                        ? ` · ${new Date(lastAutoSyncAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`
                        : ''}
                    </span>
                  </span>
                </div>
              </div>

              {/* Question Text */}
              <div
                className={`text-slate-800 leading-relaxed font-normal mb-5 ${
                  fontSize === 'xl' ? 'text-xl' : fontSize === 'large' ? 'text-lg' : 'text-base'
                }`}
              >
                <RichContentRenderer content={currentQ?.questionText} />
              </div>

              {/* Formula LaTeX (if available) */}
              {currentQ?.formulaLatex && (
                <div className="mb-6 p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center overflow-x-auto">
                  <MathRenderer expression={currentQ.formulaLatex} displayMode={true} />
                </div>
              )}

              {/* Media Stimulus: Audio */}
              {currentQ?.audioUrl && (
                <div className="mb-6 p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 flex flex-col space-y-2">
                  <div className="flex items-center space-x-2 text-xs font-bold text-indigo-700">
                    <Volume2 className="w-4 h-4" />
                    <span>Audio Listening / Stimulus Suara:</span>
                  </div>
                  <audio controls className="w-full h-10 rounded-lg outline-none">
                    <source src={currentQ.audioUrl} type="audio/mpeg" />
                    Browser Anda tidak mendukung elemen audio.
                  </audio>
                </div>
              )}

              {/* Media Stimulus: Video */}
              {currentQ?.videoUrl && (
                <div className="mb-6 rounded-xl overflow-hidden border border-slate-200 bg-black aspect-video max-w-lg mx-auto">
                  <video controls className="w-full h-full object-contain">
                    <source src={currentQ.videoUrl} type="video/mp4" />
                    Browser Anda tidak mendukung elemen video.
                  </video>
                </div>
              )}

              {/* Media Stimulus: Image */}
              {currentQ?.imageUrl && (
                <div className="mb-6 max-w-md mx-auto rounded-xl overflow-hidden border border-slate-200 shadow-xs">
                  <img src={currentQ.imageUrl} alt="Ilustrasi Soal" className="w-full h-auto object-contain max-h-72" />
                </div>
              )}

              {/* 1. OPTIONS: Pilihan Ganda (Single Choice) */}
              {currentQ?.type === 'pg' && currentQ.options && (
                <div className="space-y-3">
                  {currentQ.options.map(opt => {
                    const isSelected = answers[currentQ.id] === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectOption(currentQ.id, opt.id)}
                        className={`w-full p-4 rounded-xl border text-left flex items-start space-x-3.5 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50/80 border-blue-500 shadow-xs ring-1 ring-blue-500 text-blue-950'
                            : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 transition ${
                            isSelected
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {opt.id}
                        </span>
                        <div className="flex-1 space-y-1.5">
                          {opt.text && (
                            <RichContentRenderer
                              content={opt.text}
                              className="text-sm text-slate-800 pt-0.5 leading-snug block"
                            />
                          )}
                          {opt.imageUrl && (
                            <div className="rounded-lg overflow-hidden border border-slate-200 bg-white max-w-xs mt-1 shadow-2xs">
                              <img
                                src={opt.imageUrl}
                                alt={`Gambar Pilihan ${opt.id}`}
                                className="max-h-48 w-auto object-contain"
                              />
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 2. OPTIONS: Pilihan Ganda Kompleks (Multi Select with Checkboxes) */}
              {currentQ?.type === 'pg_kompleks' && currentQ.options && (
                <div className="space-y-3">
                  <div className="text-xs text-blue-700 font-semibold mb-2 flex items-center space-x-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-500 inline-block" />
                    <span>Centang kotak ceklis pada satu atau lebih pilihan jawaban yang benar (bisa lebih dari satu):</span>
                  </div>
                  {currentQ.options.map(opt => {
                    const selectedList = Array.isArray(answers[currentQ.id]) ? (answers[currentQ.id] as string[]) : [];
                    const isSelected = selectedList.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        onClick={() => handleToggleComplexOption(currentQ.id, opt.id)}
                        className={`w-full p-4 rounded-xl border text-left flex items-start space-x-3.5 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50/80 border-blue-500 shadow-xs ring-1 ring-blue-500 text-blue-950'
                            : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-5 h-5 mt-0.5 rounded border-2 flex items-center justify-center shrink-0 transition ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                              : 'bg-white border-slate-400 text-transparent'
                          }`}
                        >
                          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </span>
                        <span className="font-bold text-sm text-slate-700 shrink-0 pt-0.5">
                          {opt.id}.
                        </span>
                        <div className="flex-1 space-y-1.5">
                          {opt.text && (
                            <RichContentRenderer
                              content={opt.text}
                              className="text-sm text-slate-800 pt-0.5 leading-snug block"
                            />
                          )}
                          {opt.imageUrl && (
                            <div className="rounded-lg overflow-hidden border border-slate-200 bg-white max-w-xs mt-1 shadow-2xs">
                              <img
                                src={opt.imageUrl}
                                alt={`Gambar Pilihan ${opt.id}`}
                                className="max-h-48 w-auto object-contain"
                              />
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 3. MENJODOHKAN (Matching Pairs) */}
              {currentQ?.type === 'menjodohkan' && currentQ.matchingPairs && (() => {
                const rawChoices = (currentQ.matchingChoices && currentQ.matchingChoices.length > 0)
                  ? currentQ.matchingChoices
                  : (currentQ.matchingPairs?.map(p => p.right) || []);
                const rightChoices = Array.from(
                  new Set(rawChoices.map(c => String(c || '').trim()).filter(Boolean))
                );
                const rawAns = answers[currentQ.id];
                const userAnswers: Record<string, string> = (typeof rawAns === 'object' && rawAns !== null && !Array.isArray(rawAns))
                  ? (rawAns as Record<string, string>)
                  : {};

                return (
                  <div className="space-y-4">
                    <div className="text-xs text-indigo-700 font-semibold flex items-center space-x-1.5">
                      <Layers className="w-4 h-4 shrink-0" />
                      <span>Pasangkan setiap pernyataan di sebelah kiri dengan pilihan jawaban yang tepat di sebelah kanan:</span>
                    </div>

                    {rightChoices.length > 0 && (
                      <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-200/80 space-y-2">
                        <div className="text-[11px] font-bold text-indigo-900 uppercase tracking-wide">
                          Pilihan Jawaban yang Tersedia:
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {rightChoices.map((choice, idx) => (
                            <span
                              key={idx}
                              className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white border border-indigo-200 text-xs font-medium text-slate-800 shadow-2xs"
                            >
                              <RichContentRenderer content={choice} inline />
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-3">
                      {currentQ.matchingPairs.map((pair, pIdx) => {
                        const selectedVal = userAnswers[pair.id] || '';
                        const isPaired = selectedVal.trim() !== '';

                        return (
                          <div
                            key={pair.id}
                            className={`p-4 rounded-xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                              isPaired
                                ? 'border-indigo-400 bg-indigo-50/40 shadow-2xs'
                                : 'border-slate-200 bg-slate-50/70'
                            }`}
                          >
                            <div className="flex-1 flex items-start space-x-3">
                              <span className={`w-6 h-6 rounded-md text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                                isPaired ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-700'
                              }`}>
                                {pIdx + 1}
                              </span>
                              <div className="text-sm font-medium text-slate-800 leading-relaxed flex-1">
                                <RichContentRenderer content={pair.left} />
                              </div>
                            </div>
                            <div className="flex items-center space-x-2 md:w-80 lg:w-96 shrink-0">
                              <span className="text-xs text-slate-400 hidden md:inline shrink-0">➔</span>
                              <select
                                value={selectedVal}
                                onChange={e => handleMatchingSelect(currentQ.id, pair.id, e.target.value)}
                                className={`w-full p-2.5 rounded-lg border bg-white text-slate-900 text-xs sm:text-sm font-medium focus:ring-2 focus:ring-indigo-500 focus:outline-none cursor-pointer ${
                                  isPaired ? 'border-indigo-400 ring-1 ring-indigo-200' : 'border-slate-300'
                                }`}
                              >
                                <option value="">-- Pilih Pasangan --</option>
                                {rightChoices.map((choice, cIdx) => (
                                  <option key={cIdx} value={choice}>
                                    {richTextToPlainText(choice) || choice}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* 4. BENAR - SALAH (True / False Statements) */}
              {currentQ?.type === 'benar_salah' && currentQ.trueFalseItems && (
                <div className="space-y-4">
                  <div className="text-xs text-emerald-700 font-semibold flex items-center space-x-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Tentukan apakah setiap pernyataan berikut bernilai BENAR atau SALAH:</span>
                  </div>

                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                    {currentQ.trueFalseItems.map((item, itemIdx) => {
                      const raw = answers[currentQ.id];
                      const userAns: Record<string, boolean> = (typeof raw === 'object' && raw !== null && !Array.isArray(raw))
                        ? (raw as Record<string, boolean>)
                        : {};
                      const val = userAns[item.id];

                      return (
                        <div
                          key={item.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50 transition"
                        >
                          <div className="flex items-start space-x-3 flex-1">
                            <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-700 text-xs font-bold flex items-center justify-center shrink-0">
                              {itemIdx + 1}
                            </span>
                            <div className="text-sm text-slate-800 leading-snug flex-1">
                              <RichContentRenderer content={item.statement} />
                            </div>
                          </div>

                          <div className="flex items-center space-x-2 self-end sm:self-center shrink-0">
                            <button
                              type="button"
                              onClick={() => handleTrueFalseSelect(currentQ.id, item.id, true)}
                              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 border cursor-pointer ${
                                val === true
                                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-emerald-50 hover:text-emerald-800'
                              }`}
                            >
                              <span>✓ Benar</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleTrueFalseSelect(currentQ.id, item.id, false)}
                              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 border cursor-pointer ${
                                val === false
                                  ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                                  : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-rose-50 hover:text-rose-800'
                              }`}
                            >
                              <span>✗ Salah</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 5. ISIAN SINGKAT (Short Answer) */}
              {currentQ?.type === 'isian' && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-slate-700">
                    Ketik Jawaban Singkat Anda:
                  </label>
                  <input
                    type="text"
                    value={(answers[currentQ.id] as string) || ''}
                    onChange={e => handleShortAnswerChange(currentQ.id, e.target.value)}
                    placeholder="Tulis kata atau angka jawaban di sini (contoh: Fotosintesis)..."
                    className="w-full p-4 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-medium focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-400">
                    *Gunakan ejaan bahasa Indonesia baku yang benar. Sistem tidak sensitif terhadap huruf besar/kecil.
                  </p>
                </div>
              )}

              {/* 6. URAIAN / ESSAY */}
              {currentQ?.type === 'uraian' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-semibold text-slate-700">
                      Tuliskan Jawaban Uraian Anda Secara Lengkap:
                    </label>
                    <span className="text-[11px] text-slate-400">
                      {((answers[currentQ.id] as string) || '').length} karakter
                    </span>
                  </div>

                  <textarea
                    rows={6}
                    value={(answers[currentQ.id] as string) || ''}
                    onChange={e => handleEssayChange(currentQ.id, e.target.value)}
                    placeholder="Tulis penjelasan, alasan, atau langkah-langkah penyelesaian secara sistematis..."
                    className="w-full p-4 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none leading-relaxed"
                  />

                  {/* Rubrik Penilaian Hint */}
                  {currentQ?.rubric && currentQ.rubric.length > 0 && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1.5">
                      <div className="font-bold flex items-center space-x-1.5 text-slate-800">
                        <FileText className="w-3.5 h-3.5 text-blue-500" />
                        <span>Kriteria Penilaian Guru (Rubrik):</span>
                      </div>
                      <ul className="list-disc list-inside space-y-1 text-[11px]">
                        {currentQ.rubric.map((r, rIdx) => (
                          <li key={rIdx}>
                            {r.criteria} ({r.points} poin)
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Navigation & Doubtful Footer */}
            <div className="pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5 mt-7">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => setCurrentIndex(prev => Math.max(0, prev - 1))}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Sebelumnya</span>
              </button>

              {/* Ragu-Ragu Toggle Button */}
              <button
                type="button"
                onClick={() => handleToggleDoubtful(currentQ.id)}
                className={`min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl text-xs font-semibold border transition-colors flex items-center gap-2 cursor-pointer ${
                  doubtfuls[currentQ.id]
                    ? 'bg-amber-400 text-amber-950 border-amber-500 ring-1 ring-amber-400'
                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                }`}
                title="Tandai nomor soal ini jika Anda ragu-ragu dan ingin meninjaunya kembali"
              >
                <Flag className={`w-4 h-4 ${doubtfuls[currentQ.id] ? 'fill-amber-950 text-amber-950' : 'text-amber-700'}`} />
                <span>{doubtfuls[currentQ.id] ? 'Ragu-Ragu (Ditandai)' : 'Ragu-Ragu'}</span>
              </button>

              {currentIndex < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentIndex(prev => Math.min(questions.length - 1, prev + 1))}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>Selanjutnya</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canFinishExam}
                  onClick={() => {
                    if (canFinishExam) setConfirmModalOpen(true);
                  }}
                  title={
                    canFinishExam
                      ? 'Kirim seluruh jawaban ujian'
                      : `Tombol Kirim Ujian aktif ${finishLockMin} menit sebelum durasi/jadwal berakhir (dalam ${formatExamTime(finishUnlockRemainingSec)}).`
                  }
                  className={`min-h-[44px] px-5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    canFinishExam
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                      : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                  }`}
                >
                  {canFinishExam ? (
                    <>
                      <span>Kirim Ujian</span>
                      <Send className="w-4 h-4" />
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Kirim Ujian (Aktif {formatExamTime(finishUnlockRemainingSec)})</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right: AI Proctor Camera Mini & Question Navigation Grid (1 col on desktop) */}
        <div className="space-y-4">
          {/* AI Proctor Camera Widget */}
          {config.aiProctoringEnabled && (
            <div className="bg-white rounded-2xl p-3 border border-slate-200 shadow-xs">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center space-x-1.5">
                  <div
                    className={`w-2.5 h-2.5 rounded-full ${
                      aiProctorStatus === 'NORMAL'
                        ? 'bg-emerald-500 animate-pulse'
                        : aiProctorStatus === 'SUSPICIOUS'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                  />
                  <span className="text-[11px] font-bold text-slate-700">
                    AI Proctor Guard
                  </span>
                </div>
                <button
                  onClick={() => setCamMinimized(!camMinimized)}
                  className="text-slate-400 hover:text-slate-600 text-xs p-1"
                >
                  {camMinimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
                </button>
              </div>

              {!camMinimized && (
                <div className="relative rounded-xl overflow-hidden aspect-video bg-black">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover transform -scale-x-100"
                  />
                  <div className="absolute bottom-1 right-1 bg-black/70 backdrop-blur-xs text-[9px] text-slate-300 px-1.5 py-0.5 rounded font-mono">
                    {aiProctorStatus === 'NORMAL' ? 'NORMAL' : 'PERHATIAN'}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Desktop Question Navigation Grid */}
          <div className="hidden lg:block bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between text-xs font-bold text-slate-900">
              <span>Nomor Soal</span>
              <span className="text-slate-500 font-normal">{answeredCount}/{questions.length} dijawab</span>
            </div>

            <div className="grid grid-cols-5 gap-2">
              {questions.map((q, idx) => {
                const isCurrent = idx === currentIndex;
                const hasAnswer = hasQuestionAnswer(answers[q.id]);
                const isDoubtful = Boolean(doubtfuls[q.id]);

                let btnClass = 'bg-slate-100 text-slate-700 font-semibold border-slate-200 hover:bg-slate-200';
                if (isDoubtful) {
                  btnClass = 'bg-amber-400 text-amber-950 font-black border-amber-500 shadow-2xs ring-1 ring-amber-400';
                } else if (hasAnswer) {
                  btnClass = 'bg-blue-600 text-white font-bold border-blue-600 shadow-2xs';
                }

                if (isCurrent) {
                  btnClass += ' ring-2 ring-blue-600 ring-offset-2';
                }

                return (
                  <button
                    key={q.id}
                    onClick={() => setCurrentIndex(idx)}
                    className={`h-9 rounded-lg text-xs flex items-center justify-center border transition cursor-pointer relative ${btnClass}`}
                    title={`Soal No. ${idx + 1}${isDoubtful ? ' (Ragu-Ragu)' : hasAnswer ? ' (Sudah Dijawab)' : ' (Belum Dijawab)'}`}
                  >
                    <span>{idx + 1}</span>
                    {isDoubtful && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-600 border border-white" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Grid Legend */}
            <div className="pt-3 border-t border-slate-200 space-y-1.5 text-[10px] text-slate-600">
              <div className="flex items-center space-x-2">
                <span className="w-3 h-3 rounded bg-blue-600 shrink-0" />
                <span>Sudah dijawab</span>
              </div>
              <div className="flex items-center space-x-2">
                <span className="w-3 h-3 rounded bg-amber-400 border border-amber-500 shrink-0" />
                <span className="font-semibold text-amber-800">Ragu-ragu (Ditandai)</span>
              </div>
              <div className="flex items-center space-x-2">
                <span className="w-3 h-3 rounded bg-slate-200 border border-slate-300 shrink-0" />
                <span>Belum dijawab</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 7. QUESTION DRAWER (Mobile) */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs flex justify-end">
          <div className="w-80 bg-white h-full p-5 shadow-2xl flex flex-col justify-between text-slate-800">
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <h3 className="font-bold text-sm text-slate-900">Daftar Nomor Soal</h3>
                <button onClick={() => setDrawerOpen(false)} className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer">
                  Tutup ✕
                </button>
              </div>

              <div className="grid grid-cols-5 gap-2 max-h-[70vh] overflow-y-auto p-1">
                {questions.map((q, idx) => {
                  const isCurrent = idx === currentIndex;
                  const hasAnswer = hasQuestionAnswer(answers[q.id]);
                  const isDoubtful = Boolean(doubtfuls[q.id]);

                  let btnClass = 'bg-slate-100 text-slate-700 font-medium border-slate-200';
                  if (isDoubtful) btnClass = 'bg-amber-400 text-amber-950 font-black border-amber-500';
                  else if (hasAnswer) btnClass = 'bg-blue-600 text-white font-bold border-blue-600';

                  if (isCurrent) btnClass += ' ring-2 ring-blue-600 ring-offset-2';

                  return (
                    <button
                      key={q.id}
                      onClick={() => {
                        setCurrentIndex(idx);
                        setDrawerOpen(false);
                      }}
                      className={`h-10 rounded-xl text-xs flex items-center justify-center border transition cursor-pointer relative ${btnClass}`}
                    >
                      <span>{idx + 1}</span>
                      {isDoubtful && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-600 border border-white" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={!canFinishExam}
              onClick={() => {
                if (!canFinishExam) return;
                setDrawerOpen(false);
                setConfirmModalOpen(true);
              }}
              className={`w-full py-3 font-bold rounded-xl text-xs shadow-xs transition flex items-center justify-center space-x-1.5 ${
                canFinishExam
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                  : 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
              }`}
            >
              {!canFinishExam && <Lock className="w-4 h-4" />}
              <span>
                {canFinishExam
                  ? 'Selesaikan Ujian'
                  : `Selesaikan Ujian (Aktif ${formatExamTime(finishUnlockRemainingSec)})`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* 8. CONFIRMATION FINISH MODAL */}
      {confirmModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl p-6 border border-slate-200 shadow-xl space-y-5 text-slate-800">
            <div className="text-center">
              <div className="w-12 h-12 bg-emerald-50 text-emerald-600 border border-emerald-200 rounded-xl flex items-center justify-center mx-auto mb-3">
                <Check className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">
                Konfirmasi Penyelesaian Ujian
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Setelah dikirim, jawaban tidak dapat diubah kembali.
              </p>
            </div>

            {/* Answer Summary */}
            <div className="grid grid-cols-3 gap-2 text-center text-xs font-semibold tabular-nums">
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl">
                <div className="text-xl font-bold font-mono text-blue-700">{answeredCount}</div>
                <div className="text-[11px] text-slate-600">Dijawab</div>
              </div>
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl">
                <div className="text-xl font-bold font-mono text-amber-700">{doubtfulCount}</div>
                <div className="text-[11px] text-amber-800">Ragu-Ragu</div>
              </div>
              <div className="p-3 bg-rose-50/70 border border-rose-200 rounded-xl">
                <div className="text-xl font-bold font-mono text-rose-700">{unansweredCount}</div>
                <div className="text-[11px] text-slate-600">Kosong</div>
              </div>
            </div>

            {/* Warning & Direct Jump for Doubtful Questions */}
            {doubtfulCount > 0 && (
              <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl text-amber-900 space-y-2 text-left">
                <div className="flex items-center gap-2 font-semibold text-xs">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Ada {doubtfulCount} nomor masih ditandai Ragu-Ragu</span>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1 max-h-28 overflow-y-auto">
                  {questions.map((q, idx) => {
                    if (!doubtfuls[q.id]) return null;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setCurrentIndex(idx);
                          setConfirmModalOpen(false);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-amber-950 font-semibold text-xs border border-amber-500 transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <Flag className="w-3 h-3 fill-amber-950" />
                        <span>No. {idx + 1}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {unansweredCount > 0 && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>Masih ada {unansweredCount} soal yang belum dijawab.</span>
              </div>
            )}

            {!canFinishExam && (
              <div className="p-3 bg-slate-50 border border-slate-200 text-slate-700 rounded-xl text-xs flex items-center gap-2">
                <Lock className="w-4 h-4 shrink-0 text-slate-500" />
                <span>
                  Tombol kirim aktif mulai <strong>{finishLockMin} menit</strong> sebelum durasi berakhir (<strong>{formatExamTime(finishUnlockRemainingSec)}</strong> lagi).
                </span>
              </div>
            )}

            {finishErrorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{finishErrorMsg}</span>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              {doubtfulCount > 0 ? (
                <button
                  type="button"
                  onClick={handleJumpToFirstDoubtful}
                  className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 font-semibold text-amber-900 text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5 fill-amber-800" />
                  <span>Tinjau Soal Ragu-Ragu</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmModalOpen(false)}
                  className="flex-1 min-h-[44px] py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 text-xs transition-colors cursor-pointer"
                >
                  Periksa Lagi
                </button>
              )}

              <button
                type="button"
                disabled={!canFinishExam}
                onClick={handleConfirmFinish}
                className={`flex-1 min-h-[44px] py-2.5 rounded-xl font-semibold text-xs transition-colors ${
                  canFinishExam
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
              >
                {canFinishExam
                  ? 'Kirim Jawaban Sekarang'
                  : `Tunggu ${formatExamTime(finishUnlockRemainingSec)}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
