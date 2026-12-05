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
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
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
    <div className="min-h-screen min-h-[100dvh] bg-slate-100 flex flex-col justify-between font-sans text-slate-800 antialiased select-none">
      {/* Top Floating Fullscreen Status Bar */}
      <div className="bg-slate-900 text-white px-4 py-2.5 shadow-md flex items-center justify-between text-xs sticky top-0 z-30">
        <div className="flex items-center space-x-2.5">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
          <span className="font-extrabold tracking-wide uppercase text-[11px] text-emerald-300">
            Portal Ujian Siswa (Mode Ujian)
          </span>
          <span className="hidden sm:inline text-slate-400">•</span>
          <span className="hidden sm:inline text-slate-300 font-medium">
            Siswa Terverifikasi
          </span>
        </div>

        <div className="flex items-center space-x-2">
          {isFullscreenMode ? (
            <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400 text-emerald-300 font-bold text-[11px]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Layar Penuh Aktif</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-blue-600 hover:bg-blue-500 text-white font-bold text-[11px] transition shadow-xs cursor-pointer active:scale-95"
              title="Aktifkan Tampilan Layar Penuh"
            >
              <Maximize className="w-3.5 h-3.5" />
              <span>Aktifkan Layar Penuh</span>
            </button>
          )}

          {onExitDedicatedPortal && (
            <button
              type="button"
              onClick={onExitDedicatedPortal}
              className="px-2.5 py-1 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 text-[11px] font-medium transition cursor-pointer"
              title="Kembali ke halaman login Admin, Guru Mapel & Pengawas"
            >
              Login Staf
            </button>
          )}
        </div>
      </div>

      {/* Main Login Center Container */}
      <div className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="max-w-md w-full bg-white rounded-3xl border-2 border-slate-300 shadow-2xl p-6 sm:p-8 space-y-6">
          {/* School Identity & Active Logo Header */}
          <div className="text-center space-y-3 pb-4 border-b-2 border-slate-200">
            <div className="flex justify-center">
              <div className="w-20 h-20 rounded-2xl bg-white border-2 border-slate-300 p-1.5 shadow-md flex items-center justify-center">
                <img
                  src={activeSchoolLogo}
                  alt={config?.schoolName || 'Logo Sekolah'}
                  className="w-full h-full object-contain"
                />
              </div>
            </div>

            <div>
              <div className="inline-flex items-center space-x-1.5 px-3 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-300 text-[10px] font-black uppercase tracking-wider mb-1">
                <Sparkles className="w-3 h-3 text-purple-700" />
                <span>Portal Resmi Asesmen CBT</span>
              </div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight leading-tight">
                {config?.schoolName || 'SMP NEGERI 2 SITURAJA'}
              </h1>
              <p className="text-xs font-bold text-purple-700 mt-1">
                {config?.activeExamName || `Asesmen Sumatif Akhir Semester TP ${config?.academicYear || '2025/2026'}`}
              </p>
            </div>
          </div>

          {/* Form Login Siswa */}
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            {errorMsg && (
              <div className="p-3.5 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-900 text-xs font-bold flex items-start space-x-2 animate-shake">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Input NISN / Nomor Peserta */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1.5">
                NISN atau Nomor Peserta Ujian:
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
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
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border-2 border-slate-300 bg-slate-50 text-slate-900 font-semibold text-xs focus:bg-white focus:border-purple-600 focus:outline-none transition shadow-2xs"
                />
              </div>
            </div>

            {/* Input Password */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-800">
                  Password Peserta:
                </label>
                <span className="text-[10px] text-slate-500">
                  Diberikan oleh Pengawas Ruang
                </span>
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Masukkan password akun"
                  className="w-full pl-10 pr-11 py-2.5 rounded-xl border-2 border-slate-300 bg-slate-50 text-slate-900 font-semibold text-xs focus:bg-white focus:border-purple-600 focus:outline-none transition shadow-2xs"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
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
              className="w-full py-3.5 px-4 rounded-xl bg-purple-700 hover:bg-purple-800 active:scale-98 text-white font-black text-sm tracking-wide shadow-lg shadow-purple-700/25 transition flex items-center justify-center space-x-2 cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Memverifikasi & Masuk Layar Penuh...</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>Masuk & Kunci Layar Penuh</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Quick Sample Student Accounts (Convenience Helper) */}
          {/*quickStudents.length > 0 && (
            <div className="pt-2 border-t border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500 font-bold">
                <span>Pilih Cepat Akun Sampel Uji Coba:</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {quickStudents.slice(0, 4).map(std => (
                  <button
                    key={std.id}
                    type="button"
                    onClick={() => handleQuickSelectStudent(std)}
                    className="p-2 rounded-xl border-2 border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-left transition cursor-pointer"
                  >
                    <div className="text-[11px] font-bold text-slate-900 truncate">
                      {std.name}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono truncate">
                      {std.nisn} ({std.classRoom})
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )*/}

          {/* Device & Fullscreen Instructions */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border-2 border-slate-200 text-xs space-y-2">
            <div className="font-bold text-slate-900 flex items-center space-x-1.5 text-[11px]">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Panduan Layar Penuh (PC & Mobile):</span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-600">
              <div className="flex items-start space-x-1.5">
                <Monitor className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span><b>Komputer / Laptop:</b> Klik tombol Masuk untuk mode fullscreen penuh.</span>
              </div>
              <div className="flex items-start space-x-1.5">
                <Smartphone className="w-3.5 h-3.5 text-purple-600 shrink-0 mt-0.5" />
                <span><b>Ponsel Android / iPhone:</b> Tampilan otomatis terkunci di orientasi layar ujian.</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer Info */}
      <footer className="bg-white border-t-2 border-slate-200 py-3 px-4 text-center text-xs text-slate-600">
        <div className="max-w-md mx-auto flex items-center justify-between text-[11px]">
          <span>
            <b>CBT SmartGuard</b> • Sistem Anti-Curang
          </span>
          <span className="font-mono text-slate-500">
            NTP Time Sync • Layar Penuh
          </span>
        </div>
      </footer>
    </div>
  );
};
