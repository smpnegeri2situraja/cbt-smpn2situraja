import React, { useState, useMemo, useEffect } from 'react';
import { StudentExamSession, ExamSchedule, ExamRoom } from '../types/cbt.ts';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  ShieldAlert,
  AlertTriangle,
  Lock,
  Clock,
  TrendingUp,
  Activity,
  Layers,
  Building,
  Users,
  Filter,
  CheckCircle2,
} from 'lucide-react';

interface ViolationAnalyticsChartProps {
  sessions: StudentExamSession[];
  schedules: ExamSchedule[];
  rooms?: ExamRoom[];
}

export const ViolationAnalyticsChart: React.FC<ViolationAnalyticsChartProps> = ({
  sessions,
  schedules,
  rooms = [],
}) => {
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('ALL');
  const [selectedRoom, setSelectedRoom] = useState<string>('ALL');
  const [activeChartTab, setActiveChartTab] = useState<'timeline' | 'room' | 'types' | 'classes'>('timeline');

  // Extract rooms for dropdown directly from master Data Ruang (fallback to sessions only if rooms is empty)
  const roomOptions = useMemo(() => {
    const byName = new Map<string, { name: string; code?: string }>();
    rooms.forEach(r => {
      const name = String(r?.name || '').trim();
      if (name && !byName.has(name.toLowerCase())) {
        byName.set(name.toLowerCase(), { name, code: r.code });
      }
    });

    if (byName.size === 0) {
      sessions.forEach(s => {
        const name = String(s?.roomName || '').trim();
        if (name && !byName.has(name.toLowerCase())) {
          byName.set(name.toLowerCase(), { name });
        }
      });
    }

    return Array.from(byName.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'id', { numeric: true })
    );
  }, [rooms, sessions]);

  useEffect(() => {
    if (
      selectedRoom !== 'ALL' &&
      roomOptions.length > 0 &&
      !roomOptions.some(r => r.name.toLowerCase() === selectedRoom.trim().toLowerCase())
    ) {
      setSelectedRoom('ALL');
    }
  }, [selectedRoom, roomOptions]);

  // Filter sessions based on user selection
  const filteredSessions = useMemo(() => {
    const normalizedSelectedRoom = selectedRoom.trim().toLowerCase();
    return sessions.filter(s => {
      if (selectedScheduleId !== 'ALL' && s.scheduleId !== selectedScheduleId) return false;
      if (
        selectedRoom !== 'ALL' &&
        String(s.roomName || '').trim().toLowerCase() !== normalizedSelectedRoom
      ) {
        return false;
      }
      return true;
    });
  }, [sessions, selectedScheduleId, selectedRoom]);

  // Extract all violations from filtered sessions
  const allViolations = useMemo(() => {
    const list: {
      studentId: string;
      studentName: string;
      studentClass: string;
      roomName: string;
      type: string;
      timestamp: number;
      message: string;
    }[] = [];

    for (const sess of filteredSessions) {
      for (const v of sess.violations || []) {
        list.push({
          studentId: sess.studentId,
          studentName: sess.studentName,
          studentClass: sess.studentClass,
          roomName: sess.roomName,
          type: v.type,
          timestamp: v.timestamp,
          message: v.message,
        });
      }
    }
    return list;
  }, [filteredSessions]);

  // KPI Metrics Calculation
  const totalViolationsCount = allViolations.length;
  const tabSwitchCount = allViolations.filter(v => v.type === 'TAB_SWITCH').length;
  const tabSwitchPercentage = totalViolationsCount > 0 ? Math.round((tabSwitchCount / totalViolationsCount) * 100) : 0;
  const lockedStudentsCount = filteredSessions.filter(s => s.status === 'LOCKED').length;
  const studentsWithViolationsCount = filteredSessions.filter(s => (s.violations || []).length > 0).length;
  const integrityComplianceRate = filteredSessions.length > 0
    ? Math.round(((filteredSessions.length - studentsWithViolationsCount) / filteredSessions.length) * 100)
    : 100;

  // 1. TIMELINE DATA (Frekuensi Pelanggaran per Interval 10 Menit Sesi Ujian)
  const timelineData = useMemo(() => {
    // Interval 10-menitan dalam 60 menit ujian
    const intervals = [
      { key: '0-10', label: 'Menit 0-10', tabSwitch: 0, windowBlur: 0, fullscreenExit: 0, shortcut: 0, aiProctor: 0, total: 0 },
      { key: '11-20', label: 'Menit 11-20', tabSwitch: 0, windowBlur: 0, fullscreenExit: 0, shortcut: 0, aiProctor: 0, total: 0 },
      { key: '21-30', label: 'Menit 21-30', tabSwitch: 0, windowBlur: 0, fullscreenExit: 0, shortcut: 0, aiProctor: 0, total: 0 },
      { key: '31-40', label: 'Menit 31-40', tabSwitch: 0, windowBlur: 0, fullscreenExit: 0, shortcut: 0, aiProctor: 0, total: 0 },
      { key: '41-50', label: 'Menit 41-50', tabSwitch: 0, windowBlur: 0, fullscreenExit: 0, shortcut: 0, aiProctor: 0, total: 0 },
      { key: '51-60', label: 'Menit 51-60', tabSwitch: 0, windowBlur: 0, fullscreenExit: 0, shortcut: 0, aiProctor: 0, total: 0 },
    ];

    for (const sess of filteredSessions) {
      const start = sess.startedAt || (Date.now() - 1000 * 60 * 55);
      for (const v of sess.violations || []) {
        const elapsedMin = Math.max(0, Math.floor((v.timestamp - start) / (1000 * 60)));
        const idx = Math.min(5, Math.floor(elapsedMin / 10));
        const target = intervals[idx];
        if (target) {
          target.total++;
          if (v.type === 'TAB_SWITCH') target.tabSwitch++;
          else if (v.type === 'WINDOW_BLUR') target.windowBlur++;
          else if (v.type === 'FULLSCREEN_EXIT') target.fullscreenExit++;
          else if (v.type === 'SHORTCUT_BLOCKED') target.shortcut++;
          else if (v.type === 'AI_PROCTOR_SUSPICIOUS') target.aiProctor++;
        }
      }
    }

    return intervals;
  }, [filteredSessions]);

  // 2. DATA PER RUANGAN (Room Comparison aligned with Data Ruang)
  const roomData = useMemo(() => {
    const roomsMap: Record<string, { room: string; tabSwitch: number; otherViolations: number; lockedCount: number; total: number }> = {};

    const ensureRoomEntry = (roomName: string) => {
      const clean = roomName.trim();
      const key = clean.toLowerCase();
      if (!roomsMap[key]) {
        roomsMap[key] = { room: clean, tabSwitch: 0, otherViolations: 0, lockedCount: 0, total: 0 };
      }
      return roomsMap[key];
    };

    if (selectedRoom === 'ALL') {
      roomOptions.forEach(r => {
        ensureRoomEntry(r.name);
      });
    } else {
      ensureRoomEntry(selectedRoom);
    }

    for (const sess of filteredSessions) {
      const rawRoom = String(sess.roomName || '').trim() || roomOptions[0]?.name || 'Tanpa Ruang';
      const entry = ensureRoomEntry(rawRoom);
      if (sess.status === 'LOCKED') {
        entry.lockedCount++;
      }
      for (const v of sess.violations || []) {
        entry.total++;
        if (v.type === 'TAB_SWITCH') {
          entry.tabSwitch++;
        } else {
          entry.otherViolations++;
        }
      }
    }

    return Object.values(roomsMap).sort(
      (a, b) => b.total - a.total || a.room.localeCompare(b.room, 'id', { numeric: true })
    );
  }, [filteredSessions, roomOptions, selectedRoom]);

  // 3. DATA DISTRIBUSI KATEGORI PELANGGARAN (Pie / Donut)
  const typeData = useMemo(() => {
    const counts: Record<string, number> = {
      TAB_SWITCH: 0,
      WINDOW_BLUR: 0,
      FULLSCREEN_EXIT: 0,
      SHORTCUT_BLOCKED: 0,
      AI_PROCTOR_SUSPICIOUS: 0,
    };

    for (const v of allViolations) {
      if (counts[v.type] !== undefined) {
        counts[v.type]++;
      } else {
        counts.TAB_SWITCH++;
      }
    }

    return [
      { name: 'Beralih Tab (Tab-Switch)', count: counts.TAB_SWITCH, color: '#f43f5e' }, // Rose 500
      { name: 'Kehilangan Fokus (Window Blur)', count: counts.WINDOW_BLUR, color: '#f59e0b' }, // Amber 500
      { name: 'Keluar Layar Penuh (Fullscreen Exit)', count: counts.FULLSCREEN_EXIT, color: '#3b82f6' }, // Blue 500
      { name: 'Kombinasi Tombol Pintas Terlarang', count: counts.SHORTCUT_BLOCKED, color: '#8b5cf6' }, // Purple 500
      { name: 'AI Proctoring Anomali Wajah', count: counts.AI_PROCTOR_SUSPICIOUS, color: '#10b981' }, // Emerald 500
    ].filter(item => item.count > 0);
  }, [allViolations]);

  // 4. DATA PER KELAS
  const classData = useMemo(() => {
    const classMap: Record<string, { className: string; tabSwitch: number; total: number }> = {};

    for (const sess of filteredSessions) {
      const cls = sess.studentClass || 'Lainnya';
      if (!classMap[cls]) {
        classMap[cls] = { className: cls, tabSwitch: 0, total: 0 };
      }
      for (const v of sess.violations || []) {
        classMap[cls].total++;
        if (v.type === 'TAB_SWITCH') classMap[cls].tabSwitch++;
      }
    }

    return Object.values(classMap)
      .filter(c => c.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);
  }, [filteredSessions]);

  // 5. HIGH RISK WATCHLIST (Top Siswa dengan Pelanggaran Terbanyak)
  const highRiskStudents = useMemo(() => {
    return [...filteredSessions]
      .filter(s => (s.violations || []).length > 0)
      .sort((a, b) => (b.violations?.length || 0) - (a.violations?.length || 0))
      .slice(0, 6)
      .map(s => {
        const tabSwitches = (s.violations || []).filter(v => v.type === 'TAB_SWITCH').length;
        const lastViolation = s.violations && s.violations.length > 0 ? s.violations[s.violations.length - 1] : null;
        return {
          id: s.id,
          name: s.studentName,
          nisn: s.studentNisn,
          classRoom: s.studentClass,
          roomName: s.roomName,
          status: s.status,
          totalViolations: s.violations.length,
          tabSwitches,
          lastViolationTime: lastViolation ? new Date(lastViolation.timestamp).toLocaleTimeString('id-ID') : '-',
          lastViolationMsg: lastViolation ? lastViolation.message : '-',
        };
      });
  }, [filteredSessions]);

  return (
    <div className="space-y-6">
      {/* SECTION HEADER & FILTER BAR */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl p-5 border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Analitik Visualisasi Pelanggaran Ujian (Recharts Telemetry)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pemantauan frekuensi tab-switching, blur, dan anomali integritas selama sesi ujian
              </p>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          {/* Schedule Filter */}
          <div className="flex items-center space-x-1.5 text-xs">
            <span className="text-slate-400 font-medium">Paket:</span>
            <select
              value={selectedScheduleId}
              onChange={e => setSelectedScheduleId(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none"
            >
              <option value="ALL">Semua Jadwal Ujian</option>
              {schedules.map(sch => (
                <option key={sch.id} value={sch.id}>
                  {sch.subjectName} ({sch.title.slice(0, 24)}...)
                </option>
              ))}
            </select>
          </div>

          {/* Room Filter (Data Ruang + Semua Ruangan) */}
          <div className="flex items-center space-x-1.5 text-xs">
            <span className="text-slate-400 font-medium">Ruang:</span>
            <select
              value={selectedRoom}
              onChange={e => setSelectedRoom(e.target.value)}
              className="px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-200 focus:outline-none"
            >
              <option value="ALL">Semua Ruangan</option>
              {roomOptions.map(r => (
                <option key={r.name} value={r.name}>
                  {r.code ? `${r.name} (${r.code})` : r.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* KPI METRIC CARDS */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        {/* Tab Switch Specific Metric */}
        <div className="bg-gradient-to-br from-rose-50 to-rose-100/60 dark:from-rose-950/40 dark:to-slate-900 p-4 rounded-2xl border border-rose-200 dark:border-rose-900/60 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-rose-700 dark:text-rose-400">
            <span>Beralih Tab (Tab-Switch)</span>
            <Layers className="w-3.5 h-3.5" />
          </div>
          <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1">
            {tabSwitchCount}
          </div>
          <div className="text-[11px] text-rose-600/80 dark:text-rose-400/80 mt-0.5">
            <b>{tabSwitchPercentage}%</b> dari total seluruh pelanggaran
          </div>
        </div>

        {/* Total Violations */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Total Insiden Terdeteksi</span>
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
          </div>
          <div className="text-2xl font-black text-slate-900 dark:text-white mt-1">
            {totalViolationsCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Di {filteredSessions.length} sesi peserta aktif
          </div>
        </div>

        {/* Locked Students */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Siswa Terkunci Sistem</span>
            <Lock className="w-3.5 h-3.5 text-rose-500" />
          </div>
          <div className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1">
            {lockedStudentsCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Melampaui batas toleransi
          </div>
        </div>

        {/* Room with highest violations */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Ruang Paling Rawan</span>
            <Building className="w-3.5 h-3.5 text-indigo-500" />
          </div>
          <div className="text-base font-bold text-slate-900 dark:text-white mt-1 truncate">
            {roomData[0]?.room || roomOptions[0]?.name || '-'}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {roomData[0]?.total || 0} kejadian pelanggaran
          </div>
        </div>

        {/* Integrity Compliance Rate */}
        <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Tingkat Kepatuhan Integritas</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
          </div>
          <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
            {integrityComplianceRate}%
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            Siswa bebas dari peringatan
          </div>
        </div>
      </div>

      {/* CHART SECTION WITH TAB NAVIGATION */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl p-6 border border-slate-200 dark:border-slate-700 shadow-sm space-y-6">
        {/* Chart View Mode Tabs */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-700">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center space-x-2">
              <TrendingUp className="w-4 h-4 text-rose-500" />
              <span>
                {activeChartTab === 'timeline' && 'Tren Frekuensi Pelanggaran per Interval Waktu (Timeline Ujian)'}
                {activeChartTab === 'room' && 'Perbandingan Frekuensi Pelanggaran per Ruangan Ujian'}
                {activeChartTab === 'types' && 'Proporsi Kategori Pelanggaran (Tab-Switch vs Lainnya)'}
                {activeChartTab === 'classes' && 'Frekuensi Pelanggaran Berdasarkan Kelas'}
              </span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Grafik interaktif Recharts yang diperbarui secara langsung dari data telemetri ujian
            </p>
          </div>

          <div className="flex items-center space-x-1.5 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl text-xs font-semibold">
            <button
              onClick={() => setActiveChartTab('timeline')}
              className={`px-3 py-1.5 rounded-lg transition ${
                activeChartTab === 'timeline'
                  ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 font-bold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Timeline Ujian
            </button>
            <button
              onClick={() => setActiveChartTab('room')}
              className={`px-3 py-1.5 rounded-lg transition ${
                activeChartTab === 'room'
                  ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 font-bold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Per Ruangan
            </button>
            <button
              onClick={() => setActiveChartTab('types')}
              className={`px-3 py-1.5 rounded-lg transition ${
                activeChartTab === 'types'
                  ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 font-bold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Kategori
            </button>
            <button
              onClick={() => setActiveChartTab('classes')}
              className={`px-3 py-1.5 rounded-lg transition ${
                activeChartTab === 'classes'
                  ? 'bg-white dark:bg-slate-700 text-rose-600 dark:text-rose-400 font-bold shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              Per Kelas
            </button>
          </div>
        </div>

        {/* 1. TIMELINE AREA CHART (Tab-Switching Frequency across Exam Duration) */}
        {activeChartTab === 'timeline' && (
          <div className="space-y-4">
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={timelineData}
                  margin={{ top: 10, right: 20, left: -10, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="colorTabSwitch" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.8} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0.05} />
                    </linearGradient>
                    <linearGradient id="colorWindowBlur" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.7} />
                      <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.05} />
                    </linearGradient>
                    <linearGradient id="colorFullscreen" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.6} />
                      <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.05} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                  <XAxis
                    dataKey="label"
                    stroke="#94a3b8"
                    fontSize={11}
                    tickLine={false}
                  />
                  <YAxis
                    stroke="#94a3b8"
                    fontSize={11}
                    allowDecimals={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#fff',
                      boxShadow: '0 10px 25px rgba(0,0,0,0.5)',
                    }}
                    labelStyle={{ color: '#94a3b8', fontWeight: 'bold', marginBottom: '4px' }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }}
                    iconType="circle"
                  />
                  <Area
                    type="monotone"
                    dataKey="tabSwitch"
                    name="Beralih Tab (Tab-Switching)"
                    stroke="#f43f5e"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#colorTabSwitch)"
                  />
                  <Area
                    type="monotone"
                    dataKey="windowBlur"
                    name="Kehilangan Fokus Jendela (Window Blur)"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorWindowBlur)"
                  />
                  <Area
                    type="monotone"
                    dataKey="fullscreenExit"
                    name="Keluar Fullscreen"
                    stroke="#3b82f6"
                    strokeWidth={1.5}
                    fillOpacity={1}
                    fill="url(#colorFullscreen)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200 dark:border-slate-700/60 text-xs text-slate-600 dark:text-slate-400 flex items-center justify-between">
              <span className="flex items-center space-x-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                <span>
                  <b>Analisis Pola:</b> Puncak percobaan tab-switching tertinggi terdeteksi pada <b>Menit 21-40</b> ujian (fase pertengahan pengerjaan).
                </span>
              </span>
              <span className="font-mono text-[11px] text-rose-500 font-bold shrink-0 ml-2">
                Puncak: {Math.max(...timelineData.map(t => t.tabSwitch))} insiden
              </span>
            </div>
          </div>
        )}

        {/* 2. BAR CHART PER RUANGAN */}
        {activeChartTab === 'room' && (
          <div className="space-y-4">
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={roomData}
                  margin={{ top: 10, right: 20, left: -10, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                  <XAxis dataKey="room" stroke="#94a3b8" fontSize={11} tickLine={false} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#fff',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} iconType="circle" />
                  <Bar
                    dataKey="tabSwitch"
                    name="Pelanggaran Tab-Switching"
                    fill="#f43f5e"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="otherViolations"
                    name="Pelanggaran Lainnya (Blur/Fullscreen/Shortcut)"
                    fill="#6366f1"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="lockedCount"
                    name="Jumlah Siswa Terkunci"
                    fill="#dc2626"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              *Grafik membantu pengawas ruang utama mengevaluasi pengawasan fisik di ruangan yang memiliki tingkat pelanggaran tinggi.
            </p>
          </div>
        )}

        {/* 3. DONUT / PIE CHART KATEGORI */}
        {activeChartTab === 'types' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={typeData}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={95}
                    paddingAngle={4}
                    dataKey="count"
                  >
                    {typeData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#fff',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>

            {/* Breakdown List */}
            <div className="space-y-3">
              <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Rincian Kategori Pelanggaran:
              </div>
              <div className="space-y-2">
                {typeData.map(item => {
                  const pct = totalViolationsCount > 0 ? Math.round((item.count / totalViolationsCount) * 100) : 0;
                  return (
                    <div
                      key={item.name}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/60 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center space-x-2">
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {item.name}
                        </span>
                      </div>
                      <div className="flex items-center space-x-2">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          {item.count} Kali
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono">
                          ({pct}%)
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* 4. BAR CHART PER KELAS */}
        {activeChartTab === 'classes' && (
          <div className="space-y-4">
            <div className="h-80 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={classData}
                  layout="vertical"
                  margin={{ top: 10, right: 30, left: 20, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                  <XAxis type="number" stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                  <YAxis dataKey="className" type="category" stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: '12px',
                      fontSize: '12px',
                      color: '#fff',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} iconType="circle" />
                  <Bar
                    dataKey="tabSwitch"
                    name="Insiden Tab-Switching"
                    fill="#f43f5e"
                    radius={[0, 6, 6, 0]}
                  />
                  <Bar
                    dataKey="total"
                    name="Total Semua Pelanggaran"
                    fill="#8b5cf6"
                    radius={[0, 6, 6, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* TOP SUSPICIOUS STUDENTS WATCHLIST */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden space-y-3 p-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-700">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center space-x-2">
              <ShieldAlert className="w-4 h-4 text-rose-500" />
              <span>Daftar Siswa dengan Frekuensi Pelanggaran Tertinggi (Watchlist)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Peserta yang paling sering terindikasi berpindah layar / aplikasi selama sesi ujian aktif
            </p>
          </div>
          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
            {highRiskStudents.length} Siswa Terpantau
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-400 font-semibold uppercase">
              <tr>
                <th className="px-3 py-2.5">No</th>
                <th className="px-3 py-2.5">Nama Siswa</th>
                <th className="px-3 py-2.5">Kelas & Ruang</th>
                <th className="px-3 py-2.5 text-center">Tab-Switch</th>
                <th className="px-3 py-2.5 text-center">Total Pelanggaran</th>
                <th className="px-3 py-2.5 text-center">Status Layar</th>
                <th className="px-3 py-2.5">Kejadian Terakhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
              {highRiskStudents.map((std, idx) => (
                <tr key={std.id} className="hover:bg-slate-50 dark:hover:bg-slate-700/30">
                  <td className="px-3 py-2.5 font-mono text-slate-400">{idx + 1}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-bold text-slate-900 dark:text-white">{std.name}</div>
                    <div className="text-[10px] text-slate-400 font-mono">NISN: {std.nisn}</div>
                  </td>
                  <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400">
                    <div>{std.classRoom}</div>
                    <div className="text-[10px] text-slate-400">{std.roomName}</div>
                  </td>
                  <td className="px-3 py-2.5 text-center font-bold text-rose-600 dark:text-rose-400 font-mono">
                    {std.tabSwitches}x
                  </td>
                  <td className="px-3 py-2.5 text-center font-bold text-slate-900 dark:text-slate-100 font-mono">
                    {std.totalViolations}x
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        std.status === 'LOCKED'
                          ? 'bg-rose-600 text-white animate-pulse'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      {std.status === 'LOCKED' ? 'TERKUNCI' : 'PERINGATAN'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-500 dark:text-slate-400 max-w-xs truncate">
                    <span className="font-mono text-slate-400">[{std.lastViolationTime}]</span> {std.lastViolationMsg}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
