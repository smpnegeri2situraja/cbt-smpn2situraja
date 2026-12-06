import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { BarChart3, CheckCircle2, Clock, Lock } from 'lucide-react';
import { StudentExamSession } from '../types/cbt.ts';

interface ProctorProgressChartProps {
  sessions: StudentExamSession[];
  roomFilter: string;
  activeStatusFilter: 'ALL' | 'LOCKED' | 'IN_PROGRESS' | 'SUBMITTED';
  onSelectStatusFilter: (status: 'ALL' | 'LOCKED' | 'IN_PROGRESS' | 'SUBMITTED') => void;
}

interface ProgressSegment {
  key: 'SUBMITTED' | 'IN_PROGRESS' | 'LOCKED' | 'OTHER';
  name: string;
  count: number;
  pct: number;
  color: string;
  bgClass: string;
}

interface BreakdownRow {
  groupLabel: string;
  total: number;
  completedCount: number;
  inProgressCount: number;
  lockedCount: number;
  completedPct: number;
  inProgressPct: number;
  lockedPct: number;
}

const formatPct = (count: number, total: number): number => {
  if (total <= 0) return 0;
  return Number(((count / total) * 100).toFixed(1));
};

const DonutTooltip = ({ active, payload }: any) => {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0]?.payload as ProgressSegment | undefined;
  if (!item) return null;

  return (
    <div className="bg-slate-900 text-white px-3 py-2 rounded-xl border border-slate-700 shadow-lg text-xs space-y-0.5">
      <div className="flex items-center space-x-2 font-bold">
        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.bgClass}`} />
        <span>{item.name}</span>
      </div>
      <div className="font-mono tabular-nums text-slate-200">
        {item.pct}% ({item.count} siswa)
      </div>
    </div>
  );
};

const BreakdownTooltip = ({ active, payload, label }: any) => {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload as BreakdownRow | undefined;
  if (!row) return null;

  return (
    <div className="bg-slate-900 text-white px-3.5 py-2.5 rounded-xl border border-slate-700 shadow-lg text-xs space-y-1.5 min-w-[190px]">
      <div className="font-bold text-white border-b border-slate-700 pb-1 flex items-center justify-between gap-3">
        <span>{label}</span>
        <span className="font-mono tabular-nums text-slate-300">{row.total} siswa</span>
      </div>
      <div className="space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4 text-emerald-300">
          <span>Selesai</span>
          <span className="font-bold">
            {row.completedPct}% ({row.completedCount})
          </span>
        </div>
        <div className="flex items-center justify-between gap-4 text-amber-300">
          <span>Sedang Ujian</span>
          <span className="font-bold">
            {row.inProgressPct}% ({row.inProgressCount})
          </span>
        </div>
        {row.lockedCount > 0 && (
          <div className="flex items-center justify-between gap-4 text-rose-300">
            <span>Terkunci</span>
            <span className="font-bold">
              {row.lockedPct}% ({row.lockedCount})
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export const ProctorProgressChart: React.FC<ProctorProgressChartProps> = ({
  sessions: rawSessions,
  roomFilter,
  activeStatusFilter,
  onSelectStatusFilter,
}) => {
  const sessions = Array.isArray(rawSessions) ? rawSessions : [];
  const [groupBy, setGroupBy] = useState<'class' | 'room'>('class');

  const stats = useMemo(() => {
    const total = sessions.length;
    const completedCount = sessions.filter(s => s.status === 'SUBMITTED').length;
    const inProgressCount = sessions.filter(s => s.status === 'IN_PROGRESS').length;
    const lockedCount = sessions.filter(s => s.status === 'LOCKED').length;
    const otherCount = Math.max(0, total - completedCount - inProgressCount - lockedCount);

    const completedPct = formatPct(completedCount, total);
    const inProgressPct = formatPct(inProgressCount, total);
    const lockedPct = formatPct(lockedCount, total);
    const otherPct = formatPct(otherCount, total);

    const segments: ProgressSegment[] = [
      {
        key: 'SUBMITTED',
        name: 'Selesai Ujian',
        count: completedCount,
        pct: completedPct,
        color: '#16a34a',
        bgClass: 'bg-emerald-600',
      },
      {
        key: 'IN_PROGRESS',
        name: 'Sedang Mengerjakan',
        count: inProgressCount,
        pct: inProgressPct,
        color: '#d97706',
        bgClass: 'bg-amber-600',
      },
    ];

    if (lockedCount > 0) {
      segments.push({
        key: 'LOCKED',
        name: 'Terkunci',
        count: lockedCount,
        pct: lockedPct,
        color: '#dc2626',
        bgClass: 'bg-rose-600',
      });
    }

    if (otherCount > 0) {
      segments.push({
        key: 'OTHER',
        name: 'Lainnya',
        count: otherCount,
        pct: otherPct,
        color: '#64748b',
        bgClass: 'bg-slate-500',
      });
    }

    const activeDonutData = segments.filter(seg => seg.count > 0);

    return {
      total,
      completedCount,
      inProgressCount,
      lockedCount,
      completedPct,
      inProgressPct,
      lockedPct,
      segments,
      activeDonutData,
    };
  }, [sessions]);

  const effectiveGroupBy =
    roomFilter === 'Semua Ruangan' ? groupBy : 'class';

  const breakdownData = useMemo<BreakdownRow[]>(() => {
    const map = new Map<
      string,
      { total: number; completedCount: number; inProgressCount: number; lockedCount: number }
    >();

    for (const s of sessions) {
      const label =
        effectiveGroupBy === 'room'
          ? String(s.roomName || 'Tanpa Ruang').trim()
          : String(s.studentClass || 'Tanpa Kelas').trim();
      const entry = map.get(label) || {
        total: 0,
        completedCount: 0,
        inProgressCount: 0,
        lockedCount: 0,
      };
      entry.total += 1;
      if (s.status === 'SUBMITTED') entry.completedCount += 1;
      else if (s.status === 'IN_PROGRESS') entry.inProgressCount += 1;
      else if (s.status === 'LOCKED') entry.lockedCount += 1;
      map.set(label, entry);
    }

    return Array.from(map.entries())
      .map(([groupLabel, counts]) => ({
        groupLabel,
        total: counts.total,
        completedCount: counts.completedCount,
        inProgressCount: counts.inProgressCount,
        lockedCount: counts.lockedCount,
        completedPct: formatPct(counts.completedCount, counts.total),
        inProgressPct: formatPct(counts.inProgressCount, counts.total),
        lockedPct: formatPct(counts.lockedCount, counts.total),
      }))
      .sort((a, b) => a.groupLabel.localeCompare(b.groupLabel, 'id'));
  }, [sessions, effectiveGroupBy]);

  return (
    <section
      aria-label="Visualisasi Progres Pengerjaan Ujian"
      className="bg-white rounded-2xl p-5 border-2 border-slate-300 shadow-sm space-y-5"
    >
      {/* Header row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-200">
        <div className="flex items-start space-x-2.5">
          <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-700">
            <BarChart3 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-black text-slate-900">
              Progres Penyelesaian Ujian Peserta
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Persentase siswa yang telah menyelesaikan ujian dibandingkan dengan yang sedang mengerjakan
              {roomFilter !== 'Semua Ruangan' ? ` · ${roomFilter}` : ' · Seluruh Ruangan'}
            </p>
          </div>
        </div>

        {roomFilter === 'Semua Ruangan' && stats.total > 0 && (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setGroupBy('class')}
              className={`px-3 py-1 rounded-lg font-bold transition whitespace-nowrap cursor-pointer ${
                effectiveGroupBy === 'class'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Per Kelas
            </button>
            <button
              type="button"
              onClick={() => setGroupBy('room')}
              className={`px-3 py-1 rounded-lg font-bold transition whitespace-nowrap cursor-pointer ${
                effectiveGroupBy === 'room'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Per Ruangan
            </button>
          </div>
        )}
      </div>

      {stats.total === 0 ? (
        <div className="py-10 text-center text-xs text-slate-600 font-medium">
          Belum ada peserta yang memulai sesi ujian pada jadwal atau ruangan yang dipilih.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Left: Donut Percentage Overview + Interactive Status Summary */}
          <div className="lg:col-span-5 flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-5">
            <div className="relative w-48 h-48 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={stats.activeDonutData}
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={82}
                    paddingAngle={stats.activeDonutData.length > 1 ? 3 : 0}
                    dataKey="count"
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {stats.activeDonutData.map(entry => (
                      <Cell
                        key={entry.key}
                        fill={entry.color}
                        className="cursor-pointer outline-none"
                        onClick={() => {
                          if (entry.key !== 'OTHER') {
                            onSelectStatusFilter(
                              activeStatusFilter === entry.key ? 'ALL' : entry.key
                            );
                          }
                        }}
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<DonutTooltip />} />
                </PieChart>
              </ResponsiveContainer>

              {/* Center Percentage Readout */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-black font-mono tabular-nums text-emerald-700 leading-none">
                  {stats.completedPct}%
                </span>
                <span className="text-[11px] font-bold text-slate-600 mt-1">
                  Selesai Ujian
                </span>
              </div>
            </div>

            {/* Clean Typographic Metric Readouts (Clickable Filter Controls) */}
            <div className="flex-1 w-full space-y-2.5">
              <button
                type="button"
                onClick={() =>
                  onSelectStatusFilter(
                    activeStatusFilter === 'SUBMITTED' ? 'ALL' : 'SUBMITTED'
                  )
                }
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                  activeStatusFilter === 'SUBMITTED'
                    ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-400'
                    : 'bg-slate-50 border-slate-200 hover:border-emerald-300'
                }`}
              >
                <div className="flex items-center space-x-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <div className="truncate">
                    <div className="text-xs font-bold text-slate-900">Selesai Ujian</div>
                    <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                      {stats.completedCount} / {stats.total} siswa
                    </div>
                  </div>
                </div>
                <span className="text-base font-black font-mono tabular-nums text-emerald-700 shrink-0">
                  {stats.completedPct}%
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onSelectStatusFilter(
                    activeStatusFilter === 'IN_PROGRESS' ? 'ALL' : 'IN_PROGRESS'
                  )
                }
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                  activeStatusFilter === 'IN_PROGRESS'
                    ? 'bg-amber-50 border-amber-500 ring-1 ring-amber-400'
                    : 'bg-slate-50 border-slate-200 hover:border-amber-300'
                }`}
              >
                <div className="flex items-center space-x-2 min-w-0">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                  <div className="truncate">
                    <div className="text-xs font-bold text-slate-900">Sedang Mengerjakan</div>
                    <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                      {stats.inProgressCount} / {stats.total} siswa
                    </div>
                  </div>
                </div>
                <span className="text-base font-black font-mono tabular-nums text-amber-700 shrink-0">
                  {stats.inProgressPct}%
                </span>
              </button>

              {stats.lockedCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectStatusFilter(
                      activeStatusFilter === 'LOCKED' ? 'ALL' : 'LOCKED'
                    )
                  }
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                    activeStatusFilter === 'LOCKED'
                      ? 'bg-rose-50 border-rose-500 ring-1 ring-rose-400'
                      : 'bg-slate-50 border-slate-200 hover:border-rose-300'
                  }`}
                >
                  <div className="flex items-center space-x-2 min-w-0">
                    <Lock className="w-4 h-4 text-rose-600 shrink-0" />
                    <div className="truncate">
                      <div className="text-xs font-bold text-slate-900">Terkunci</div>
                      <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                        {stats.lockedCount} / {stats.total} siswa
                      </div>
                    </div>
                  </div>
                  <span className="text-base font-black font-mono tabular-nums text-rose-700 shrink-0">
                    {stats.lockedPct}%
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Right: 100% Stacked Horizontal BarChart by Class / Room */}
          <div className="lg:col-span-7 lg:border-l lg:border-slate-200 lg:pl-6 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-800">
                Distribusi Progres {effectiveGroupBy === 'room' ? 'per Ruangan' : 'per Kelas'} (%)
              </span>
              <div className="flex items-center space-x-3 text-[11px] font-semibold text-slate-600">
                <span className="inline-flex items-center space-x-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                  <span>Selesai</span>
                </span>
                <span className="inline-flex items-center space-x-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" />
                  <span>Sedang Ujian</span>
                </span>
                {stats.lockedCount > 0 && (
                  <span className="inline-flex items-center space-x-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-rose-600 inline-block" />
                    <span>Terkunci</span>
                  </span>
                )}
              </div>
            </div>

            <div className="w-full h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={breakdownData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
                  barSize={20}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#cbd5e1" opacity={0.6} />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    unit="%"
                    stroke="#64748b"
                    fontSize={11}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="groupLabel"
                    width={96}
                    stroke="#334155"
                    fontSize={11}
                    fontWeight={600}
                    tickLine={false}
                  />
                  <Tooltip content={<BreakdownTooltip />} cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }} />
                  <Bar
                    dataKey="completedPct"
                    stackId="progress"
                    name="Selesai Ujian (%)"
                    fill="#16a34a"
                    radius={stats.inProgressCount === 0 && stats.lockedCount === 0 ? [4, 4, 4, 4] : [4, 0, 0, 4]}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="inProgressPct"
                    stackId="progress"
                    name="Sedang Mengerjakan (%)"
                    fill="#d97706"
                    radius={stats.lockedCount === 0 ? [0, 4, 4, 0] : [0, 0, 0, 0]}
                    isAnimationActive={false}
                  />
                  {stats.lockedCount > 0 && (
                    <Bar
                      dataKey="lockedPct"
                      stackId="progress"
                      name="Terkunci (%)"
                      fill="#dc2626"
                      radius={[0, 4, 4, 0]}
                      isAnimationActive={false}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
