import React, { useState, useEffect, useMemo } from 'react';
import { Student, ExamSchedule, SystemConfig, ClassRoomGroup, SchoolProfile } from '../types/cbt.ts';
import {
  fetchSchedules,
  fetchClasses,
  fetchConfig,
  fetchSchoolProfile,
  startExamSession,
  fetchStudentScoreRecap,
  StudentScoreRecapItem,
} from '../utils/api.ts';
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
  Zap,
  Award,
  Search,
  RefreshCw,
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

  useEffect(() => {
    setLiveConfig(config);
  }, [config]);

  useEffect(() => {
    let active = true;

    const loadStudentSchedules = async () => {
      try {
        const [list, clsList, latestCfg, latestProfile, recapData] = await Promise.all([
          fetchSchedules(),
          fetchClasses().catch(() => [] as ClassRoomGroup[]),
          fetchConfig().catch(() => null),
          fetchSchoolProfile().catch(() => null),
          student?.id ? fetchStudentScoreRecap(student.id).catch(() => null) : Promise.resolve(null),
        ]);
        if (!active) return;
        if (latestCfg) setLiveConfig(latestCfg);
        if (latestProfile) setSchoolProfile(latestProfile);
        if (recapData) {
          setScoreRecapItems(Array.isArray(recapData.items) ? recapData.items : []);
          setShowScoreRecapValues(recapData.showScoreAfterSubmit !== false);
        }
        if (!Array.isArray(list)) {
          setSchedules([]);
          return;
        }

        const studentClass = String(student?.classRoom || '').trim();
        const matchedClassGroup = Array.isArray(clsList)
          ? clsList.find(c => c.name.trim().toLowerCase() === studentClass.toLowerCase())
          : undefined;
        const studentGradeLevel = matchedClassGroup?.gradeLevel?.trim() || '';

        const relevant = list.filter(s => {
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

        setSchedules(relevant);
        setSelectedSchedule(prev => {
          if (prev) {
            const refreshed = relevant.find(s => s.id === prev.id);
            if (refreshed) return refreshed;
          }
          return relevant.find(s => s.status === 'active') || relevant[0] || null;
        });
      } catch (err) {
        console.warn('Failed to load schedules in StudentPortal:', err);
      }
    };

    loadStudentSchedules();
    const interval = setInterval(loadStudentSchedules, 4000);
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

    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('cbt_cloud_updated', handleSyncEvent);
      window.removeEventListener('cbt_config_updated', handleSyncEvent);
      if (cameraStream) {
        cameraStream.getTracks().forEach(t => t.stop());
      }
    };
  }, [student?.classRoom, student?.id]);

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
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      {/* Active Exam Banner */}
      {activeExamTitle && (
        <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-purple-800 rounded-2xl p-4 text-white shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <img
              src={activeSchoolLogo}
              alt="Logo Sekolah"
              className="w-10 h-10 object-contain bg-white rounded-xl p-0.5 shadow-xs shrink-0"
            />
            <div>
              <div className="text-[11px] font-bold text-blue-200 uppercase tracking-widest">
                {activeSchoolName}
              </div>
              <h2 className="text-base font-black tracking-wide text-white">
                {activeExamTitle}
              </h2>
            </div>
          </div>
          <div className="text-left sm:text-right text-xs shrink-0">
            <span className="inline-block px-3.5 py-1.5 bg-white/15 backdrop-blur-xs rounded-full font-bold whitespace-nowrap border border-white/20">
              TP {activeAcademicYear} • Semester {activeSemester}
            </span>
          </div>
        </div>
      )}

      {/* Student Identity Card */}
      <div className="bg-white rounded-2xl p-6 text-slate-800 border border-slate-200 shadow-xs">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-4">
            <img
              src={activeSchoolLogo}
              alt="Logo Sekolah"
              className="w-16 h-16 rounded-2xl object-contain bg-white border border-slate-200 p-1 shadow-2xs shrink-0"
            />
            <div>
              <div className="flex items-center space-x-2">
                <h1 className="text-xl font-bold text-slate-900">{student?.name || 'Peserta Ujian'}</h1>
                <span className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full font-semibold">
                  Peserta Terverifikasi
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 mt-1.5 font-mono">
                <span>NISN: <b className="text-slate-800">{student?.nisn || '-'}</b></span>
                <span>• No. Peserta: <b className="text-slate-800">{student?.noPeserta || '-'}</b></span>
                <span>• Kelas: <b className="text-slate-800">{student?.classRoom || '-'}</b></span>
                <span>• Ruangan: <b className="text-slate-800">{student?.roomName || '-'}</b></span>
                <span>
                  • Sesi:{' '}
                  <b className="text-indigo-700">
                    {student?.sessionShift || 'Sesi 0'}
                    {(student?.sessionShift || 'Sesi 0') === 'Sesi 0' ? ' (Otomatis)' : ''}
                  </b>
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-2 bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-xl text-xs text-slate-700">
            <Zap className="w-4 h-4 text-amber-500" />
            <div>
              <div className="text-[10px] text-slate-500">Mode Ringan (HP Rendah):</div>
              <div className="font-bold text-emerald-700">Aktif (Hemat Baterai & Kuota)</div>
            </div>
          </div>
        </div>
      </div>

      {/* Portal Menu Switcher (Daftar Ujian vs Rekap Nilai) */}
      <div className="bg-white rounded-2xl p-2 border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActivePortalMenu('ujian')}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center space-x-2 transition whitespace-nowrap cursor-pointer ${
              activePortalMenu === 'ujian'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>Daftar & Mulai Ujian</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePortalMenu('nilai');
              void handleRefreshScoreRecap();
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center space-x-2 transition whitespace-nowrap cursor-pointer ${
              activePortalMenu === 'nilai'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Award className="w-4 h-4" />
            <span>Rekap Nilai ({scoreRecapItems.length})</span>
          </button>
        </div>

        <span className="text-[11px] text-slate-500 px-2 hidden sm:inline">
          {activePortalMenu === 'ujian'
            ? 'Pilih jadwal aktif lalu masukkan token untuk mengerjakan soal'
            : 'Menampilkan hasil mata pelajaran yang telah selesai dikerjakan'}
        </span>
      </div>

      {activePortalMenu === 'nilai' ? (
        <div className="space-y-6">
          {/* Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-slate-500">Mapel Dikerjakan</div>
              <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">
                {recapSummary.totalCompleted}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-slate-500">Rata-Rata Nilai</div>
              <div className="text-2xl font-black font-mono tabular-nums text-blue-700 mt-1">
                {showScoreRecapValues && recapSummary.averageGrade !== null
                  ? recapSummary.averageGrade
                  : '-'}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-slate-500">Nilai Tertinggi</div>
              <div className="text-2xl font-black font-mono tabular-nums text-emerald-700 mt-1">
                {showScoreRecapValues && recapSummary.highestGrade !== null
                  ? recapSummary.highestGrade
                  : '-'}
              </div>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
              <div className="text-xs font-semibold text-slate-500">Ketuntasan (≥ KKM)</div>
              <div className="text-2xl font-black font-mono tabular-nums text-slate-900 mt-1">
                {showScoreRecapValues
                  ? `${recapSummary.passedCount}/${recapSummary.totalCompleted}`
                  : '-'}
              </div>
            </div>
          </div>

          {/* Rekap Table Card */}
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                  <Award className="w-5 h-5 text-blue-600" />
                  <span>Rekap Nilai Ujian Per Mata Pelajaran</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Daftar mata pelajaran dan asesmen yang telah selesai Anda kerjakan.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={recapSearch}
                    onChange={e => setRecapSearch(e.target.value)}
                    placeholder="Cari mata pelajaran..."
                    className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-300 bg-white text-slate-800 font-medium focus:outline-none focus:border-blue-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleRefreshScoreRecap}
                  disabled={recapLoading}
                  className="p-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 transition cursor-pointer"
                  title="Muat Ulang Rekap Nilai"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${recapLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {!showScoreRecapValues && scoreRecapItems.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 font-medium">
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
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  Lihat Daftar Ujian
                </button>
              </div>
            ) : filteredRecapItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Tidak ada hasil mata pelajaran yang cocok dengan pencarian &ldquo;{recapSearch}&rdquo;.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-bold">
                      <th className="py-2.5 px-3">Mata Pelajaran / Ujian</th>
                      <th className="py-2.5 px-3">Waktu Selesai</th>
                      <th className="py-2.5 px-3 text-right">Dijawab</th>
                      <th className="py-2.5 px-3 text-right">KKM</th>
                      <th className="py-2.5 px-3 text-right">Nilai</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredRecapItems.map(item => (
                      <tr key={item.sessionId} className="hover:bg-slate-50/80 transition">
                        <td className="py-3 px-3">
                          <div className="font-bold text-slate-900">{item.subjectName}</div>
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
                                className={`text-sm font-black ${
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
                            <span className="text-slate-400 font-semibold">Disembunyikan</span>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {!showScoreRecapValues ? (
                            <span className="text-slate-600 font-semibold">Sudah Dikerjakan</span>
                          ) : item.hasEssayPending ? (
                            <span className="text-amber-700 font-bold">
                              Menunggu Koreksi Esai ({item.isPassed ? 'Sementara Tuntas' : 'Sementara'})
                            </span>
                          ) : item.isPassed ? (
                            <span className="text-emerald-700 font-bold inline-flex items-center space-x-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Tuntas</span>
                            </span>
                          ) : (
                            <span className="text-rose-700 font-bold">Belum Tuntas</span>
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
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left Column: Schedule Selection & Token */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <Calendar className="w-5 h-5 text-blue-600" />
                <span>Daftar Ujian Terjadwal {student?.classRoom ? `untuk ${student.classRoom}` : ''}</span>
              </h2>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold border ${
                    liveConfig.useSessionSystem
                      ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {liveConfig.useSessionSystem
                    ? '⚙ Sistem Sesi Aktif (Jadwal Manual)'
                    : '⚡ Jadwal Otomatis (Sesi Tidak Berlaku)'}
                </span>
                <span className="text-xs text-slate-500 font-semibold">{schedules.length} Ujian Terdaftar</span>
              </div>
            </div>

            {schedules.length === 0 ? (
              <div className="text-center py-8 text-slate-500 text-sm">
                Tidak ada jadwal ujian untuk kelas Anda saat ini.
              </div>
            ) : (
              <div className="space-y-3">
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
                      className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50/60 shadow-sm ring-1 ring-blue-400'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                        <div className="space-y-1.5 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                              {sch.subjectName}
                            </span>
                            {sch.gradeLevel && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">
                                🎓 {sch.gradeLevel}
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                isActive
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : sch.status === 'finished'
                                  ? 'bg-slate-100 text-slate-600 border border-slate-200'
                                  : 'bg-amber-100 text-amber-800 border border-amber-300'
                              }`}
                            >
                              {isActive ? '● AKTIF (Bisa Dikerjakan)' : sch.status === 'finished' ? 'Selesai' : '⏳ Menunggu Waktu Mulai'}
                            </span>
                          </div>

                          <h3 className="font-bold text-slate-900 text-sm">
                            {sch.title}
                          </h3>

                          {/* Target Classes */}
                          <div className="text-[11px] text-slate-600 flex items-center space-x-1">
                            <span className="font-bold text-slate-700">🎯 Sasaran Rombel:</span>
                            <span className="text-slate-600">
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
                              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 pt-1">
                                <span className="flex items-center space-x-1 font-semibold text-slate-700">
                                  <Clock className="w-3.5 h-3.5 text-blue-600" />
                                  <span>{displayStart} - {displayEnd} WIB</span>
                                </span>
                                <span>• Tanggal: <b>{sch.date}</b></span>
                                <span>• Durasi: <b>{sch.durationMinutes} Menit</b></span>
                                <span>• KKM: <b>{sch.kkm}</b></span>
                                {useSession ? (
                                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold text-[10px]">
                                    {effectiveShift || 'Sesi 1'}
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 font-semibold text-[10px]">
                                    Jadwal Sesi Tidak Berlaku
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </div>

                        <div className="text-left sm:text-right flex sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-1">
                          <span
                            className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                              isActive
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : sch.status === 'finished'
                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {isActive
                              ? '🔑 Input Token Diperlukan'
                              : sch.status === 'finished'
                              ? '🔒 Ujian Ditutup'
                              : '🔒 Token Belum Rilis'}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {!liveConfig.useSessionSystem || sch.autoScheduleMode
                              ? '⚡ Otomatis Waktu'
                              : '⚙ Manual (Sistem Sesi)'}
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
          <div className="bg-white rounded-2xl p-6 border-2 border-slate-300 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <KeyRound className="w-4 h-4 text-amber-500" />
              <span>Verifikasi Token & Mulai Sesi Ujian</span>
            </h3>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Input Ulang Token Ujian (Minta Token Terbaru ke Pengawas Ruangan)
              </label>
              <div className="relative">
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
                      ? 'Masukkan token aktif dari Pengawas/Admin'
                      : 'Menunggu jadwal ujian berstatus AKTIF...'
                  }
                  maxLength={12}
                  className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-mono font-bold tracking-widest text-lg uppercase focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                />
              </div>
              <p className="text-[11px] text-slate-600 mt-1 font-medium">
                Token berubah otomatis secara berkala ({liveConfig.tokenAutoRotate !== false ? `setiap ${liveConfig.tokenRefreshIntervalMinutes || 15} menit` : 'sesuai rilis pengawas'}). Peserta wajib menginput ulang token aktif setiap hendak mengerjakan soal.
              </p>
            </div>

            {/* Anti-cheat agreement */}
            <div className="p-3.5 bg-amber-50/90 border-2 border-amber-300 rounded-xl text-xs space-y-2">
              <label className="flex items-start space-x-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreedTerms}
                  onChange={e => setAgreedTerms(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-amber-950 leading-relaxed font-semibold">
                  Saya berjanji mengerjakan ujian ini secara jujur dan mandiri. Saya memahami bahwa sistem dilengkapi penguncian layar, deteksi beralih aplikasi, dan AI proctoring yang akan mencatat setiap pelanggaran.
                </span>
              </label>
            </div>

            {errorMsg && (
              <div className="p-3 bg-rose-50 border-2 border-rose-300 text-rose-900 rounded-xl text-xs flex items-center space-x-2 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {selectedSchedule && selectedSchedule.status !== 'active' && (
              <div className="p-3 bg-amber-50 text-amber-950 text-xs rounded-xl border-2 border-amber-300 font-medium">
                {!liveConfig.useSessionSystem || selectedSchedule.autoScheduleMode ? (
                  <>
                    ⏳ Jadwal Otomatis: Ujian ini dijadwalkan pada <b>{selectedSchedule.date}</b> ({selectedSchedule.startTime} - {selectedSchedule.endTime} WIB). Sesi dan token akan otomatis aktif saat waktu mulai tiba.
                  </>
                ) : (
                  <>
                    ⏳ Sistem Sesi Aktif (Jadwal Manual): Ujian ini berstatus <b>{selectedSchedule.status.toUpperCase()}</b> dan menunggu diaktifkan secara manual oleh Admin/Pengawas ({student?.sessionShift || selectedSchedule.sessionShift || 'Sesi 1'}).
                  </>
                )}
              </div>
            )}

            <button
              onClick={handleStartExam}
              disabled={loading || !selectedSchedule || selectedSchedule.status !== 'active'}
              className="w-full py-3.5 px-6 rounded-xl font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.99] transition shadow-lg shadow-blue-500/25 flex items-center justify-center space-x-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {loading ? (
                <span>Menghubungkan Sesi Ujian...</span>
              ) : selectedSchedule && selectedSchedule.status !== 'active' ? (
                <span>
                  {!liveConfig.useSessionSystem || selectedSchedule.autoScheduleMode
                    ? `MENUNGGU JADWAL AKTIF (${selectedSchedule.startTime || '07:30'} WIB)`
                    : 'MENUNGGU AKTIVASI MANUAL PENGAWAS'}
                </span>
              ) : (
                <>
                  <Play className="w-5 h-5 fill-current" />
                  <span>MULAI UJIAN</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Column: Anti-Cheat & Device Pre-Check */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl p-6 border-2 border-slate-300 shadow-sm space-y-4">
            <h3 className="text-sm font-bold text-slate-900 flex items-center space-x-2">
              <ShieldAlert className="w-4 h-4 text-emerald-600" />
              <span>Pemeriksaan Sistem Anti-Curang</span>
            </h3>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between p-3 rounded-xl bg-white border-2 border-slate-200">
                <div className="flex items-center space-x-2 text-slate-800 font-semibold">
                  <Monitor className="w-4 h-4 text-blue-600" />
                  <span>Kunci Layar Penuh (Fullscreen Lock)</span>
                </div>
                <span className="text-emerald-700 font-bold flex items-center space-x-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Wajib</span>
                </span>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-white border-2 border-slate-200">
                <div className="flex items-center space-x-2 text-slate-800 font-semibold">
                  <ShieldAlert className="w-4 h-4 text-indigo-600" />
                  <span>Batas Toleransi Keluar Layar</span>
                </div>
                <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-300">
                  Maks. {config.maxViolations}x Peringatan
                </span>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-white border-2 border-slate-200">
                <div className="flex items-center space-x-2 text-slate-800 font-semibold">
                  <Camera className="w-4 h-4 text-purple-600" />
                  <span>Pengawasan AI Proctoring</span>
                </div>
                <span className="text-purple-700 font-bold bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                  {config.aiProctoringEnabled ? 'Aktif (Ringan)' : 'Nonaktif'}
                </span>
              </div>
            </div>

            {/* Optional Camera Self-Check */}
            {config.aiProctoringEnabled && (
              <div className="pt-3 border-t-2 border-slate-200">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">
                    Uji Kamera Pengawas:
                  </span>
                  {!cameraReady ? (
                    <button
                      type="button"
                      onClick={initCameraTest}
                      className="text-xs text-blue-600 hover:text-blue-800 font-bold underline cursor-pointer"
                    >
                      Nyalakan Kamera
                    </button>
                  ) : (
                    <span className="text-xs text-emerald-700 font-bold flex items-center space-x-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Siap Digunakan</span>
                    </span>
                  )}
                </div>

                {cameraReady && (
                  <div className="relative rounded-xl overflow-hidden aspect-video bg-black border-2 border-slate-300">
                    <video
                      autoPlay
                      playsInline
                      muted
                      ref={video => {
                        if (video && cameraStream) video.srcObject = cameraStream;
                      }}
                      className="w-full h-full object-cover transform -scale-x-100"
                    />
                    <div className="absolute bottom-2 left-2 bg-black/80 backdrop-blur-sm text-[10px] text-emerald-400 font-mono px-2 py-0.5 rounded border border-emerald-500/30">
                      ● AI PROCTOR STANDBY
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Tips for low-spec devices */}
          <div className="bg-white rounded-2xl p-5 border-2 border-slate-300 shadow-sm text-xs text-slate-800 space-y-2">
            <div className="font-bold text-slate-900 text-xs pb-1.5 border-b border-slate-200 flex items-center space-x-1.5">
              <span>📌 Catatan untuk Peserta:</span>
            </div>
            <ul className="list-disc list-inside space-y-1.5 text-[11px] leading-relaxed text-slate-700 font-medium">
              <li>Jangan menekan tombol Home, ganti tab, atau membuka aplikasi lain.</li>
              <li>Jangan split-screen atau floating window di ponsel.</li>
              <li>Jika layar terkunci, segera angkat tangan agar pengawas mereset akun Anda.</li>
              <li>Waktu ujian dihitung dari server pusat sehingga aman dari manipulasi jam perangkat.</li>
            </ul>
          </div>
        </div>
      </div>
      )}
    </div>
  );
};
