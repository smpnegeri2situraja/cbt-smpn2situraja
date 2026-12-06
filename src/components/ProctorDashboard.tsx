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
  subscribeRealtimeStream,
  activateScheduleByProctor,
} from '../utils/api.ts';
import { formatSupabaseAuthError, signInWithSupabaseGoogle } from '../supabase.ts';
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
  Wifi,
  WifiOff,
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
  const safeSessions = Array.isArray(sessions) ? sessions : [];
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
  const [activatingSchedule, setActivatingSchedule] = useState(false);
  const [scheduleActionError, setScheduleActionError] = useState<string | null>(null);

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
      await signInWithSupabaseGoogle('pengawas');
      await refreshCloudConnectionAndListeners();
      if (cloudSyncState.pendingCount > 0) {
        await forceFlushCloudSync();
      }
    } catch (err: any) {
      setCloudConnectError(formatSupabaseAuthError(err, 'Gagal menghubungkan akun Google Supabase.'));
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
      if (Array.isArray(data)) {
        setSessions(data);
      }
    } catch (e) {
      console.warn('Failed to fetch proctor sessions:', e);
    }
  };

  useEffect(() => {
    loadSessions();
    loadBroadcasts();
    const unsubStream = subscribeRealtimeStream(
      {
        scheduleId: selectedScheduleId || undefined,
        roomName: roomFilter,
      },
      ev => {
        if (
          ev.type === 'session_update' ||
          ev.type === 'session_unlocked' ||
          ev.type === 'db_update'
        ) {
          loadSessions();
        }
        if (ev.type === 'broadcast_new') {
          loadBroadcasts();
        }
        if (ev.type === 'schedule_update' || ev.type === 'config_update') {
          loadSchedulesAndConfig();
        }
      }
    );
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
      unsubStream();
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

  const handleActivateScheduleByProctor = async (refreshToken = false) => {
    if (!selectedScheduleId) return;
    setActivatingSchedule(true);
    setScheduleActionError(null);
    try {
      await activateScheduleByProctor(selectedScheduleId, refreshToken);
      await loadSchedulesAndConfig();
    } catch (err: any) {
      setScheduleActionError(err?.message || 'Gagal mengaktifkan jadwal atau merilis token.');
    } finally {
      setActivatingSchedule(false);
    }
  };

  // Filter sessions
  const filteredSessions = safeSessions.filter(s => {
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
  const totalStudents = safeSessions.length;
  const inProgressCount = safeSessions.filter(s => s.status === 'IN_PROGRESS').length;
  const onlineLiveCount = safeSessions.filter(
    s =>
      s.status === 'IN_PROGRESS' &&
      s.connectionStatus !== 'OFFLINE' &&
      Boolean(s.lastSeenAt) &&
      nowTick - Number(s.lastSeenAt || 0) <= 45000
  ).length;
  const lockedCount = safeSessions.filter(s => s.status === 'LOCKED').length;
  const submittedCount = safeSessions.filter(s => s.status === 'SUBMITTED').length;
  const totalViolations = safeSessions.reduce((acc, s) => acc + (Array.isArray(s.violations) ? s.violations.length : 0), 0);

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
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5">
      {/* Header bar */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 text-slate-800 border border-slate-200 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <img
            src={schoolLogo || sysConfig?.schoolLogo || DEFAULT_SCHOOL_LOGO}
            alt="Logo Sekolah"
            className="w-11 h-11 rounded-xl object-contain bg-white border border-slate-200 p-1 shrink-0"
          />
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Pusat Pengawasan Ruangan
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 font-medium">
              Pengawas: <strong className="text-slate-900">{proctor.name}</strong> · Kode Ruang:{' '}
              <strong className="text-slate-900 font-mono">{activeRoomMeta?.code || proctor.code || 'ALL'}</strong> · Lokasi:{' '}
              <strong className="text-slate-900">
                {roomFilter === 'Semua Ruangan' ? proctor.roomName : roomFilter}
              </strong>
            </p>
          </div>
        </div>

        {/* Filter Selection Controls */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {/* Schedule Select */}
          <select
            value={selectedScheduleId}
            onChange={e => setSelectedScheduleId(e.target.value)}
            className="flex-1 md:flex-initial min-h-[40px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-blue-600 font-semibold cursor-pointer"
          >
            {schedules.map(sch => (
              <option key={sch.id} value={sch.id}>
                {sch.subjectName} ({sch.title})
              </option>
            ))}
          </select>

          {/* Room Filter */}
          <select
            value={roomFilter}
            onChange={e => setRoomFilter(e.target.value)}
            className="flex-1 md:flex-initial min-h-[40px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-blue-600 font-semibold cursor-pointer"
          >
            {roomOptions.map(r => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              loadRooms();
              loadSchedulesAndConfig();
              loadSessions();
              loadBroadcasts();
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-slate-700 transition-colors cursor-pointer"
            title="Refresh Data Ruangan, Token & Sesi"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Full Online Supabase Cloud Status Strip */}
      <div className="bg-white rounded-2xl px-4 py-3 border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-2.5">
          {cloudSyncState.online && cloudSyncState.staffAuthorized && cloudSyncState.realtimeListenerActive ? (
            <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <CloudOff className="w-4 h-4 text-amber-600 shrink-0" />
          )}
          <div>
            <span className="font-semibold text-slate-900">
              {!cloudSyncState.online
                ? 'Offline (Antrean Lokal Aktif)'
                : !cloudSyncState.supabaseAuthenticated
                ? 'Server Real-Time Aktif (Tanpa Admin)'
                : !cloudSyncState.staffAuthorized
                ? 'Email Akun Belum Terdaftar sebagai Pengawas/Admin'
                : cloudSyncState.state === 'syncing'
                ? 'Menyinkronkan ke Supabase...'
                : 'Terhubung Real-Time ke Supabase PostgreSQL'}
            </span>
            <span className="block text-[11px] text-slate-500">
              {cloudSyncState.supabaseEmail
                ? `Akun Cloud: ${cloudSyncState.supabaseEmail}`
                : proctor.email
                ? `Email terdaftar: ${proctor.email} · Opsional hubungkan Google untuk sinkronisasi Supabase.`
                : 'Pemantauan ruang, token, & buka kunci langsung aktif via server tanpa menunggu Admin.'}
              {cloudSyncState.pendingCount > 0 && ` · ${cloudSyncState.pendingCount} antrean`}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(!cloudSyncState.supabaseAuthenticated || !cloudSyncState.staffAuthorized) && (
            <button
              type="button"
              disabled={cloudConnecting}
              onClick={handleConnectGoogleCloud}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{cloudConnecting ? 'Menghubungkan...' : 'Hubungkan Supabase'}</span>
            </button>
          )}
          {cloudSyncState.pendingCount > 0 && cloudSyncState.online && cloudSyncState.staffAuthorized && (
            <button
              type="button"
              onClick={() => void forceFlushCloudSync()}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Sinkron ({cloudSyncState.pendingCount})</span>
            </button>
          )}
        </div>
      </div>

      {(cloudConnectError || cloudSyncState.lastError) && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{cloudConnectError || cloudSyncState.lastError}</span>
        </div>
      )}

      {/* Token Ujian Ruangan Card (Hanya Rilis Saat Jadwal Aktif) */}
      {selectedSchedule && (
        selectedSchedule.status === 'active' ? (
          <div className="bg-white rounded-2xl p-5 border border-blue-200 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 text-blue-600 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold uppercase tracking-wider text-blue-700">
                    Token Rilis Ujian Aktif
                  </span>
                  <span className="text-slate-300">·</span>
                  <span className="text-emerald-700 font-semibold">
                    Jadwal Aktif
                  </span>
                </div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">
                  {selectedSchedule.subjectName} — {selectedSchedule.title}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Sampaikan token ini kepada peserta ruang ujian untuk diinput saat hendak memulai pengerjaan.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-between md:justify-end">
              {countdownText !== null ? (
                <div className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-left">
                  <div className="text-[10px] text-slate-500 font-medium">
                    Ganti otomatis ({sysConfig?.tokenRefreshIntervalMinutes || 15} mnt)
                  </div>
                  <div className="text-sm font-mono font-bold tabular-nums text-blue-700">
                    {countdownText}
                  </div>
                </div>
              ) : (
                <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-600">
                  Mode Token Manual
                </div>
              )}

              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 text-slate-900 px-3.5 py-2 rounded-xl">
                <span className="text-2xl font-mono font-bold tracking-widest text-blue-700 select-all tabular-nums">
                  {selectedSchedule.token}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyToken(selectedSchedule.token)}
                  className="p-2 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 text-blue-700 transition-colors cursor-pointer"
                  title="Salin Token Ujian"
                >
                  {copiedToken ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  disabled={activatingSchedule}
                  onClick={() => handleActivateScheduleByProctor(true)}
                  className="p-2 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                  title="Rilis Token Baru"
                >
                  <RefreshCw className={`w-4 h-4 ${activatingSchedule ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-2xl p-4 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-slate-700">
            <div className="flex items-center gap-2.5">
              <Lock className="w-5 h-5 text-slate-400 shrink-0" />
              <div className="text-xs">
                <strong className="text-slate-900">
                  {selectedSchedule.status === 'finished'
                    ? 'Jadwal Ujian Selesai — Token Dinonaktifkan'
                    : selectedSchedule.autoScheduleMode !== false
                    ? 'Token Belum Rilis — Aktif Otomatis Saat Jadwal Mulai'
                    : 'Token Belum Rilis — Mode Manual Menunggu Aktivasi'}
                </strong>
                <span className="block sm:inline sm:ml-2 text-slate-500">
                  ({selectedSchedule.subjectName}: {selectedSchedule.date} {selectedSchedule.startTime} – {selectedSchedule.endTime} WIB)
                </span>
                {scheduleActionError && (
                  <span className="block text-rose-700 font-semibold mt-1">{scheduleActionError}</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {selectedSchedule.status === 'draft' && (
                <button
                  type="button"
                  disabled={activatingSchedule}
                  onClick={() => handleActivateScheduleByProctor(false)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  {activatingSchedule ? 'Mengaktifkan...' : 'Aktifkan & Rilis Token'}
                </button>
              )}
              <span className="text-xs font-semibold text-slate-500 px-2">
                {selectedSchedule.status === 'finished' ? 'Selesai' : 'Menunggu'}
              </span>
            </div>
          </div>
        )
      )}

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <Users className="w-4 h-4 text-blue-600" />
            <span>Total Siswa</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {totalStudents}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-amber-600" />
            <span>Sedang Ujian</span>
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-amber-700 font-mono tabular-nums">
              {inProgressCount}
            </span>
            <span className="text-[11px] font-semibold text-emerald-700 font-mono tabular-nums">
              ({onlineLiveCount} Online)
            </span>
          </div>
        </div>

        {/* LOCKED STUDENTS - CRITICAL ALERT */}
        <div
          onClick={() => setStatusFilter('LOCKED')}
          className={`p-4 rounded-2xl shadow-xs cursor-pointer transition-colors ${
            lockedCount > 0
              ? 'bg-rose-50 border border-rose-300 ring-1 ring-rose-300'
              : 'bg-white border border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="text-xs font-semibold text-rose-700 flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-rose-600" />
            <span>Terkunci</span>
          </div>
          <div className="text-2xl font-bold text-rose-700 mt-1 font-mono tabular-nums">
            {lockedCount}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Selesai</span>
          </div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 font-mono tabular-nums">
            {submittedCount}
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-500 font-medium flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-slate-500" />
            <span>Pelanggaran</span>
          </div>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {totalViolations}
          </div>
        </div>
      </div>

      {/* Exam Progress Visualization */}
      <ProctorProgressChart
        sessions={safeSessions}
        roomFilter={roomFilter}
        activeStatusFilter={statusFilter}
        onSelectStatusFilter={setStatusFilter}
      />

      {/* Broadcast Box to Room Students */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-xs">
        <form onSubmit={handleSendBroadcast} className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 shrink-0">
            <Radio className="w-4 h-4 text-emerald-600" />
            <span>Broadcast ({roomFilter}):</span>
          </div>
          <input
            type="text"
            value={broadcastText}
            onChange={e => setBroadcastText(e.target.value)}
            placeholder="Ketik instruksi atau pengumuman untuk siswa di ruangan ini..."
            className="flex-1 min-h-[40px] px-3.5 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 font-medium focus:outline-none focus:border-blue-600"
          />
          <button
            type="submit"
            disabled={broadcastSending || !broadcastText.trim()}
            className="min-h-[40px] px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Kirim Pesan</span>
          </button>
        </form>
        {broadcastNotice && (
          <div className="mt-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl font-medium flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            <span>{broadcastNotice}</span>
          </div>
        )}
        {broadcastError && (
          <div className="mt-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl font-medium flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
            <span>{broadcastError}</span>
          </div>
        )}
        {broadcastHistory.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Riwayat Broadcast Terkini ({broadcastHistory.slice(0, 3).length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {broadcastHistory.slice(0, 3).map(msg => (
                <div
                  key={msg.id}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 font-medium">
                    <span className="truncate">{msg.senderName || msg.sender || 'Pengawas'} · {msg.roomName}</span>
                    <span className="font-mono shrink-0 tabular-nums">
                      {new Date(msg.timestamp || msg.sentAt || Date.now()).toLocaleTimeString('id-ID', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-slate-700 font-medium mt-0.5 line-clamp-2">{msg.message}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-xs overflow-x-auto pb-1 sm:pb-0">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-blue-600 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            Semua ({totalStudents})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('LOCKED')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              statusFilter === 'LOCKED'
                ? 'bg-rose-600 text-white'
                : 'bg-white text-rose-700 border border-rose-200 hover:bg-rose-50'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Terkunci ({lockedCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('IN_PROGRESS')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              statusFilter === 'IN_PROGRESS'
                ? 'bg-amber-600 text-white'
                : 'bg-white text-amber-800 border border-amber-200 hover:bg-amber-50'
            }`}
          >
            Mengerjakan ({inProgressCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('SUBMITTED')}
            className={`min-h-[38px] px-3.5 py-2 rounded-xl font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              statusFilter === 'SUBMITTED'
                ? 'bg-emerald-600 text-white'
                : 'bg-white text-emerald-800 border border-emerald-200 hover:bg-emerald-50'
            }`}
          >
            Selesai ({submittedCount})
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Cari nama siswa / NISN..."
            className="w-full min-h-[40px] pl-10 pr-4 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 font-medium focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {/* Student Sessions Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-3">
        {filteredSessions.map(sess => {
          const isStudentLocked = sess.status === 'LOCKED';
          const answeredCount = Object.keys(sess.answers || {}).length;
          const violationCount = sess.violations.length;

          return (
            <div
              key={sess.id}
              className={`rounded-2xl p-3.5 transition-colors flex flex-col justify-between ${
                isStudentLocked
                  ? 'bg-rose-50/80 border border-rose-300 ring-1 ring-rose-300'
                  : sess.status === 'SUBMITTED'
                  ? 'bg-emerald-50/30 border border-emerald-200'
                  : 'bg-white border border-slate-200 hover:border-slate-300'
              }`}
            >
              <div>
                {/* Status & Room/Class */}
                <div className="flex items-center justify-between gap-1.5 mb-2 text-[11px]">
                  <span
                    className="font-mono font-medium text-slate-500 truncate"
                    title={`${sess.roomName} · ${sess.studentClass}`}
                  >
                    {sess.studentClass} · {sess.roomName}
                  </span>

                  <div className="flex items-center gap-1 shrink-0">
                    {sess.status === 'IN_PROGRESS' && (() => {
                      const isLiveOnline =
                        sess.connectionStatus !== 'OFFLINE' &&
                        Boolean(sess.lastSeenAt) &&
                        nowTick - Number(sess.lastSeenAt || 0) <= 45000;
                      return (
                        <span
                          title={
                            isLiveOnline
                              ? 'Koneksi siswa aktif (real-time)'
                              : 'Siswa sedang offline — pengerjaan lokal tetap berjalan'
                          }
                          className={`text-[10px] font-semibold flex items-center gap-0.5 ${
                            isLiveOnline ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {isLiveOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                        </span>
                      );
                    })()}
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-lg flex items-center gap-1 ${
                        isStudentLocked
                          ? 'bg-rose-600 text-white'
                          : sess.status === 'SUBMITTED'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {isStudentLocked && <Lock className="w-2.5 h-2.5" />}
                      <span>
                        {sess.status === 'LOCKED'
                          ? 'TERKUNCI'
                          : sess.status === 'SUBMITTED'
                          ? 'Selesai'
                          : 'Aktif'}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Student Name & NISN */}
                <h3
                  className="font-bold text-slate-900 text-xs leading-snug truncate"
                  title={sess.studentName}
                >
                  {sess.studentName}
                </h3>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                  NISN {sess.studentNisn}
                </div>

                {/* Compact Metrics */}
                <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1 text-[11px] tabular-nums">
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Dijawab</span>
                    <span className="font-semibold text-slate-900 font-mono">{answeredCount} soal</span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-600">Pelanggaran</span>
                    <span
                      className={`font-semibold font-mono ${
                        violationCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {violationCount}x
                    </span>
                  </div>

                  {sess.score !== undefined && (
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                      <span className="text-slate-600">Nilai</span>
                      <span className="font-bold text-blue-700 font-mono text-xs">
                        {sess.gradePercentage}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Action button */}
              <div className="mt-3 pt-2 border-t border-slate-100">
                {isStudentLocked ? (
                  <button
                    type="button"
                    onClick={() => {
                      setResetModalSession(sess);
                      setResetReason('Siswa telah diverifikasi & diberi peringatan oleh pengawas ruangan');
                    }}
                    className="w-full min-h-[36px] py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Buka Kunci</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setResetModalSession(sess)}
                    className="w-full min-h-[36px] py-1.5 bg-slate-100 hover:bg-slate-200/70 text-slate-700 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                    <span>Detail &amp; Log</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {filteredSessions.length === 0 && (
        <div className="text-center py-12 bg-white rounded-2xl border border-slate-200 text-slate-500 text-xs font-medium">
          Tidak ada data peserta ujian yang sesuai filter.
        </div>
      )}

      {/* RESET & VIOLATION DETAILS MODAL */}
      {resetModalSession && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white rounded-2xl p-6 border border-slate-200 shadow-xl space-y-5">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Log Pelanggaran &amp; Buka Kunci Siswa
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {resetModalSession.studentName} ({resetModalSession.studentClass}) · NISN:{' '}
                  <strong className="font-mono text-slate-700">{resetModalSession.studentNisn}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetModalSession(null)}
                className="text-slate-400 hover:text-slate-700 text-base p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Violation logs table */}
            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-800">
                Riwayat Pelanggaran Terdeteksi
              </span>
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 max-h-48 overflow-y-auto space-y-2 font-mono text-xs cbt-scroll">
                {resetModalSession.violations.length === 0 ? (
                  <div className="text-emerald-700 text-xs py-2 text-center font-medium">
                    ✓ Tidak ada pelanggaran yang tercatat untuk siswa ini.
                  </div>
                ) : (
                  resetModalSession.violations.map((v, i) => (
                    <div key={v.id || i} className="text-slate-800 border-b border-slate-200 last:border-0 pb-1.5">
                      <div className="flex items-center gap-2 text-[11px] text-rose-700 font-semibold">
                        <span>• {v.type}</span>
                        <span className="text-slate-500 font-normal">({new Date(v.timestamp).toLocaleTimeString('id-ID')} WIB)</span>
                      </div>
                      <div className="text-xs text-slate-700 mt-0.5">
                        {v.message}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Previous Unlocks */}
            {resetModalSession.unlockLog.length > 0 && (
              <div className="text-xs text-slate-700 bg-amber-50 border border-amber-200 p-2.5 rounded-xl">
                Pernah di-reset sebelumnya: <strong>{resetModalSession.unlockLog.length} kali</strong> oleh pengawas.
              </div>
            )}

            {/* Reset Form */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-800">
                Catatan Pengawas / Alasan Buka Kunci
              </label>
              <input
                type="text"
                value={resetReason}
                onChange={e => setResetReason(e.target.value)}
                placeholder="Contoh: Siswa telah diverifikasi / insiden tidak sengaja"
                className="w-full min-h-[42px] px-3.5 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 font-medium focus:outline-none focus:border-blue-600"
              />
            </div>

            {/* Reset Error */}
            {resetError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}

            {/* Actions */}
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setResetError(null);
                  setResetModalSession(null);
                }}
                className="flex-1 min-h-[42px] py-2 rounded-xl border border-slate-300 text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Tutup
              </button>

              <button
                type="button"
                disabled={resetting}
                onClick={handleResetStudent}
                className="flex-1 min-h-[42px] py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Unlock className="w-4 h-4" />
                <span>{resetting ? 'Membuka...' : 'Buka Kunci Sesi'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
