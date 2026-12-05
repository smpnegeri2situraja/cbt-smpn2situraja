import React, { useState, useEffect, useMemo } from 'react';
import { Student, ExamSchedule, SystemConfig, ClassRoomGroup, SchoolProfile } from '../types/cbt.ts';
import {
  fetchSchedules,
  fetchClasses,
  fetchConfig,
  fetchSchoolProfile,
  fetchServerTime,
  startExamSession,
  fetchStudentScoreRecap,
  subscribeRealtimeStream,
  StudentScoreRecapItem,
} from '../utils/api.ts';
import {
  loadActiveExamSnapshotForStudent,
  loadStudentPortalCache,
  saveStudentPortalCache,
  clearOfflineExamSnapshot,
  flushOfflineExamQueue,
  OfflineExamSnapshot,
} from '../utils/offlineExamSync.ts';
import { requestExamFullscreen } from '../utils/antiCheat.ts';
import { DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';
import {
  Calendar,
  Clock,
  KeyRound,
  ShieldAlert,
  Camera,
  Monitor,
  CheckCircle2,
  AlertTriangle,
  Play,
  Lock,
  Award,
  Search,
  RefreshCw,
  WifiOff,
  RotateCcw,
} from 'lucide-react';

interface StudentPortalProps {
  student: Student;
  config: SystemConfig;
  onExamStarted: (examData: {
    session: any;
    schedule: ExamSchedule;
    questions: any[];
    config: SystemConfig;
  }) => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  student,
  config,
  onExamStarted,
}) => {
  const [schedules, setSchedules] = useState<ExamSchedule[]>([]);
  const [liveConfig, setLiveConfig] = useState<SystemConfig>(config);
  const [schoolProfile, setSchoolProfile] = useState<SchoolProfile | null>(null);
  const [selectedSchedule, setSelectedSchedule] = useState<ExamSchedule | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [lowSpecMode, setLowSpecMode] = useState(true); // default true for low-spec devices
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [activePortalMenu, setActivePortalMenu] = useState<'ujian' | 'nilai'>('ujian');
  const [scoreRecapItems, setScoreRecapItems] = useState<StudentScoreRecapItem[]>([]);
  const [showScoreRecapValues, setShowScoreRecapValues] = useState<boolean>(
    config?.showScoreAfterSubmit !== false
  );
  const [recapLoading, setRecapLoading] = useState(false);
  const [recapSearch, setRecapSearch] = useState('');
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [offlineResumeSnap, setOfflineResumeSnap] = useState<OfflineExamSnapshot | null>(() =>
    student?.id ? loadActiveExamSnapshotForStudent(student.id) : null
  );
  const [syncingPendingFinish, setSyncingPendingFinish] = useState(false);

  useEffect(() => {
    setLiveConfig(config);
  }, [config]);

  useEffect(() => {
    let active = true;

    const filterRelevantSchedules = (list: ExamSchedule[], clsList: ClassRoomGroup[]) => {
      const studentClass = String(student?.classRoom || '').trim();
      const matchedClassGroup = Array.isArray(clsList)
        ? clsList.find(c => c.name.trim().toLowerCase() === studentClass.toLowerCase())
        : undefined;
      const studentGradeLevel = matchedClassGroup?.gradeLevel?.trim() || '';

      return list.filter(s => {
        if (!s) return false;
        const targetClasses = Array.isArray(s.targetClasses) ? s.targetClasses : [];
        if (targetClasses.length === 0 || targetClasses.some(tc => typeof tc === 'string' && tc.toLowerCase().includes('semua'))) {
          return true;
        }
        if (studentClass && targetClasses.some(tc => typeof tc === 'string' && tc.toLowerCase() === studentClass.toLowerCase())) {
          return true;
        }
        if (s.gradeLevel && s.gradeLevel !== 'Semua Tingkat') {
          if (studentGradeLevel && s.gradeLevel.trim().toLowerCase() === studentGradeLevel.toLowerCase()) {
            return true;
          }
          const num = s.gradeLevel.replace(/\D/g, '');
          if (num && studentClass && studentClass.includes(num)) {
            return true;
          }
        }
        if (!studentClass) return true;
        return false;
      });
    };

    // Hydrate from cached offline data immediately while online request runs
    if (student?.id) {
      const snap = loadActiveExamSnapshotForStudent(student.id);
      setOfflineResumeSnap(snap);
      const cachedPortal = loadStudentPortalCache(student.id);
      if (cachedPortal && cachedPortal.schedules?.length > 0 && schedules.length === 0) {
        setSchedules(cachedPortal.schedules);
        if (cachedPortal.config) setLiveConfig(cachedPortal.config);
        if (Array.isArray(cachedPortal.scoreRecapItems)) {
          setScoreRecapItems(cachedPortal.scoreRecapItems);
        }
      }
    }

    const loadStudentSchedules = async () => {
      // Check offline snapshot & auto-flush pending finish or purge if Admin reset/finished it
      if (student?.id) {
        const snap = loadActiveExamSnapshotForStudent(student.id);
        setOfflineResumeSnap(snap);
        if (snap && (typeof navigator === 'undefined' || navigator.onLine)) {
          try {
            const serverCheck = await fetchServerTime(snap.sessionId);
            if (!serverCheck.isOfflineFallback && (serverCheck.isReset || serverCheck.status === 'SUBMITTED')) {
              clearOfflineExamSnapshot(snap.sessionId, student.id);
              if (active) setOfflineResumeSnap(null);
            } else if (snap.pendingFinish) {
              setSyncingPendingFinish(true);
              const flushed = await flushOfflineExamQueue(snap.sessionId);
              if ((flushed.submitted || flushed.wasReset) && active) {
                setOfflineResumeSnap(null);
              }
            }
          } catch {
            // Will retry on reconnect
          } finally {
            if (active) setSyncingPendingFinish(false);
          }
        }
      }

      try {
        const [list, clsList, latestCfg, latestProfile, recapData] = await Promise.all([
          fetchSchedules(),
          fetchClasses().catch(() => [] as ClassRoomGroup[]),
          fetchConfig().catch(() => null),
          fetchSchoolProfile().catch(() => null),
          student?.id ? fetchStudentScoreRecap(student.id).catch(() => null) : Promise.resolve(null),
        ]);
        if (!active) return;
        setIsOffline(false);
        if (latestCfg) setLiveConfig(latestCfg);
        if (latestProfile) setSchoolProfile(latestProfile);
        if (recapData) {
          setScoreRecapItems(Array.isArray(recapData.items) ? recapData.items : []);
          setShowScoreRecapValues(recapData.showScoreAfterSubmit !== false);
        }
        if (!Array.isArray(list)) {
          return;
        }

        const relevant = filterRelevantSchedules(list, clsList);
        setSchedules(relevant);
        setSelectedSchedule(prev => {
          if (prev) {
            const refreshed = relevant.find(s => s.id === prev.id);
            if (refreshed) return refreshed;
          }
          return relevant.find(s => s.status === 'active') || relevant[0] || null;
        });

        if (student?.id) {
          saveStudentPortalCache(student.id, {
            schedules: relevant,
            config: latestCfg || undefined,
            scoreRecapItems: recapData?.items,
            showScoreAfterSubmit: recapData?.showScoreAfterSubmit,
          });
        }
      } catch (err) {
        if (!active) return;
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setIsOffline(true);
        }
        console.warn('Gagal memuat jadwal terbaru, menggunakan cache lokal:', err);
      }
    };

    loadStudentSchedules();
    const interval = setInterval(loadStudentSchedules, 5000);
    const unsubscribeSse = subscribeRealtimeStream(
      { roomName: student?.roomName },
      evt => {
        if (
          evt.type === 'schedule_update' ||
          evt.type === 'config_update' ||
          evt.type === 'session_update' ||
          evt.type === 'session_reset'
        ) {
          void loadStudentSchedules();
        }
      }
    );

    const handleOnline = () => {
      setIsOffline(false);
      void loadStudentSchedules();
    };
    const handleOffline = () => {
      setIsOffline(true);
    };

    const handleSyncEvent = (e?: any) => {
      if (e?.type === 'cbt_config_updated' && e?.detail) {
        setLiveConfig(prev => ({ ...(prev || config), ...e.detail }));
        if (e.detail.schoolLogo || e.detail.schoolName || e.detail.activeExamName) {
          setSchoolProfile(prev => ({
            ...(prev || {}),
            ...(e.detail.schoolLogo ? { schoolLogo: e.detail.schoolLogo } : {}),
            ...(e.detail.schoolName ? { name: e.detail.schoolName } : {}),
            ...(e.detail.activeExamName ? { activeExamName: e.detail.activeExamName } : {}),
          } as SchoolProfile));
        }
      }
      loadStudentSchedules();
    };
    window.addEventListener('cbt_cloud_updated', handleSyncEvent);
    window.addEventListener('cbt_config_updated', handleSyncEvent);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      active = false;
      clearInterval(interval);
      unsubscribeSse();
      window.removeEventListener('cbt_cloud_updated', handleSyncEvent);
      window.removeEventListener('cbt_config_updated', handleSyncEvent);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
      }
    };
  }, [student?.classRoom, student?.id, student?.roomName]);

  const handleRefreshScoreRecap = async () => {
    if (!student?.id) return;
    setRecapLoading(true);
    try {
      const recapData = await fetchStudentScoreRecap(student.id);
      setScoreRecapItems(Array.isArray(recapData.items) ? recapData.items : []);
      setShowScoreRecapValues(recapData.showScoreAfterSubmit !== false);
    } catch (err) {
      console.warn('Failed to refresh score recap:', err);
    } finally {
      setRecapLoading(false);
    }
  };

  const filteredRecapItems = useMemo(() => {
    const q = recapSearch.trim().toLowerCase();
    if (!q) return scoreRecapItems;
    return scoreRecapItems.filter(
      item =>
        item.subjectName.toLowerCase().includes(q) ||
        item.examTitle.toLowerCase().includes(q) ||
        item.subjectCode.toLowerCase().includes(q)
    );
  }, [scoreRecapItems, recapSearch]);

  const recapSummary = useMemo(() => {
    const totalCompleted = scoreRecapItems.length;
    const numericGrades = scoreRecapItems
      .map(item => item.gradePercentage)
      .filter((val): val is number => typeof val === 'number');
    const averageGrade =
      numericGrades.length > 0
        ? Math.round((numericGrades.reduce((sum, n) => sum + n, 0) / numericGrades.length) * 10) / 10
        : null;
    const highestGrade = numericGrades.length > 0 ? Math.max(...numericGrades) : null;
    const passedCount = scoreRecapItems.filter(item => item.isPassed === true).length;
    return {
      totalCompleted,
      averageGrade,
      highestGrade,
      passedCount,
    };
  }, [scoreRecapItems]);

  const initCameraTest = async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraReady(false);
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240, frameRate: 15 },
        audio: false,
      });
      setCameraStream(stream);
      setCameraReady(true);
    } catch (err) {
      console.warn('Camera not available or permitted:', err);
      setCameraReady(false);
    }
  };

  const handleResumeOfflineExam = async () => {
    if (!offlineResumeSnap) return;
    if (liveConfig.lockscreenStrict) {
      try {
        await requestExamFullscreen();
      } catch {
        // Ignore fullscreen error on resume
      }
    }
    onExamStarted({
      session: {
        ...offlineResumeSnap.session,
        answers: offlineResumeSnap.answers,
        doubtfulAnswers: offlineResumeSnap.doubtfulAnswers,
      },
      schedule: offlineResumeSnap.schedule,
      questions: offlineResumeSnap.questions,
      config: offlineResumeSnap.config || liveConfig,
    });
  };

  const handleStartExam = async () => {
    if (!selectedSchedule) {
      setErrorMsg('Pilih jadwal ujian terlebih dahulu.');
      return;
    }
    if (!tokenInput.trim()) {
      setErrorMsg('Masukkan token ujian yang diberikan pengawas.');
      return;
    }
    if (!agreedTerms) {
      setErrorMsg('Harap setujui pakta integritas dan ketentuan anti-curang.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      // Attempt fullscreen before starting
      if (config.lockscreenStrict) {
        try {
          await requestExamFullscreen();
        } catch (e) {
          console.warn('Fullscreen request bypassed or postponed:', e);
        }
      }

      const res = await startExamSession(student.id, selectedSchedule.id, tokenInput.trim());

      onExamStarted({
        session: res.session,
        schedule: res.schedule,
        questions: res.questions,
        config: res.config || config,
      });
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal memulai ujian. Periksa token.');
    } finally {
      setLoading(false);
    }
  };

  const activeSchoolName = schoolProfile?.name || liveConfig?.schoolName || 'SMP NEGERI 2 SITURAJA';
  const activeExamTitle = schoolProfile?.activeExamName || liveConfig?.activeExamName;
  const activeSchoolLogo = schoolProfile?.schoolLogo || liveConfig?.schoolLogo || DEFAULT_SCHOOL_LOGO;
  const activeAcademicYear = schoolProfile?.academicYear || liveConfig?.academicYear || '2025/2026';
  const activeSemester = schoolProfile?.semester || liveConfig?.semester || 'Ganjil';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
      {/* Unified Active Exam & Student Identity Card */}
      <div className="bg-white rounded-2xl overflow-hidden text-slate-800 border border-slate-200 shadow-xs">
        {activeExamTitle && (
          <div className="bg-slate-50 border-b border-slate-200 px-5 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                {activeSchoolName}
              </span>
              <span className="text-slate-300 hidden sm:inline">·</span>
              <span className="text-xs font-bold tracking-tight text-slate-900">
                {activeExamTitle}
              </span>
            </div>
            <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap tabular-nums">
              TP {activeAcademicYear} · Semester {activeSemester}
            </span>
          </div>
        )}

        <div className="p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <img
              src={activeSchoolLogo}
              alt="Logo Sekolah"
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl object-contain bg-white border border-slate-200 p-1 shrink-0"
            />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
                  {student?.name || 'Peserta Ujian'}
                </h1>
                <span className="inline-flex items-center gap-1 text-xs text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Terverifikasi</span>
                </span>
              </div>
              <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-xs text-slate-600 mt-1.5 font-mono tabular-nums">
                <span>NISN <strong className="text-slate-900">{student?.nisn || '-'}</strong></span>
                <span className="text-slate-300">·</span>
                <span>No. Peserta <strong className="text-slate-900">{student?.noPeserta || '-'}</strong></span>
                <span className="text-slate-300">·</span>
                <span>Kelas <strong className="text-slate-900">{student?.classRoom || '-'}</strong></span>
                <span className="text-slate-300">·</span>
                <span>Ruang <strong className="text-slate-900">{student?.roomName || '-'}</strong></span>
                <span className="text-slate-300">·</span>
                <strong className="text-blue-700">
                  {student?.sessionShift || 'Sesi 0'}
                  {(student?.sessionShift || 'Sesi 0') === 'Sesi 0' ? ' (Otomatis)' : ''}
                </strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Offline Mode & Saved Session Recovery Banner */}
      {(isOffline || offlineResumeSnap) && (
        <div className="space-y-3">
          {isOffline && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-2xl p-4 flex items-center gap-3 text-xs font-medium">
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                Koneksi internet perangkat sedang terputus. Anda tetap dapat melanjutkan pengerjaan tes yang tersimpan di perangkat.
              </span>
            </div>
          )}

          {offlineResumeSnap && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-blue-700" />
                  <span className="text-xs font-bold uppercase tracking-wide text-blue-800 tabular-nums">
                    Sesi Tersimpan Lokal ({Object.keys(offlineResumeSnap.answers || {}).length}/{offlineResumeSnap.questions.length} Soal Terjawab)
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900">
                  {offlineResumeSnap.schedule.subjectName} — {offlineResumeSnap.schedule.title}
                </div>
                <p className="text-xs text-slate-600">
                  {offlineResumeSnap.pendingFinish
                    ? syncingPendingFinish
                      ? 'Sedang mengirim jawaban akhir ke server...'
                      : 'Pengiriman akhir tertunda karena offline — klik Lanjutkan atau tunggu koneksi kembali untuk mengirim otomatis.'
                    : 'Progres jawaban terakhir Anda aman tersimpan di perangkat. Anda dapat langsung melanjutkan ujian.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleResumeOfflineExam()}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs flex items-center justify-center gap-2 shrink-0 cursor-pointer transition-colors"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Lanjutkan Ujian</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Portal Menu Switcher (Daftar Ujian vs Rekap Nilai) */}
      <div className="bg-white rounded-2xl p-1.5 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActivePortalMenu('ujian')}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
              activePortalMenu === 'ujian'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>Daftar Ujian</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePortalMenu('nilai');
              void handleRefreshScoreRecap();
            }}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
              activePortalMenu === 'nilai'
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Award className="w-4 h-4" />
            <span className="tabular-nums">Rekap Nilai ({scoreRecapItems.length})</span>
          </button>
        </div>

        <span className="text-[11px] text-slate-500 px-3 hidden sm:inline">
          {activePortalMenu === 'ujian'
            ? 'Pilih jadwal aktif lalu masukkan token untuk mulai'
            : 'Hasil mata pelajaran yang telah selesai dikerjakan'}
        </span>
      </div>

      {activePortalMenu === 'nilai' ? (
        <div className="space-y-5">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Mapel Dikerjakan</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {recapSummary.totalCompleted}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Rata-Rata Nilai</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
                {showScoreRecapValues && recapSummary.averageGrade !== null
                  ? recapSummary.averageGrade
                  : '-'}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Nilai Tertinggi</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                {showScoreRecapValues && recapSummary.highestGrade !== null
                  ? recapSummary.highestGrade
                  : '-'}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-medium text-slate-500">Ketuntasan (≥ KKM)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                {showScoreRecapValues
                  ? `${recapSummary.passedCount}/${recapSummary.totalCompleted}`
                  : '-'}
              </div>
            </div>
          </div>

          {/* Rekap Table Card */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Award className="w-5 h-5 text-blue-600" />
                  <span>Rekap Nilai Ujian Per Mata Pelajaran</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Daftar mata pelajaran dan asesmen yang telah selesai Anda kerjakan.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={recapSearch}
                    onChange={e => setRecapSearch(e.target.value)}
                    placeholder="Cari mata pelajaran..."
                    className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 bg-white text-slate-800 font-medium focus:outline-none focus:border-blue-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleRefreshScoreRecap}
                  disabled={recapLoading}
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors cursor-pointer"
                  title="Muat Ulang Rekap Nilai"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${recapLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {!showScoreRecapValues && scoreRecapItems.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 font-medium">
                Pengumuman nilai sementara disembunyikan oleh Administrator / Guru Mata Pelajaran. Riwayat ujian yang telah Anda selesaikan tetap tercatat di bawah ini.
              </div>
            )}

            {scoreRecapItems.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <div className="text-sm font-semibold text-slate-700">
                  Belum ada mata pelajaran yang selesai Anda kerjakan.
                </div>
                <p className="text-xs text-slate-500">
                  Setelah Anda menyelesaikan dan mengirim ujian, rekap nilai mata pelajaran akan tampil otomatis di sini.
                </p>
                <button
                  type="button"
                  onClick={() => setActivePortalMenu('ujian')}
                  className="min-h-[40px] px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                >
                  Lihat Daftar Ujian
                </button>
              </div>
            ) : filteredRecapItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Tidak ada hasil mata pelajaran yang cocok dengan pencarian &ldquo;{recapSearch}&rdquo;.
              </div>
            ) : (
              <div className="overflow-x-auto cbt-scroll">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                      <th className="py-2.5 px-3">Mata Pelajaran / Ujian</th>
                      <th className="py-2.5 px-3">Waktu Selesai</th>
                      <th className="py-2.5 px-3 text-right">Dijawab</th>
                      <th className="py-2.5 px-3 text-right">KKM</th>
                      <th className="py-2.5 px-3 text-right">Nilai</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRecapItems.map(item => (
                      <tr key={item.sessionId} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">{item.subjectName}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {item.examTitle}
                            {item.subjectCode ? ` · ${item.subjectCode}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {item.finishedAt
                            ? new Date(item.finishedAt).toLocaleString('id-ID', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '-'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {item.totalQuestions > 0
                            ? `${item.answeredCount}/${item.totalQuestions}`
                            : `${item.answeredCount} soal`}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {item.kkm}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {showScoreRecapValues && item.gradePercentage !== null ? (
                            <div>
                              <span
                                className={`text-sm font-bold ${
                                  item.isPassed ? 'text-emerald-700' : 'text-rose-700'
                                }`}
                              >
                                {item.gradePercentage}
                              </span>
                              {item.totalPoints !== null && item.totalPoints > 0 && (
                                <span className="block text-[10px] text-slate-500">
                                  ({item.score}/{item.totalPoints} poin)
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 font-medium">Disembunyikan</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {!showScoreRecapValues ? (
                            <span className="text-slate-600 font-medium">Sudah Dikerjakan</span>
                          ) : item.hasEssayPending ? (
                            <span className="text-amber-700 font-semibold">
                              Menunggu Koreksi Esai ({item.isPassed ? 'Sementara Tuntas' : 'Sementara'})
                            </span>
                          ) : item.isPassed ? (
                            <span className="text-emerald-700 font-semibold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Tuntas</span>
                            </span>
                          ) : (
                            <span className="text-rose-700 font-semibold">Belum Tuntas</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        {/* Left Column: Schedule Selection & Token */}
        <div className="lg:col-span-2 space-y-5">
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-blue-600" />
                <span>Daftar Ujian Terjadwal {student?.classRoom ? `(${student.classRoom})` : ''}</span>
              </h2>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 font-medium">
                  {liveConfig.useSessionSystem ? 'Sistem Sesi Aktif' : 'Jadwal Otomatis'}
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-700 font-semibold tabular-nums">{schedules.length} Ujian</span>
              </div>
            </div>

            {schedules.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-sm">
                Tidak ada jadwal ujian untuk kelas Anda saat ini.
              </div>
            ) : (
              <div className="space-y-2.5">
                {schedules.map(sch => {
                  const isSelected = selectedSchedule?.id === sch.id;
                  const isActive = sch.status === 'active';
                  return (
                    <div
                      key={sch.id}
                      onClick={() => {
                        if (selectedSchedule?.id !== sch.id) {
                          setTokenInput('');
                          setErrorMsg('');
                        }
                        setSelectedSchedule(sch);
                      }}
                      className={`p-4 rounded-xl border cursor-pointer transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-blue-700">
                              {sch.subjectName}
                            </span>
                            {sch.gradeLevel && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="font-medium text-slate-500">
                                  {sch.gradeLevel}
                                </span>
                              </>
                            )}
                          </div>

                          <h3 className="font-bold text-slate-900 text-sm leading-snug">
                            {sch.title}
                          </h3>

                          {/* Target Classes */}
                          <div className="text-[11px] text-slate-500">
                            Sasaran:{' '}
                            <span className="text-slate-700 font-medium">
                              {sch.targetClasses && sch.targetClasses.length > 0 ? sch.targetClasses.join(', ') : 'Semua Kelas'}
                            </span>
                          </div>

                          {/* Time window */}
                          {(() => {
                            const useSession = Boolean(liveConfig.useSessionSystem);
                            const effectiveShift = student?.sessionShift && student.sessionShift !== 'Sesi 0'
                              ? student.sessionShift
                              : sch.sessionShift;
                            const matchedSessionCfg = useSession
                              ? liveConfig.sessionSchedules?.find(ss => ss.sessionKey === effectiveShift)
                              : undefined;
                            const displayStart = matchedSessionCfg?.startTime || sch.startTime || '07:30';
                            const displayEnd = matchedSessionCfg?.endTime || sch.endTime || '09:30';

                            return (
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 pt-1 tabular-nums">
                                <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                                  <Clock className="w-3.5 h-3.5 text-blue-600" />
                                  <span>{displayStart} – {displayEnd} WIB</span>
                                </span>
                                <span className="text-slate-300">·</span>
                                <span>{sch.date}</span>
                                <span className="text-slate-300">·</span>
                                <span>{sch.durationMinutes} Menit</span>
                                <span className="text-slate-300">·</span>
                                <span>KKM {sch.kkm}</span>
                                {useSession && (
                                  <>
                                    <span className="text-slate-300">·</span>
                                    <span className="font-semibold text-blue-700">
                                      {effectiveShift || 'Sesi 1'}
                                    </span>
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Quiet single typographic status indicator */}
                        <div className="text-left sm:text-right shrink-0">
                          <span
                            className={`text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 ${
                              isActive
                                ? 'text-emerald-700'
                                : sch.status === 'finished'
                                ? 'text-slate-500'
                                : 'text-amber-700'
                            }`}
                          >
                            {isActive ? (
                              <>
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>Aktif · Perlu Token</span>
                              </>
                            ) : (
                              <>
                                <Lock className="w-3.5 h-3.5" />
                                <span>{sch.status === 'finished' ? 'Selesai' : 'Menunggu Jadwal'}</span>
                              </>
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Token Input & Submission Box */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-500" />
              <span>Verifikasi Token &amp; Mulai Ujian</span>
            </h3>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Token Ujian Aktif (dari Pengawas Ruangan)
              </label>
              <input
                type="text"
                autoComplete="off"
                disabled={!selectedSchedule || selectedSchedule.status !== 'active'}
                value={tokenInput}
                onChange={e => {
                  setTokenInput(e.target.value.toUpperCase());
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder={
                  selectedSchedule?.status === 'active'
                    ? 'Masukkan token aktif'
                    : 'Menunggu jadwal ujian berstatus AKTIF...'
                }
                maxLength={12}
                className="w-full min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono font-bold tracking-widest text-base sm:text-lg uppercase focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors"
              />
              <p className="text-[11px] text-slate-500 mt-1.5">
                Token diperbarui berkala ({liveConfig.tokenAutoRotate !== false ? `setiap ${liveConfig.tokenRefreshIntervalMinutes || 15} menit` : 'sesuai rilis pengawas'}).
              </p>
            </div>

            {/* Anti-cheat agreement */}
            <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreedTerms}
                  onChange={e => setAgreedTerms(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-blue-600 focus:ring-blue-500 w-4 h-4 shrink-0"
                />
                <span className="text-amber-950 leading-relaxed font-medium">
                  Saya berjanji mengerjakan ujian secara jujur dan mandiri serta memahami sistem dilengkapi penguncian layar dan deteksi perpindahan aplikasi.
                </span>
              </label>
            </div>

            {errorMsg && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {selectedSchedule && selectedSchedule.status !== 'active' && (
              <div className="p-3 bg-slate-50 text-slate-700 text-xs rounded-xl border border-slate-200">
                {selectedSchedule.status === 'finished' ? (
                  <>
                    Waktu pelaksanaan ujian <strong>{selectedSchedule.date}</strong> ({selectedSchedule.startTime} – {selectedSchedule.endTime} WIB) telah berakhir.
                  </>
                ) : !liveConfig.useSessionSystem || selectedSchedule.autoScheduleMode !== false ? (
                  <>
                    Jadwal otomatis dimulai pada <strong>{selectedSchedule.date}</strong> ({selectedSchedule.startTime} – {selectedSchedule.endTime} WIB) tanpa menunggu Admin.
                  </>
                ) : (
                  <>
                    Mode Manual ({student?.sessionShift || selectedSchedule.sessionShift || 'Sesi 1'}): menunggu aktivasi dari Pengawas Ruangan atau Admin.
                  </>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleStartExam}
              disabled={loading || !selectedSchedule || selectedSchedule.status !== 'active'}
              className="w-full min-h-[48px] py-3 px-6 rounded-xl font-semibold text-sm text-white bg-blue-600 hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <span>Menghubungkan Sesi Ujian...</span>
              ) : selectedSchedule && selectedSchedule.status !== 'active' ? (
                <span>
                  {selectedSchedule.status === 'finished'
                    ? 'Waktu Ujian Telah Berakhir'
                    : !liveConfig.useSessionSystem || selectedSchedule.autoScheduleMode !== false
                    ? `Menunggu Jadwal (${selectedSchedule.startTime || '07:30'} WIB)`
                    : 'Menunggu Aktivasi Pengawas'}
                </span>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>Mulai Ujian</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Column: Anti-Cheat & Device Pre-Check */}
        <div className="space-y-5">
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-emerald-600" />
              <span>Pemeriksaan Sistem</span>
            </h3>

            <div className="divide-y divide-slate-100 text-xs">
              <div className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2 text-slate-700 font-medium">
                  <Monitor className="w-4 h-4 text-blue-600" />
                  <span>Layar Penuh</span>
                </div>
                <span className="text-emerald-700 font-semibold flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Aktif</span>
                </span>
              </div>

              <div className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2 text-slate-700 font-medium">
                  <ShieldAlert className="w-4 h-4 text-slate-500" />
                  <span>Batas Toleransi</span>
                </div>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  Maks. {config.maxViolations}x
                </span>
              </div>

              <div className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2 text-slate-700 font-medium">
                  <Camera className="w-4 h-4 text-slate-500" />
                  <span>Kamera Pengawas</span>
                </div>
                <span className="font-semibold text-slate-700">
                  {config.aiProctoringEnabled ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
            </div>

            {/* Optional Camera Self-Check */}
            {config.aiProctoringEnabled && (
              <div className="pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Uji Kamera:
                  </span>
                  {!cameraReady ? (
                    <button
                      type="button"
                      onClick={initCameraTest}
                      className="text-xs text-blue-600 hover:text-blue-700 font-semibold hover:underline cursor-pointer"
                    >
                      Nyalakan Kamera
                    </button>
                  ) : (
                    <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Siap</span>
                    </span>
                  )}
                </div>

                {cameraReady && (
                  <div className="relative rounded-xl overflow-hidden aspect-video bg-slate-900 border border-slate-200">
                    <video
                      autoPlay
                      playsInline
                      muted
                      ref={video => {
                        if (video && cameraStream) video.srcObject = cameraStream;
                      }}
                      className="w-full h-full object-cover transform -scale-x-100"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Tips */}
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs text-xs text-slate-700 space-y-2">
            <div className="font-bold text-slate-900 text-xs pb-1.5 border-b border-slate-100">
              Catatan Peserta
            </div>
            <ul className="list-disc list-inside space-y-1.5 text-[11px] leading-relaxed text-slate-600">
              <li>Jangan menekan tombol Home, ganti tab, atau membuka aplikasi lain.</li>
              <li>Hindari split-screen atau jendela melayang selama ujian berlangsung.</li>
              <li>Jika layar terkunci, lapor pengawas ruang agar akses dibuka kembali.</li>
              <li>Waktu ujian sinkron otomatis dengan server pusat.</li>
            </ul>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
