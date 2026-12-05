import React, { useState, useEffect, useMemo } from 'react';
import {
  Proctor,
  ExamSchedule,
  StudentExamSession,
  ExamRoom,
  SystemConfig,
  BroadcastMessage,
} from '../types/cbt.ts';
import {
  fetchSchedules,
  fetchRooms,
  fetchConfig,
  fetchProctorSessions,
  resetStudentSession,
  sendBroadcastMessage,
  fetchBroadcastMessages,
  fetchSchoolProfile,
} from '../utils/api.ts';
import { signInWithFirebaseGoogle } from '../firebase.ts';
import {
  CloudSyncStatusSnapshot,
  forceFlushCloudSync,
  getCloudSyncSnapshot,
  refreshCloudConnectionAndListeners,
  subscribeCloudSyncState,
} from '../utils/cloudSync.ts';
import { DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';
import {
  ShieldAlert,
  Lock,
  Unlock,
  Radio,
  Clock,
  AlertTriangle,
  Search,
  RefreshCw,
  Send,
  Eye,
  CheckCircle2,
  Users,
  KeyRound,
  Copy,
  Check,
  Cloud,
  CloudOff,
} from 'lucide-react';
import { ProctorProgressChart } from './ProctorProgressChart.tsx';

interface ProctorDashboardProps {
  proctor: Proctor;
}

export const ProctorDashboard: React.FC<ProctorDashboardProps> = ({ proctor }) => {
  const [schedules, setSchedules] = useState<ExamSchedule[]>([]);
  const [rooms, setRooms] = useState<ExamRoom[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('');
  const [roomFilter, setRoomFilter] = useState<string>(proctor.roomName || 'Semua Ruangan');
  const [sessions, setSessions] = useState<StudentExamSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'LOCKED' | 'IN_PROGRESS' | 'SUBMITTED'>('ALL');

  // Reset modal state
  const [resetModalSession, setResetModalSession] = useState<StudentExamSession | null>(null);
  const [resetReason, setResetReason] = useState('Siswa telah diverifikasi & diberi peringatan oleh pengawas');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  // Broadcast state
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastNotice, setBroadcastNotice] = useState<string | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [broadcastHistory, setBroadcastHistory] = useState<
    Array<BroadcastMessage & { sender?: string; timestamp?: number }>
  >([]);

  // Full Online Cloud Firestore sync status
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncStatusSnapshot>(() =>
    getCloudSyncSnapshot()
  );
  const [cloudConnecting, setCloudConnecting] = useState(false);
  const [cloudConnectError, setCloudConnectError] = useState<string | null>(null);

  // Active School Logo & Live Token Countdown State
  const [schoolLogo, setSchoolLogo] = useState<string>(DEFAULT_SCHOOL_LOGO);
  const [sysConfig, setSysConfig] = useState<SystemConfig | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [copiedToken, setCopiedToken] = useState(false);

  const loadRooms = async () => {
    try {
      const list = await fetchRooms();
      if (Array.isArray(list)) {
        setRooms(list);
      }
    } catch (e) {
      console.warn('Failed to fetch exam rooms:', e);
    }
  };

  const loadSchedulesAndConfig = async () => {
    try {
      const [list, cfg] = await Promise.all([
        fetchSchedules(),
        fetchConfig().catch(() => null),
      ]);
      if (Array.isArray(list)) {
        setSchedules(list);
        setSelectedScheduleId(prev => prev || list.find(s => s.status === 'active')?.id || list[0]?.id || '');
      }
      if (cfg) {
        setSysConfig(cfg);
        if (cfg.schoolLogo) {
          setSchoolLogo(cfg.schoolLogo);
        }
      }
    } catch (e) {
      console.warn('Failed to fetch schedules/config:', e);
    }
  };

  useEffect(() => {
    fetchSchoolProfile().then(p => {
      if (p?.schoolLogo) setSchoolLogo(p.schoolLogo);
    }).catch(() => {});
    loadRooms();
    loadSchedulesAndConfig();
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Refresh schedules immediately when countdown crosses 0
  useEffect(() => {
    if (sysConfig?.tokenNextChangeAt && nowTick >= sysConfig.tokenNextChangeAt) {
      loadSchedulesAndConfig();
    }
  }, [nowTick, sysConfig?.tokenNextChangeAt]);

  useEffect(() => {
    const unsub = subscribeCloudSyncState(setCloudSyncState);
    return () => unsub();
  }, []);

  const handleConnectGoogleCloud = async () => {
    setCloudConnecting(true);
    setCloudConnectError(null);
    try {
      await signInWithFirebaseGoogle();
      await refreshCloudConnectionAndListeners();
      if (cloudSyncState.pendingCount > 0) {
        await forceFlushCloudSync();
      }
    } catch (err: any) {
      setCloudConnectError(err?.message || 'Gagal menghubungkan akun Google Cloud Firestore.');
    } finally {
      setCloudConnecting(false);
    }
  };

  // Poll sessions, broadcasts & schedules/config periodically
  const loadBroadcasts = async () => {
    try {
      const list = await fetchBroadcastMessages(roomFilter);
      if (Array.isArray(list)) {
        setBroadcastHistory(list);
      }
    } catch {
      // Ignore transient broadcast fetch errors
    }
  };

  const loadSessions = async () => {
    try {
      const data = await fetchProctorSessions(selectedScheduleId || undefined, roomFilter);
      setSessions(data);
    } catch (e) {
      console.warn('Failed to fetch proctor sessions:', e);
    }
  };

  useEffect(() => {
    loadSessions();
    loadBroadcasts();
    const interval = setInterval(() => {
      loadSessions();
      loadSchedulesAndConfig();
      loadBroadcasts();
    }, 4000);
    const handleCloudUpdated = (e: any) => {
      const cols: string[] = Array.isArray(e?.detail?.collections) ? e.detail.collections : [];
      if (cols.length === 0 || cols.includes('sessions')) {
        loadSessions();
      }
      if (cols.length === 0 || cols.includes('broadcasts')) {
        loadBroadcasts();
      }
      if (cols.length === 0 || cols.includes('rooms')) {
        loadRooms();
      }
      if (cols.length === 0 || cols.includes('schedules') || cols.includes('cbt_configs')) {
        loadSchedulesAndConfig();
      }
      if (cols.includes('schoolProfile') || cols.includes('cbt_configs')) {
        fetchSchoolProfile().then(p => {
          if (p?.schoolLogo) setSchoolLogo(p.schoolLogo);
        }).catch(() => {});
      }
    };
    const handleConfigUpdated = (e: any) => {
      if (e?.detail?.schoolLogo) {
        setSchoolLogo(e.detail.schoolLogo);
      }
      loadSchedulesAndConfig();
    };
    window.addEventListener('cbt_cloud_updated', handleCloudUpdated);
    window.addEventListener('cbt_config_updated', handleConfigUpdated);
    return () => {
      clearInterval(interval);
      window.removeEventListener('cbt_cloud_updated', handleCloudUpdated);
      window.removeEventListener('cbt_config_updated', handleConfigUpdated);
    };
  }, [selectedScheduleId, roomFilter]);

  const handleResetStudent = async () => {
    if (!resetModalSession) return;
    setResetting(true);
    setResetError(null);
    try {
      await resetStudentSession(resetModalSession.id, proctor.name, resetReason);
      setResetModalSession(null);
      await loadSessions();
    } catch (err: any) {
      setResetError(err.message || 'Gagal mereset siswa');
    } finally {
      setResetting(false);
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastText.trim()) return;
    setBroadcastSending(true);
    setBroadcastError(null);
    try {
      await sendBroadcastMessage(roomFilter, proctor.name, broadcastText.trim(), {
        senderRole: 'pengawas',
      });
      setBroadcastNotice(`Pesan terkirim Full Online ke ruangan: "${broadcastText}"`);
      setBroadcastText('');
      await loadBroadcasts();
      setTimeout(() => setBroadcastNotice(null), 4000);
    } catch (err: any) {
      setBroadcastError(err.message || 'Gagal mengirim pengumuman');
    } finally {
      setBroadcastSending(false);
    }
  };

  // Filter sessions
  const filteredSessions = sessions.filter(s => {
    if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      return (
        (s.studentName || '').toLowerCase().includes(q) ||
        (s.studentNisn || '').includes(q) ||
        (s.studentClass || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  // Calculate stats
  const totalStudents = sessions.length;
  const inProgressCount = sessions.filter(s => s.status === 'IN_PROGRESS').length;
  const lockedCount = sessions.filter(s => s.status === 'LOCKED').length;
  const submittedCount = sessions.filter(s => s.status === 'SUBMITTED').length;
  const totalViolations = sessions.reduce((acc, s) => acc + s.violations.length, 0);

  // Daftar ruangan dinamis dari Data Ruang Ujian pada halaman Admin
  const roomOptions = useMemo(() => {
    const map = new Map<string, { value: string; label: string }>();

    rooms.forEach(r => {
      const name = String(r?.name || '').trim();
      if (!name) return;
      const code = String(r?.code || '').trim();
      map.set(name, {
        value: name,
        label: code ? `${name} (${code})` : name,
      });
    });

    if (
      proctor.roomName &&
      proctor.roomName !== 'Semua Ruangan' &&
      !map.has(proctor.roomName)
    ) {
      map.set(proctor.roomName, {
        value: proctor.roomName,
        label: proctor.roomName,
      });
    }

    if (map.size === 0) {
      sessions.forEach(s => {
        const name = String(s?.roomName || '').trim();
        if (name && !map.has(name)) {
          map.set(name, { value: name, label: name });
        }
      });
    }

    return [
      { value: 'Semua Ruangan', label: `Semua Ruangan (${map.size} Ruang)` },
      ...Array.from(map.values()),
    ];
  }, [rooms, proctor.roomName, sessions]);

  const activeRoomMeta = rooms.find(r => r.name === roomFilter);
  const selectedSchedule = schedules.find(s => s.id === selectedScheduleId) || schedules[0] || null;
  const remainingSec =
    selectedSchedule?.status === 'active' &&
    sysConfig?.tokenAutoRotate !== false &&
    sysConfig?.tokenNextChangeAt
      ? Math.max(0, Math.floor((sysConfig.tokenNextChangeAt - nowTick) / 1000))
      : null;
  const countdownText =
    remainingSec !== null
      ? `${String(Math.floor(remainingSec / 60)).padStart(2, '0')}:${String(remainingSec % 60).padStart(2, '0')}`
      : null;

  const handleCopyToken = (tok: string) => {
    navigator.clipboard?.writeText(tok).then(() => {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    }).catch(() => {});
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      {/* Header bar */}
      <div className="bg-white rounded-2xl p-6 text-slate-800 border-2 border-slate-300 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <img
            src={schoolLogo || sysConfig?.schoolLogo || DEFAULT_SCHOOL_LOGO}
            alt="Logo Sekolah"
            className="w-14 h-14 rounded-2xl object-contain bg-white border-2 border-slate-300 p-1 shadow-2xs shrink-0"
          />
          <div>
            <div className="flex items-center space-x-2">
              <h1 className="text-xl font-black text-slate-900 tracking-tight">Pusat Pengawasan Ruangan (Live Proctor)</h1>
              <span className="text-xs bg-emerald-100 text-emerald-800 border border-emerald-300 px-2.5 py-0.5 rounded-full font-bold">
                ● Sesi Live
              </span>
            </div>
            <p className="text-xs text-slate-700 mt-1 font-medium">
              Pengawas: <b className="text-slate-900 font-bold">{proctor.name}</b> • Kode Ruang:{' '}
              <b className="text-slate-900 font-bold">{activeRoomMeta?.code || proctor.code || 'ALL'}</b> • Lokasi:{' '}
              <b className="text-slate-900 font-bold">
                {roomFilter === 'Semua Ruangan' ? proctor.roomName : roomFilter}
              </b>
            </p>
          </div>
        </div>

        {/* Filter Selection Controls */}
        <div className="flex flex-wrap items-center gap-3">
          {/* Schedule Select */}
          <select
            value={selectedScheduleId}
            onChange={e => setSelectedScheduleId(e.target.value)}
            className="px-3.5 py-2 bg-white border-2 border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 font-bold shadow-2xs cursor-pointer"
          >
            {schedules.map(sch => (
              <option key={sch.id} value={sch.id}>
                {sch.subjectName} ({sch.title})
              </option>
            ))}
          </select>

          {/* Room Filter (terintegrasi Data Ruang Ujian Admin) */}
          <select
            value={roomFilter}
            onChange={e => setRoomFilter(e.target.value)}
            className="px-3.5 py-2 bg-white border-2 border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 font-bold shadow-2xs cursor-pointer"
          >
            {roomOptions.map(r => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>

          <button
            onClick={() => {
              loadRooms();
              loadSchedulesAndConfig();
              loadSessions();
              loadBroadcasts();
            }}
            className="p-2.5 bg-white hover:bg-slate-100 border-2 border-slate-300 rounded-xl text-slate-800 transition shadow-2xs cursor-pointer"
            title="Refresh Data Ruangan, Token & Sesi"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full Online Cloud Firestore Status Strip */}
      <div className="bg-white rounded-2xl px-4 py-3 border-2 border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center space-x-2.5">
          {cloudSyncState.online && cloudSyncState.staffAuthorized && cloudSyncState.realtimeListenerActive ? (
            <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <CloudOff className="w-4 h-4 text-amber-600 shrink-0" />
          )}
          <div>
            <span className="font-bold text-slate-900">
              Koneksi Database Full Online:{' '}
              {!cloudSyncState.online
                ? 'Offline (Antrean Lokal Aktif)'
                : !cloudSyncState.firebaseAuthenticated
                ? 'Menunggu Hubungan Google Cloud Pengawas'
                : !cloudSyncState.staffAuthorized
                ? 'Email Google Belum Terdaftar sebagai Pengawas/Admin'
                : cloudSyncState.state === 'syncing'
                ? 'Menyinkronkan ke Firestore...'
                : 'Terhubung Real-Time ke Cloud Firestore'}
            </span>
            <span className="block text-[11px] text-slate-500">
              {cloudSyncState.firebaseEmail
                ? `Akun Cloud: ${cloudSyncState.firebaseEmail}`
                : proctor.email
                ? `Email terdaftar: ${proctor.email}`
                : 'Hubungkan akun Google agar pembukaan kunci sesi & broadcast tersinkron 2-arah ke Firestore.'}
              {cloudSyncState.pendingCount > 0 && ` • ${cloudSyncState.pendingCount} antrean`}
            </span>
          </div>
        </div>

        <div className="flex items-center space-x-2 shrink-0">
          {(!cloudSyncState.firebaseAuthenticated || !cloudSyncState.staffAuthorized) && (
            <button
              type="button"
              disabled={cloudConnecting}
              onClick={handleConnectGoogleCloud}
              className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center space-x-1.5 transition cursor-pointer disabled:opacity-60"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{cloudConnecting ? 'Menghubungkan...' : 'Hubungkan Google Cloud'}</span>
            </button>
          )}
          {cloudSyncState.pendingCount > 0 && cloudSyncState.online && cloudSyncState.staffAuthorized && (
            <button
              type="button"
              onClick={() => void forceFlushCloudSync()}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center space-x-1.5 transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Sinkron ({cloudSyncState.pendingCount})</span>
            </button>
          )}
        </div>
      </div>

      {(cloudConnectError || cloudSyncState.lastError) && (
        <div className="p-3 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 font-semibold flex items-center space-x-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{cloudConnectError || cloudSyncState.lastError}</span>
        </div>
      )}

      {/* Token Ujian Ruangan Card (Hanya Rilis Saat Jadwal Aktif) */}
      {selectedSchedule && (
        selectedSchedule.status === 'active' ? (
          <div className="bg-gradient-to-r from-indigo-700 via-blue-700 to-indigo-800 rounded-2xl p-5 text-white shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-indigo-500">
            <div className="flex items-start space-x-3.5">
              <div className="w-11 h-11 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                <KeyRound className="w-6 h-6 text-amber-300" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-200">
                    Token Rilis Ujian Aktif
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-[10px] font-bold">
                    ● JADWAL AKTIF
                  </span>
                </div>
                <div className="text-sm font-bold text-white mt-0.5">
                  {selectedSchedule.subjectName} — {selectedSchedule.title}
                </div>
                <p className="text-[11px] text-blue-100 mt-0.5">
                  Sampaikan token ini kepada peserta ruang ujian untuk diinput ulang saat hendak mengerjakan soal.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-between md:justify-end">
              {countdownText !== null ? (
                <div className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/20 text-left">
                  <div className="text-[10px] text-blue-200 font-semibold">
                    Berubah otomatis ({sysConfig?.tokenRefreshIntervalMinutes || 15} mnt):
                  </div>
                  <div className="text-sm font-mono font-black text-amber-300">
                    ⏳ {countdownText}
                  </div>
                </div>
              ) : (
                <div className="px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-[11px] font-bold text-blue-100">
                  Mode Token Manual
                </div>
              )}

              <div className="flex items-center space-x-2 bg-white text-slate-900 px-4 py-2 rounded-xl shadow-sm">
                <span className="text-2xl font-mono font-black tracking-widest text-indigo-700 select-all">
                  {selectedSchedule.token}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyToken(selectedSchedule.token)}
                  className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 transition cursor-pointer"
                  title="Salin Token Ujian"
                >
                  {copiedToken ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-slate-100 rounded-2xl p-4 border-2 border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-slate-700">
            <div className="flex items-center space-x-2.5">
              <Lock className="w-5 h-5 text-slate-500 shrink-0" />
              <div className="text-xs">
                <b className="text-slate-900">
                  {selectedSchedule.status === 'finished'
                    ? 'Jadwal Ujian Selesai — Token Dinonaktifkan'
                    : 'Token Belum Rilis — Menunggu Jadwal Aktif'}
                </b>
                <span className="block sm:inline sm:ml-2 text-slate-600">
                  ({selectedSchedule.subjectName}: {selectedSchedule.startTime} - {selectedSchedule.endTime} WIB)
                </span>
              </div>
            </div>
            <span className="text-[11px] font-bold px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-600">
              {selectedSchedule.status === 'finished' ? 'STATUS: SELESAI' : 'STATUS: DRAFT / MENUNGGU'}
            </span>
          </div>
        )
      )}

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-sm">
          <div className="text-xs text-slate-700 font-bold flex items-center space-x-1.5">
            <Users className="w-4 h-4 text-blue-600" />
            <span>Total Siswa</span>
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1 font-mono">
            {totalStudents}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-sm">
          <div className="text-xs text-slate-700 font-bold flex items-center space-x-1.5">
            <Clock className="w-4 h-4 text-amber-600" />
            <span>Sedang Ujian</span>
          </div>
          <div className="text-2xl font-black text-amber-700 mt-1 font-mono">
            {inProgressCount}
          </div>
        </div>

        {/* LOCKED STUDENTS - CRITICAL ALERT */}
        <div
          onClick={() => setStatusFilter('LOCKED')}
          className={`p-4 rounded-2xl border-2 shadow-sm cursor-pointer transition ${
            lockedCount > 0
              ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-400 ring-offset-2 animate-pulse'
              : 'bg-white border-slate-300 hover:border-slate-400'
          }`}
        >
          <div className="text-xs font-black text-rose-700 flex items-center space-x-1.5">
            <Lock className="w-4 h-4 text-rose-600" />
            <span>TERKUNCI (Reset)</span>
          </div>
          <div className="text-2xl font-black text-rose-700 mt-1 font-mono">
            {lockedCount}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-sm">
          <div className="text-xs text-slate-700 font-bold flex items-center space-x-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Selesai Ujian</span>
          </div>
          <div className="text-2xl font-black text-emerald-700 mt-1 font-mono">
            {submittedCount}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-sm">
          <div className="text-xs text-slate-700 font-bold flex items-center space-x-1.5">
            <ShieldAlert className="w-4 h-4 text-purple-600" />
            <span>Pelanggaran</span>
          </div>
          <div className="text-2xl font-black text-purple-700 mt-1 font-mono">
            {totalViolations}
          </div>
        </div>
      </div>

      {/* Exam Progress Visualization (Recharts) */}
      <ProctorProgressChart
        sessions={sessions}
        roomFilter={roomFilter}
        activeStatusFilter={statusFilter}
        onSelectStatusFilter={setStatusFilter}
      />

      {/* Broadcast Box to Room Students */}
      <div className="bg-white rounded-2xl p-5 border-2 border-slate-300 shadow-sm">
        <form onSubmit={handleSendBroadcast} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="flex items-center space-x-2 text-xs font-bold text-slate-900 shrink-0">
            <Radio className="w-4 h-4 text-emerald-600" />
            <span>Broadcast Ruangan ({roomFilter}):</span>
          </div>
          <input
            type="text"
            value={broadcastText}
            onChange={e => setBroadcastText(e.target.value)}
            placeholder="Ketik instruksi atau pengumuman darurat untuk siswa di ruangan ini..."
            className="flex-1 px-4 py-2.5 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 font-medium focus:outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100"
          />
          <button
            type="submit"
            disabled={broadcastSending || !broadcastText.trim()}
            className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs rounded-xl flex items-center justify-center space-x-1.5 transition shadow-sm cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Kirim Pesan</span>
          </button>
        </form>
        {broadcastNotice && (
          <div className="mt-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-300 px-3 py-1.5 rounded-lg font-bold flex items-center space-x-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{broadcastNotice}</span>
          </div>
        )}
        {broadcastError && (
          <div className="mt-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-300 px-3 py-1.5 rounded-lg font-bold flex items-center space-x-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
            <span>{broadcastError}</span>
          </div>
        )}
        {broadcastHistory.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-200 space-y-1.5">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Riwayat Broadcast Terkini ({broadcastHistory.slice(0, 3).length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {broadcastHistory.slice(0, 3).map(msg => (
                <div
                  key={msg.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 font-semibold">
                    <span className="truncate">{msg.senderName || msg.sender || 'Pengawas'} • {msg.roomName}</span>
                    <span className="font-mono shrink-0">
                      {new Date(msg.timestamp || msg.sentAt || Date.now()).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-slate-800 font-medium mt-0.5 line-clamp-2">{msg.message}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center space-x-2 text-xs overflow-x-auto w-full sm:w-auto">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3.5 py-2 rounded-xl font-bold transition cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-white text-slate-800 border-2 border-slate-300 hover:bg-slate-100'
            }`}
          >
            Semua ({totalStudents})
          </button>
          <button
            onClick={() => setStatusFilter('LOCKED')}
            className={`px-3.5 py-2 rounded-xl font-bold transition flex items-center space-x-1.5 cursor-pointer ${
              statusFilter === 'LOCKED'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-white text-rose-700 border-2 border-rose-300 hover:bg-rose-50'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Terkunci ({lockedCount})</span>
          </button>
          <button
            onClick={() => setStatusFilter('IN_PROGRESS')}
            className={`px-3.5 py-2 rounded-xl font-bold transition cursor-pointer ${
              statusFilter === 'IN_PROGRESS'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-white text-amber-800 border-2 border-amber-300 hover:bg-amber-50'
            }`}
          >
            Sedang Mengerjakan ({inProgressCount})
          </button>
          <button
            onClick={() => setStatusFilter('SUBMITTED')}
            className={`px-3.5 py-2 rounded-xl font-bold transition cursor-pointer ${
              statusFilter === 'SUBMITTED'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white text-emerald-800 border-2 border-emerald-300 hover:bg-emerald-50'
            }`}
          >
            Selesai ({submittedCount})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-500" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Cari nama siswa / NISN..."
            className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 placeholder:text-slate-500 font-semibold focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 shadow-2xs"
          />
        </div>
      </div>

      {/* Student Sessions Cards Grid (Compact 4-5 Columns) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
        {filteredSessions.map(sess => {
          const isStudentLocked = sess.status === 'LOCKED';
          const answeredCount = Object.keys(sess.answers || {}).length;
          const violationCount = sess.violations.length;

          return (
            <div
              key={sess.id}
              className={`rounded-xl p-3 transition-all flex flex-col justify-between ${
                isStudentLocked
                  ? 'bg-rose-50/90 border-2 border-rose-500 shadow-sm ring-1 ring-rose-400/50'
                  : sess.status === 'SUBMITTED'
                  ? 'bg-emerald-50/40 border border-emerald-300 shadow-2xs'
                  : 'bg-white border border-slate-300 hover:border-slate-400 shadow-2xs'
              }`}
            >
              <div>
                {/* Status badge & Room/Class */}
                <div className="flex items-center justify-between gap-1.5 mb-1.5">
                  <span
                    className="text-[10px] font-mono font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 truncate"
                    title={`${sess.roomName} • ${sess.studentClass}`}
                  >
                    {sess.studentClass} • {sess.roomName}
                  </span>

                  <span
                    className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-md flex items-center space-x-1 shrink-0 ${
                      isStudentLocked
                        ? 'bg-rose-600 text-white animate-pulse'
                        : sess.status === 'SUBMITTED'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-amber-500 text-white'
                    }`}
                  >
                    {isStudentLocked && <Lock className="w-2.5 h-2.5" />}
                    <span>
                      {sess.status === 'LOCKED'
                        ? 'TERKUNCI'
                        : sess.status === 'SUBMITTED'
                        ? 'SELESAI'
                        : 'AKTIF'}
                    </span>
                  </span>
                </div>

                {/* Student Name & NISN */}
                <h3
                  className="font-bold text-slate-900 text-xs leading-tight truncate"
                  title={sess.studentName}
                >
                  {sess.studentName}
                </h3>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5 truncate">
                  NISN: <span className="text-slate-700 font-semibold">{sess.studentNisn}</span>
                </div>

                {/* Compact Metrics */}
                <div className="mt-2 space-y-1 text-[11px] bg-slate-50/90 px-2.5 py-1.5 rounded-lg border border-slate-200/80">
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Dijawab</span>
                    <span className="font-bold text-slate-900 font-mono">{answeredCount} soal</span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Pelanggaran</span>
                    <span
                      className={`font-bold font-mono ${
                        violationCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {violationCount}x
                    </span>
                  </div>

                  {sess.score !== undefined && (
                    <div className="flex items-center justify-between pt-1 border-t border-slate-200">
                      <span className="text-slate-600">Nilai</span>
                      <span className="font-black text-blue-700 font-mono text-xs">
                        {sess.gradePercentage}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact Action button */}
              <div className="mt-2.5 pt-2 border-t border-slate-200">
                {isStudentLocked ? (
                  <button
                    type="button"
                    onClick={() => {
                      setResetModalSession(sess);
                      setResetReason('Siswa telah diverifikasi & diberi peringatan oleh pengawas ruangan');
                    }}
                    className="w-full py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] rounded-lg flex items-center justify-center space-x-1 transition shadow-2xs cursor-pointer"
                  >
                    <Unlock className="w-3 h-3" />
                    <span>Reset & Buka Kunci</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setResetModalSession(sess)}
                    className="w-full py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 font-semibold text-[11px] rounded-lg flex items-center justify-center space-x-1 transition cursor-pointer"
                  >
                    <Eye className="w-3 h-3 text-slate-600" />
                    <span>Detail & Log</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {filteredSessions.length === 0 && (
        <div className="text-center py-12 bg-white rounded-2xl border-2 border-slate-300 text-slate-700 text-xs font-semibold">
          Tidak ada data peserta ujian yang sesuai filter.
        </div>
      )}

      {/* RESET & VIOLATION DETAILS MODAL */}
      {resetModalSession && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white rounded-3xl p-6 border-2 border-slate-300 shadow-2xl space-y-5">
            <div className="flex items-start justify-between pb-3 border-b-2 border-slate-200">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center space-x-2">
                  <span>Log Pelanggaran & Reset Siswa</span>
                </h3>
                <p className="text-xs text-slate-700 font-medium mt-0.5">
                  {resetModalSession.studentName} ({resetModalSession.studentClass}) • NISN: <b>{resetModalSession.studentNisn}</b>
                </p>
              </div>
              <button
                onClick={() => setResetModalSession(null)}
                className="text-slate-500 hover:text-slate-800 text-base font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Violation logs table */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-900">
                Riwayat Pelanggaran Terdeteksi:
              </span>
              <div className="bg-slate-50 p-3 rounded-xl border-2 border-slate-200 max-h-48 overflow-y-auto space-y-2 font-mono text-xs">
                {resetModalSession.violations.length === 0 ? (
                  <div className="text-emerald-700 text-xs py-2 text-center font-bold">
                    ✓ Tidak ada pelanggaran yang tercatat untuk siswa ini.
                  </div>
                ) : (
                  resetModalSession.violations.map((v, i) => (
                    <div key={v.id || i} className="text-slate-800 border-b border-slate-200 last:border-0 pb-1.5">
                      <div className="flex items-center space-x-2 text-[11px] text-rose-700 font-bold">
                        <span>● {v.type}</span>
                        <span className="text-slate-600 font-semibold">({new Date(v.timestamp).toLocaleTimeString('id-ID')} WIB)</span>
                      </div>
                      <div className="text-xs text-slate-800 font-medium mt-0.5">
                        {v.message}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Previous Unlocks */}
            {resetModalSession.unlockLog.length > 0 && (
              <div className="text-xs text-slate-700 font-medium bg-amber-50 border border-amber-200 p-2 rounded-lg">
                Pernah di-reset sebelumnya: <b>{resetModalSession.unlockLog.length} kali</b> oleh pengawas.
              </div>
            )}

            {/* Reset Form */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-900">
                Catatan Pengawas / Alasan Buka Kunci:
              </label>
              <input
                type="text"
                value={resetReason}
                onChange={e => setResetReason(e.target.value)}
                placeholder="Contoh: Siswa telah diverifikasi / insiden tidak sengaja"
                className="w-full px-3.5 py-2.5 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
            </div>

            {/* Reset Error */}
            {resetError && (
              <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}

            {/* Actions */}
            <div className="flex space-x-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setResetError(null);
                  setResetModalSession(null);
                }}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 text-slate-800 font-bold text-xs hover:bg-slate-100 transition cursor-pointer"
              >
                Tutup
              </button>

              <button
                type="button"
                disabled={resetting}
                onClick={handleResetStudent}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center space-x-1.5 transition shadow-sm disabled:opacity-50 cursor-pointer"
              >
                <Unlock className="w-4 h-4" />
                <span>{resetting ? 'Membuka...' : 'Buka Kunci Sesi Siswa'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
