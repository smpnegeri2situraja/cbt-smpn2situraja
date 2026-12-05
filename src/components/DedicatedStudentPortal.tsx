import React, { useState, useEffect } from 'react';
import { SystemConfig, Student } from '../types/cbt.ts';
import { loginUser, fetchStudents } from '../utils/api.ts';
import { requestExamFullscreen, isFullscreen } from '../utils/antiCheat.ts';
import { DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';
import {
  Maximize,
  Minimize,
  Lock,
  User,
  KeyRound,
  Eye,
  EyeOff,
  LogIn,
  ShieldCheck,
  AlertCircle,
  Smartphone,
  Monitor,
  CheckCircle2,
  Clock,
  Sparkles,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';

interface DedicatedStudentPortalProps {
  config: SystemConfig;
  onLoginSuccess: (student: Student) => void;
  onExitDedicatedPortal?: () => void;
}

export const DedicatedStudentPortal: React.FC<DedicatedStudentPortalProps> = ({
  config,
  onLoginSuccess,
  onExitDedicatedPortal,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isFullscreenMode, setIsFullscreenMode] = useState(isFullscreen());
  const [quickStudents, setQuickStudents] = useState<Student[]>([]);

  // Monitor fullscreen state change
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreenMode(isFullscreen());
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  // Load sample students for quick testing if needed
  useEffect(() => {
    fetchStudents(1, 4)
      .then(res => {
        if (res.students && res.students.length > 0) {
          setQuickStudents(res.students);
        }
      })
      .catch(() => {});
  }, []);

  // Request fullscreen trigger
  const handleToggleFullscreen = async () => {
    try {
      await requestExamFullscreen();
      setIsFullscreenMode(true);
    } catch {
      // Browser permissions or mobile constraints
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setErrorMsg('Harap masukkan NISN / Nomor Peserta dan Password.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    // Attempt fullscreen on this user-initiated submit gesture (both PC & mobile)
    try {
      await requestExamFullscreen();
    } catch {
      // Continue login even if browser blocks fullscreen
    }

    try {
      const res = await loginUser('siswa', username.trim(), password.trim());
      if (res && res.user) {
        onLoginSuccess(res.user);
      } else {
        setErrorMsg('Data login tidak valid. Periksa kembali NISN dan password Anda.');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Gagal masuk. Periksa kembali NISN/Nomor Peserta dan Password.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickSelectStudent = (std: Student) => {
    setUsername(std.nisn || std.noPeserta || '');
    setPassword(std.password || '123456');
    setErrorMsg('');
  };

  const activeSchoolLogo = config?.schoolLogo || DEFAULT_SCHOOL_LOGO;

  return (
    <div className="min-h-screen min-h-[100dvh] bg-[#f6f8fb] flex flex-col justify-between text-slate-800 antialiased select-none">
      {/* Compact Daylight Header */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2 text-slate-800 font-semibold whitespace-nowrap">
          <Lock className="w-4 h-4 text-blue-600 shrink-0" />
          <span className="text-sm font-bold tracking-tight">Portal Ujian Siswa</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isFullscreenMode ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold text-xs whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Layar Penuh</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
              title="Aktifkan Tampilan Layar Penuh"
            >
              <Maximize className="w-3.5 h-3.5" />
              <span>Layar Penuh</span>
            </button>
          )}

          {onExitDedicatedPortal && (
            <button
              type="button"
              onClick={onExitDedicatedPortal}
              className="px-3 py-2 min-h-[38px] text-slate-600 hover:text-slate-900 rounded-xl bg-slate-100 hover:bg-slate-200/70 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              title="Kembali ke halaman login Admin, Guru Mapel & Pengawas"
            >
              Login Staf
            </button>
          )}
        </div>
      </header>

      {/* Main Login Center Container */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-xs p-6 sm:p-8 space-y-6">
          {/* School Identity & Active Logo Header */}
          <div className="text-center space-y-3 pb-4 border-b border-slate-200">
            <div className="flex justify-center">
              <div className="w-14 h-14 rounded-2xl bg-slate-50 border border-slate-200 p-1.5 flex items-center justify-center">
                <img
                  src={activeSchoolLogo}
                  alt={config?.schoolName || 'Logo Sekolah'}
                  className="w-full h-full object-contain"
                />
              </div>
            </div>

            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight leading-tight">
                {config?.schoolName || 'SMP NEGERI 2 SITURAJA'}
              </h1>
              <p className="text-xs font-medium text-blue-700 mt-1">
                {config?.activeExamName || `Asesmen Sumatif Akhir Semester TP ${config?.academicYear || '2025/2026'}`}
              </p>
            </div>
          </div>

          {/* Form Login Siswa */}
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Input NISN / Nomor Peserta */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                NISN atau Nomor Peserta Ujian
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={username}
                  onChange={e => setUsername(e.target.value)}
                  placeholder="Contoh: 0078000001 atau CBT-2026-0001"
                  className="w-full min-h-[44px] pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 bg-slate-50/70 text-slate-900 font-medium text-sm focus:bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors"
                />
              </div>
            </div>

            {/* Input Password */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Password Peserta
                </label>
                <span className="text-[11px] text-slate-400">
                  Dari Pengawas Ruang
                </span>
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Masukkan password akun"
                  className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-300 bg-slate-50/70 text-slate-900 font-medium text-sm focus:bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-2 cursor-pointer"
                  title={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Submit Button (Direct Fullscreen Trigger) */}
            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[46px] py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Memverifikasi &amp; Memulai...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Masuk ke Ruang Ujian</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Device & Fullscreen Instructions */}
          <div className="pt-4 border-t border-slate-100 text-xs space-y-2">
            <div className="font-semibold text-slate-700 flex items-center gap-1.5 text-[11px]">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Panduan Perangkat (PC &amp; Ponsel)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-500">
              <div className="flex items-start gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span>Komputer mengaktifkan layar penuh otomatis saat masuk.</span>
              </div>
              <div className="flex items-start gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                <span>Tampilan ponsel responsif &amp; ringan di semua layar.</span>
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Footer Info */}
      <footer className="bg-white border-t border-slate-200/90 py-3 px-4 text-center text-xs text-slate-500">
        <div className="max-w-md mx-auto flex items-center justify-between text-[11px]">
          <span>
            <strong className="text-slate-700">CBT SmartGuard</strong> · Sistem Asesmen
          </span>
          <span className="font-mono text-slate-400">
            Waktu Sinkron Server
          </span>
        </div>
      </footer>
    </div>
  );
};
