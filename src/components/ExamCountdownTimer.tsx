import React, { useState, useEffect, useRef } from 'react';
import { Clock, Loader2 } from 'lucide-react';

export interface ExamCountdownTimerProps {
  /** Authoritative remaining seconds (from session or server sync) */
  remainingSeconds: number;
  /** Monotonically incremented whenever parent forces a server resync */
  syncRevision?: number;
  /** Total exam duration in seconds, used for subtle progress indicator */
  totalDurationSeconds?: number;
  /** Pauses local countdown ticking (e.g., when exam is locked by proctor) */
  isPaused?: boolean;
  /** Stops countdown and prevents auto-submit when already submitted */
  isSubmitted?: boolean;
  /** Indicates auto-submit request is currently in flight */
  isAutoSubmitting?: boolean;
  /** Measured NTP round-trip latency in ms */
  syncLatencyMs?: number | null;
  /** True while actively fetching authoritative server time */
  isTimeSyncing?: boolean;
  /** Called on every second tick with updated remaining seconds */
  onTick?: (remainingSeconds: number) => void;
  /** Called once when countdown reaches zero while active */
  onTimeUp: () => void;
}

export function formatExamTime(totalSec: number): string {
  const safeSec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safeSec / 3600);
  const m = Math.floor((safeSec % 3600) / 60);
  const s = safeSec % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ExamCountdownTimer: React.FC<ExamCountdownTimerProps> = ({
  remainingSeconds,
  syncRevision = 0,
  totalDurationSeconds,
  isPaused = false,
  isSubmitted = false,
  isAutoSubmitting = false,
  syncLatencyMs = null,
  isTimeSyncing = false,
  onTick,
  onTimeUp,
}) => {
  const initialSafe = Math.max(0, Math.floor(remainingSeconds));
  const [seconds, setSeconds] = useState<number>(initialSafe);

  const hasTriggeredTimeUpRef = useRef<boolean>(false);
  const onTimeUpRef = useRef(onTimeUp);
  const onTickRef = useRef(onTick);

  useEffect(() => {
    onTimeUpRef.current = onTimeUp;
  }, [onTimeUp]);

  useEffect(() => {
    onTickRef.current = onTick;
  }, [onTick]);

  // Re-sync local display whenever authoritative parent value or syncRevision updates
  useEffect(() => {
    const nextSafe = Math.max(0, Math.floor(remainingSeconds));
    setSeconds(nextSafe);
    if (nextSafe > 0) {
      hasTriggeredTimeUpRef.current = false;
    }
  }, [remainingSeconds, syncRevision]);

  // Smooth 1-second monotonic local ticker
  useEffect(() => {
    if (isPaused || isSubmitted || isAutoSubmitting) return;

    const timer = setInterval(() => {
      setSeconds(prev => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => clearInterval(timer);
  }, [isPaused, isSubmitted, isAutoSubmitting]);

  // Notify parent on tick and fire onTimeUp once upon hitting zero
  useEffect(() => {
    onTickRef.current?.(seconds);

    if (seconds <= 0 && !isPaused && !isSubmitted && !hasTriggeredTimeUpRef.current) {
      hasTriggeredTimeUpRef.current = true;
      onTimeUpRef.current();
    }
  }, [seconds, isPaused, isSubmitted]);

  const isExpired = seconds <= 0;
  const isCritical = seconds > 0 && seconds < 300;
  const isFinalMinute = seconds > 0 && seconds < 60;
  const isWarning = seconds >= 300 && seconds < 600;

  const progressPct =
    totalDurationSeconds && totalDurationSeconds > 0
      ? Math.min(100, Math.max(0, (seconds / totalDurationSeconds) * 100))
      : null;

  const badgeStyle = isExpired || isAutoSubmitting
    ? 'bg-rose-600 text-white border-rose-700 shadow-sm'
    : isCritical
    ? `bg-rose-50 text-rose-700 border-rose-300 animate-pulse ${isFinalMinute ? 'ring-2 ring-rose-400/50' : ''}`
    : isWarning
    ? 'bg-amber-50 text-amber-800 border-amber-300'
    : 'bg-slate-50 text-slate-800 border-slate-200';

  const iconStyle = isExpired || isAutoSubmitting
    ? 'text-white'
    : isCritical
    ? 'text-rose-600'
    : isWarning
    ? 'text-amber-600'
    : 'text-slate-600';

  const progressFillClass = isExpired || isAutoSubmitting
    ? 'fill-white/60'
    : isCritical
    ? 'fill-rose-500'
    : isWarning
    ? 'fill-amber-500'
    : 'fill-blue-500';

  return (
    <div className="flex items-center space-x-2">
      <div
        role="timer"
        aria-live={isCritical || isExpired ? 'polite' : 'off'}
        aria-label={`Sisa waktu ujian: ${formatExamTime(seconds)}`}
        title={
          isPaused
            ? 'Waktu ujian dijeda sementara karena sesi terkunci'
            : isExpired
            ? 'Waktu ujian telah habis'
            : `Sisa waktu ujian: ${formatExamTime(seconds)}`
        }
        className={`relative overflow-hidden flex items-center space-x-2 px-3.5 py-1.5 rounded-xl font-mono font-bold text-sm border shadow-2xs transition-colors ${badgeStyle}`}
      >
        {isAutoSubmitting ? (
          <Loader2 className={`w-4 h-4 shrink-0 animate-spin ${iconStyle}`} />
        ) : (
          <Clock className={`w-4 h-4 shrink-0 ${iconStyle}`} />
        )}

        <span className="tabular-nums tracking-tight">{formatExamTime(seconds)}</span>

        {isAutoSubmitting && (
          <span className="text-[10px] font-sans font-bold uppercase tracking-wider bg-white/20 px-1.5 py-0.5 rounded">
            Mengirim...
          </span>
        )}
        {!isAutoSubmitting && isExpired && (
          <span className="text-[10px] font-sans font-bold uppercase tracking-wider bg-white/20 px-1.5 py-0.5 rounded">
            Waktu Habis
          </span>
        )}
        {!isExpired && isPaused && !isSubmitted && (
          <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-slate-500">
            Jeda
          </span>
        )}

        {progressPct !== null && (
          <svg
            className="absolute bottom-0 left-0 w-full h-0.5 pointer-events-none"
            viewBox="0 0 100 2"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="2" className="fill-black/5" />
            <rect
              x="0"
              y="0"
              width={progressPct}
              height="2"
              className={`transition-all duration-700 ${progressFillClass}`}
            />
          </svg>
        )}
      </div>

      {/* Server NTP Time Sync Indicator */}
      <div
        title={`Waktu ujian tersinkronisasi server secara real-time (NTP RTT: ${syncLatencyMs !== null ? `${syncLatencyMs}ms` : 'terhubung'}). Mencegah manipulasi waktu lokal.`}
        className="hidden sm:flex items-center space-x-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border bg-emerald-50 text-emerald-800 border-emerald-200 cursor-help"
      >
        <span className={`w-2 h-2 rounded-full ${isTimeSyncing ? 'bg-amber-500 animate-ping' : 'bg-emerald-500'}`} />
        <span className="font-mono">Sync Server</span>
        {syncLatencyMs !== null && (
          <span className="text-[10px] text-emerald-600 font-mono">({syncLatencyMs}ms)</span>
        )}
      </div>
    </div>
  );
};
