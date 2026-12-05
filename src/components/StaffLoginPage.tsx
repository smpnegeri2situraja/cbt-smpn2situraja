import React, { useState } from 'react';
import { SystemConfig } from '../types/cbt.ts';
import { loginUser, loginStaffWithGoogle, LoginResponse } from '../utils/api.ts';
import { signInWithFirebaseGoogle, signOutFirebase } from '../firebase.ts';
import { refreshCloudConnectionAndListeners } from '../utils/cloudSync.ts';
import { DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';
import {
  ShieldCheck,
  UserCheck,
  Eye,
  EyeOff,
  Settings,
  KeyRound,
  User,
  LogIn,
  AlertCircle,
  GraduationCap,
  Check,
  Lock,
  ArrowRight,
  Cloud,
} from 'lucide-react';

export type StaffRole = 'admin' | 'guru' | 'pengawas' | 'panitia';
type LoginTabRole = 'admin' | 'guru' | 'pengawas';

interface StaffLoginPageProps {
  config: SystemConfig | null;
  onLoginSuccess: (payload: {
    role: StaffRole;
    allowedRoles: StaffRole[];
    user: any;
  }) => void;
  onOpenStudentPortal: () => void;
}

const ROLE_META: Record<
  LoginTabRole,
  {
    title: string;
    shortTitle: string;
    subtitle: string;
    usernameLabel: string;
    usernamePlaceholder: string;
    passwordPlaceholder: string;
    accentBg: string;
    accentHover: string;
    accentRing: string;
    accentText: string;
    accentSoftBg: string;
    accentBorder: string;
    icon: React.ComponentType<{ className?: string }>;
    rules: string[];
  }
> = {
  admin: {
    title: 'Administrator CBT',
    shortTitle: 'Admin',
    subtitle: 'Kontrol Penuh Sistem & Akses Multi-Role',
    usernameLabel: 'Username atau Email Administrator',
    usernamePlaceholder: 'Masukkan username admin (default: admin)',
    passwordPlaceholder: 'Masukkan password administrator',
    accentBg: 'bg-purple-700',
    accentHover: 'hover:bg-purple-800',
    accentRing: 'focus:ring-purple-500',
    accentText: 'text-purple-700',
    accentSoftBg: 'bg-purple-50',
    accentBorder: 'border-purple-200',
    icon: Settings,
    rules: [
      'Akses penuh ke Admin Dashboard (data siswa, ruang, jadwal, server & database).',
      'Dapat mengakses ruang kerja Guru Mapel dan Pengawas Ruang langsung dari bilah navigasi.',
      'Mengatur hak akses serta kredensial akun guru dan pengawas.',
    ],
  },
  guru: {
    title: 'Guru Mata Pelajaran',
    shortTitle: 'Guru Mapel',
    subtitle: 'Bank Soal, Koreksi Esai & Rekap Nilai',
    usernameLabel: 'NIP atau Email Guru',
    usernamePlaceholder: 'Contoh: 198501122009011002 atau email guru',
    passwordPlaceholder: 'Masukkan password akun guru',
    accentBg: 'bg-indigo-700',
    accentHover: 'hover:bg-indigo-800',
    accentRing: 'focus:ring-indigo-500',
    accentText: 'text-indigo-700',
    accentSoftBg: 'bg-indigo-50',
    accentBorder: 'border-indigo-200',
    icon: UserCheck,
    rules: [
      'Menyusun bank soal, paket soal, dan mengunggah naskah asesmen.',
      'Melakukan koreksi esai, analisis butir soal, dan mengunduh rekap nilai.',
      'Guru berstatus Panitia Ujian tetap login sebagai Guru untuk mengakses Panel Panitia, seluruh mapel, dan Pengawas Ruangan.',
    ],
  },
  pengawas: {
    title: 'Pengawas Ruangan',
    shortTitle: 'Pengawas Ruang',
    subtitle: 'Pengawasan Sesi Ujian & Buka Kunci Peserta',
    usernameLabel: 'Kode Ruangan, NIP, atau Email Pengawas',
    usernamePlaceholder: 'Contoh: LAB1, R01, NIP, atau email pengawas',
    passwordPlaceholder: 'Masukkan password pengawas',
    accentBg: 'bg-emerald-700',
    accentHover: 'hover:bg-emerald-800',
    accentRing: 'focus:ring-emerald-500',
    accentText: 'text-emerald-700',
    accentSoftBg: 'bg-emerald-50',
    accentBorder: 'border-emerald-200',
    icon: Eye,
    rules: [
      'Memantau status peserta ujian di ruangan secara real-time.',
      'Membuka kunci sesi siswa yang terkena pelanggaran tab atau keluar layar penuh.',
      'Akses dibatasi hanya pada portal Pengawas Ruang.',
    ],
  },
};

export const StaffLoginPage: React.FC<StaffLoginPageProps> = ({
  config,
  onLoginSuccess,
  onOpenStudentPortal,
}) => {
  const [selectedRole, setSelectedRole] = useState<LoginTabRole>('admin');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const meta = ROLE_META[selectedRole];
  const ActiveRoleIcon = meta.icon;
  const activeSchoolLogo = config?.schoolLogo || DEFAULT_SCHOOL_LOGO;
  const schoolName = config?.schoolName || 'SMP NEGERI 2 SITURAJA';
  const examName = config?.activeExamName || `UJIAN CBT TP ${config?.academicYear || '2025/2026'}`;

  const handleRoleChange = (role: LoginTabRole) => {
    setSelectedRole(role);
    setErrorMsg('');
    setPassword('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setErrorMsg('Harap lengkapi identitas akun dan kata sandi terlebih dahulu.');
      return;
    }

    setLoading(true);
    setErrorMsg('');

    try {
      const res: LoginResponse = await loginUser(selectedRole, username.trim(), password.trim());
      if (!res || !res.user) {
        setErrorMsg('Autentikasi gagal. Periksa kembali data akun Anda.');
        return;
      }

      const staffAllowed = (res.allowedRoles || [selectedRole]).filter(
        (r): r is StaffRole => r === 'admin' || r === 'guru' || r === 'pengawas' || r === 'panitia'
      );

      onLoginSuccess({
        role: (res.role as StaffRole) || selectedRole,
        allowedRoles: staffAllowed.length > 0 ? staffAllowed : [selectedRole],
        user: res.user,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Kredensial tidak valid. Periksa kembali akun dan kata sandi Anda.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    setErrorMsg('');
    try {
      const fbUser = await signInWithFirebaseGoogle();
      if (!fbUser || !fbUser.emailVerified) {
        await signOutFirebase().catch(() => {});
        setErrorMsg('Akun Google belum terverifikasi. Gunakan akun Google aktif yang valid.');
        return;
      }

      const idToken = await fbUser.getIdToken();
      const res: LoginResponse = await loginStaffWithGoogle(selectedRole, idToken);
      if (!res || !res.user) {
        await signOutFirebase().catch(() => {});
        setErrorMsg('Autentikasi Google gagal. Email Anda belum terdaftar pada peran ini.');
        return;
      }

      void refreshCloudConnectionAndListeners();

      const staffAllowed = (res.allowedRoles || [selectedRole]).filter(
        (r): r is StaffRole => r === 'admin' || r === 'guru' || r === 'pengawas' || r === 'panitia'
      );

      onLoginSuccess({
        role: (res.role as StaffRole) || selectedRole,
        allowedRoles: staffAllowed.length > 0 ? staffAllowed : [selectedRole],
        user: res.user,
      });
    } catch (err: any) {
      await signOutFirebase().catch(() => {});
      setErrorMsg(
        err?.message ||
          'Login Google gagal. Pastikan email Google sudah didaftarkan oleh Administrator pada data akun staf.'
      );
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-between font-sans text-slate-800 antialiased">
      {/* Minimal Top Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center space-x-3 min-w-0">
            <img
              src={activeSchoolLogo}
              alt={schoolName}
              className="w-9 h-9 object-contain rounded-lg bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {schoolName}
              </div>
              <div className="text-xs text-slate-500 truncate">
                CBT SmartGuard • {examName}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenStudentPortal}
            className="inline-flex items-center space-x-2 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition cursor-pointer shrink-0"
          >
            <GraduationCap className="w-4 h-4" />
            <span>Portal Login Siswa</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Centered Login Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-5xl bg-white rounded-2xl border border-slate-200 shadow-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Panel: School Branding & Role Rules */}
          <div className="lg:col-span-5 bg-slate-900 text-white p-7 sm:p-9 flex flex-col justify-between space-y-8">
            <div className="space-y-6">
              <div className="flex items-center space-x-3.5">
                <img
                  src={activeSchoolLogo}
                  alt={schoolName}
                  className="w-14 h-14 object-contain rounded-xl bg-white p-1.5 shrink-0"
                />
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Sistem Ujian Terpusat
                  </p>
                  <h1 className="text-lg font-bold text-white leading-snug">
                    {schoolName}
                  </h1>
                </div>
              </div>

              <div className="border-t border-slate-800 pt-5 space-y-2">
                <h2 className="text-xl font-bold text-white tracking-tight">
                  Portal Masuk Staf & Panitia
                </h2>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Pilih peran akun Anda di panel login. Setiap peran memiliki aturan hak akses tersendiri sesuai tugas pelaksanaan asesmen.
                </p>
              </div>

              {/* Active Role Rule Box */}
              <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-4 space-y-3">
                <div className="flex items-center space-x-2.5">
                  <div className="w-8 h-8 rounded-lg bg-slate-700 flex items-center justify-center text-white shrink-0">
                    <ActiveRoleIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-white">
                      Aturan Akses: {meta.title}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {meta.subtitle}
                    </div>
                  </div>
                </div>

                <ul className="space-y-2 pt-1 border-t border-slate-700/80">
                  {meta.rules.map((rule, idx) => (
                    <li key={idx} className="flex items-start space-x-2 text-xs text-slate-300 leading-relaxed">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <div className="flex items-center space-x-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>Autentikasi Berbasis Peran (RBAC)</span>
              </div>
              <span className="font-mono text-[11px] text-slate-400">
                @2026byDan's
              </span>
            </div>
          </div>

          {/* Right Panel: Unified Role Switcher + Login Form */}
          <div className="lg:col-span-7 p-7 sm:p-10 flex flex-col justify-center space-y-6">
            <div className="space-y-1.5">
              <h3 className="text-xl font-bold text-slate-900 tracking-tight">
                Masuk ke Akun Staf CBT
              </h3>
              <p className="text-xs text-slate-600">
                Pilih peran Anda lalu masukkan identitas dan kata sandi yang terdaftar.
              </p>
            </div>

            {/* Unified Role Tabs */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Pilih Peran Login
              </label>
              <div className="grid grid-cols-3 gap-2 p-1.5 bg-slate-100 rounded-xl border border-slate-200">
                {(['admin', 'guru', 'pengawas'] as LoginTabRole[]).map(roleKey => {
                  const item = ROLE_META[roleKey];
                  const Icon = item.icon;
                  const isActive = selectedRole === roleKey;
                  return (
                    <button
                      key={roleKey}
                      type="button"
                      onClick={() => handleRoleChange(roleKey)}
                      className={`flex items-center justify-center space-x-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition cursor-pointer ${
                        isActive
                          ? `${item.accentBg} text-white shadow-xs`
                          : 'text-slate-700 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.shortTitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Login Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="staff-username"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {meta.usernameLabel}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
                  <input
                    id="staff-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    placeholder={meta.usernamePlaceholder}
                    className={`w-full pl-10 pr-4 py-2.5 text-sm rounded-xl border border-slate-300 bg-slate-50 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 ${meta.accentRing}`}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="staff-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Kata Sandi
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
                  <input
                    id="staff-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder={meta.passwordPlaceholder}
                    className={`w-full pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 bg-slate-50 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 ${meta.accentRing}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    className="absolute right-3 top-2.5 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start space-x-2.5 text-xs text-rose-800">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || googleLoading}
                className={`w-full py-3 px-4 rounded-xl text-sm font-bold text-white flex items-center justify-center space-x-2 transition shadow-sm cursor-pointer disabled:opacity-60 ${meta.accentBg} ${meta.accentHover}`}
              >
                {loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Memverifikasi Akun...</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>Masuk sebagai {meta.shortTitle}</span>
                  </>
                )}
              </button>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center text-[11px] uppercase font-semibold">
                  <span className="bg-white px-2.5 text-slate-400">
                    atau akses Full Online Cloud
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={loading || googleLoading}
                onClick={handleGoogleLogin}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-slate-800 bg-white hover:bg-slate-50 border-2 border-slate-300 flex items-center justify-center space-x-2 transition shadow-2xs cursor-pointer disabled:opacity-60"
              >
                {googleLoading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                    <span>Menghubungkan Akun Google Cloud...</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-4 h-4 text-blue-600" />
                    <span>Masuk Full Online dengan Google ({meta.shortTitle})</span>
                  </>
                )}
              </button>
              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                Login dengan Google langsung mengaktifkan sinkronisasi database 2-arah ke Cloud Firestore sesuai email terdaftar.
              </p>
            </form>

            {/* Student Portal Redirect Note */}
            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
              <div className="flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-slate-500 shrink-0" />
                <span>Peserta ujian masuk melalui portal khusus siswa.</span>
              </div>
              <button
                type="button"
                onClick={onOpenStudentPortal}
                className="text-blue-700 hover:text-blue-800 font-semibold hover:underline text-left sm:text-right cursor-pointer shrink-0"
              >
                Buka Login Siswa →
              </button>
            </div>
          </div>
        </div>
      </main>

      <footer className="bg-white border-t border-slate-200 text-slate-500 text-xs py-3.5 px-4 text-center">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            <strong className="text-slate-700">{schoolName}</strong> • CBT SmartGuard
          </span>
          <span>
            Gunakan akun sesuai peran: Administrator, Guru Mapel, atau Pengawas Ruang
          </span>
        </div>
      </footer>
    </div>
  );
};
