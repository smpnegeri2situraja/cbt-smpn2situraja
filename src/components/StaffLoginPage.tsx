import React, { useState, useEffect } from 'react';
import type { Session as SupabaseSession } from '@supabase/supabase-js';
import { SystemConfig } from '../types/cbt.ts';
import { loginUser, loginStaffWithGoogle, LoginResponse } from '../utils/api.ts';
import {
  consumeSupabaseOAuthUrlError,
  formatSupabaseAuthError,
  getCurrentSupabaseSession,
  getSupabaseAuthProvidersStatus,
  getSupabaseDomainDiagnostics,
  isSupabaseUserEmailVerified,
  signInWithSupabaseGoogle,
  signOutSupabase,
  subscribeSupabaseAuth,
} from '../supabase.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  pullAllCbtDataFromSupabase,
  resolveCurrentSupabaseStaffAccess,
} from '../utils/supabaseDb.ts';
import { refreshCloudConnectionAndListeners, pullAndMergeAuthorizedCloudData } from '../utils/cloudSync.ts';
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
    token?: string;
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
  const [selectedRole, setSelectedRole] = useState<LoginTabRole>('guru');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleProviderEnabled, setGoogleProviderEnabled] = useState<boolean | null>(null);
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
        token: res.token,
        user: res.user,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Kredensial tidak valid. Periksa kembali akun dan kata sandi Anda.');
    } finally {
      setLoading(false);
    }
  };

  const completeSupabaseStaffLogin = async (sbSession: SupabaseSession, targetRoleOverride?: LoginTabRole) => {
    const sbUser = sbSession?.user;
    if (!sbUser || !isSupabaseUserEmailVerified(sbUser)) {
      await signOutSupabase().catch(() => {});
      setErrorMsg('Akun Google Supabase belum terverifikasi. Gunakan akun Google aktif yang valid.');
      return;
    }

    const effectiveRole = targetRoleOverride || selectedRole;
    if (targetRoleOverride && targetRoleOverride !== selectedRole) {
      setSelectedRole(targetRoleOverride);
    }

    await pullAndMergeAuthorizedCloudData();
    const accessToken = sbSession.access_token;

    let res: LoginResponse | null = null;
    let backendError: any = null;
    try {
      res = await loginStaffWithGoogle(effectiveRole, accessToken);
    } catch (err) {
      backendError = err;
    }

    // Fallback direct Supabase role verification when running on stateless/cold serverless hosts
    if (!res || !res.user) {
      const access = await resolveCurrentSupabaseStaffAccess().catch(() => null);
      const emailLower = (sbUser.email || '').trim().toLowerCase();
      const displayName =
        (sbUser.user_metadata?.full_name as string | undefined) ||
        (sbUser.user_metadata?.name as string | undefined) ||
        emailLower;
      if (access?.authenticated) {
        if (effectiveRole === 'admin' && (access.isAdmin || emailLower === BOOTSTRAPPED_ADMIN_EMAIL)) {
          res = {
            success: true,
            role: 'admin',
            allowedRoles: ['admin', 'guru', 'pengawas'],
            user: {
              id: 'adm-1',
              name: displayName || 'Administrator CBT',
              username: 'admin',
              email: emailLower,
              role: 'admin',
            },
          };
        } else if (effectiveRole === 'guru' && (access.isTeacher || access.isPanitia || access.isAdmin)) {
          const pulled = await pullAllCbtDataFromSupabase().catch(() => null);
          const matchedTeacher = pulled?.data?.teachers?.find(
            t => (t.email || '').trim().toLowerCase() === emailLower
          );
          const isPanitia = Boolean(matchedTeacher?.isPanitia || access.isPanitia);
          res = {
            success: true,
            role: 'guru',
            allowedRoles: isPanitia ? ['guru', 'panitia', 'pengawas'] : ['guru'],
            user: matchedTeacher || {
              id: sbUser.id,
              nip: '-',
              name: displayName,
              subject: 'Umum',
              email: emailLower,
              status: 'Aktif',
              isPanitia,
            },
          };
        } else if (effectiveRole === 'pengawas' && (access.isProctor || access.isPanitia || access.isAdmin)) {
          const pulled = await pullAllCbtDataFromSupabase().catch(() => null);
          const matchedProctor = pulled?.data?.proctors?.find(
            p => (p.email || '').trim().toLowerCase() === emailLower
          );
          res = {
            success: true,
            role: 'pengawas',
            allowedRoles: ['pengawas'],
            user: matchedProctor || {
              id: sbUser.id,
              name: displayName,
              roomName: 'Semua Ruangan',
              code: 'ALL',
              email: emailLower,
              status: 'Bertugas',
            },
          };
        }
      }
    }

    if (!res || !res.user) {
      await signOutSupabase().catch(() => {});
      setErrorMsg(
        backendError?.message ||
          'Autentikasi Google gagal. Email Anda belum terdaftar pada peran ini.'
      );
      return;
    }

    void refreshCloudConnectionAndListeners();

    const staffAllowed = (res.allowedRoles || [effectiveRole]).filter(
      (r): r is StaffRole => r === 'admin' || r === 'guru' || r === 'pengawas' || r === 'panitia'
    );

    onLoginSuccess({
      role: (res.role as StaffRole) || effectiveRole,
      allowedRoles: staffAllowed.length > 0 ? staffAllowed : [effectiveRole],
      token: res.token || accessToken,
      user: res.user,
    });
  };

  useEffect(() => {
    let active = true;
    const urlError = consumeSupabaseOAuthUrlError();
    if (urlError) {
      setErrorMsg(urlError);
    }
    getSupabaseAuthProvidersStatus()
      .then(status => {
        if (active && status.checked) {
          setGoogleProviderEnabled(status.googleEnabled);
        }
      })
      .catch(() => {});

    const consumePendingOAuth = async (sbSession: SupabaseSession | null) => {
      if (!active || !sbSession) return;
      let pendingRole: LoginTabRole | undefined;
      try {
        const stored = window.sessionStorage.getItem('cbt_pending_oauth_role');
        if (stored === 'admin' || stored === 'guru' || stored === 'pengawas') {
          pendingRole = stored;
        }
        window.sessionStorage.removeItem('cbt_pending_oauth_role');
      } catch {}
      if (!pendingRole) return;
      setGoogleLoading(true);
      try {
        await completeSupabaseStaffLogin(sbSession, pendingRole);
      } catch (err) {
        if (active) {
          setErrorMsg(formatSupabaseAuthError(err));
        }
      } finally {
        if (active) setGoogleLoading(false);
      }
    };

    getCurrentSupabaseSession()
      .then(sess => {
        if (sess) void consumePendingOAuth(sess);
      })
      .catch(() => {});

    const unsub = subscribeSupabaseAuth((_u, sess) => {
      if (sess) void consumePendingOAuth(sess);
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    setErrorMsg('');
    try {
      const existingSession = await getCurrentSupabaseSession().catch(() => null);
      if (existingSession && isSupabaseUserEmailVerified(existingSession.user)) {
        await completeSupabaseStaffLogin(existingSession, selectedRole);
        return;
      }
      await signInWithSupabaseGoogle(selectedRole);
    } catch (err: any) {
      await signOutSupabase().catch(() => {});
      setErrorMsg(
        formatSupabaseAuthError(
          err,
          'Login Google gagal. Pastikan email Google sudah didaftarkan oleh Administrator pada data akun staf.'
        )
      );
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f8fb] flex flex-col justify-between text-slate-800 antialiased">
      {/* Compact Daylight Header */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 flex items-center">
        <div className="w-full max-w-5xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={activeSchoolLogo}
              alt={schoolName}
              className="w-8 h-8 object-contain rounded-lg bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 truncate">
                {schoolName}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                CBT SmartGuard · {examName}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenStudentPortal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <GraduationCap className="w-4 h-4" />
            <span>Portal Siswa</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Centered Login Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-5xl bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
          {/* Left Panel: Calm Daylight Info & Role Rules */}
          <div className="lg:col-span-5 bg-slate-50/90 border-b lg:border-b-0 lg:border-r border-slate-200 p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex items-center gap-3.5">
                <img
                  src={activeSchoolLogo}
                  alt={schoolName}
                  className="w-12 h-12 object-contain rounded-xl bg-white border border-slate-200 p-1 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
                    Sistem Asesmen Terpusat
                  </p>
                  <h1 className="text-base font-bold text-slate-900 leading-snug">
                    {schoolName}
                  </h1>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-5 space-y-2">
                <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                  Portal Staf &amp; Panitia
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Guru Mapel, Pengawas Ruang, Panitia, dan Siswa dapat mengakses portal masing-masing secara langsung sesuai jadwal tanpa menunggu Admin aktif.
                </p>
              </div>

              {/* Active Role Summary */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 border border-blue-100 flex items-center justify-center shrink-0">
                    <ActiveRoleIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      {meta.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {meta.subtitle}
                    </div>
                  </div>
                </div>

                <ul className="space-y-2 pt-2.5 border-t border-slate-100">
                  {meta.rules.map((rule, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs text-slate-600 leading-relaxed">
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <div className="flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span>Akses Berbasis Peran</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                TP {config?.academicYear || '2025/2026'}
              </span>
            </div>
          </div>

          {/* Right Panel: Unified Role Switcher + Login Form */}
          <div className="lg:col-span-7 p-6 sm:p-9 flex flex-col justify-center space-y-5">
            <div className="space-y-1">
              <h3 className="text-xl font-bold text-slate-900 tracking-tight">
                Masuk ke Akun Staf CBT
              </h3>
              <p className="text-xs text-slate-500">
                Pilih peran Anda lalu masukkan identitas dan kata sandi yang terdaftar.
              </p>
            </div>

            {/* Unified Segmented Role Tabs */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-2">
                Pilih Peran Login
              </label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
                {(['admin', 'guru', 'pengawas'] as LoginTabRole[]).map(roleKey => {
                  const item = ROLE_META[roleKey];
                  const Icon = item.icon;
                  const isActive = selectedRole === roleKey;
                  return (
                    <button
                      key={roleKey}
                      type="button"
                      onClick={() => handleRoleChange(roleKey)}
                      className={`flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-white text-blue-700 shadow-xs ring-1 ring-slate-200/80'
                          : 'text-slate-600 hover:text-slate-900'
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
                  <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="staff-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    placeholder={meta.usernamePlaceholder}
                    className="w-full min-h-[44px] pl-10 pr-4 py-2.5 text-sm rounded-xl border border-slate-300 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors"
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
                  <KeyRound className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="staff-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    placeholder={meta.passwordPlaceholder}
                    className="w-full min-h-[44px] pl-10 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 bg-slate-50/70 text-slate-900 focus:bg-white focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-800">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full min-h-[46px] py-2.5 px-4 rounded-xl text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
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
                <div className="relative flex justify-center text-[11px] font-medium">
                  <span className="bg-white px-2.5 text-slate-400">
                    atau akses dengan Google terdaftar
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={loading || googleLoading}
                onClick={handleGoogleLogin}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-xl text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {googleLoading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                    <span>Menghubungkan Akun Google...</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-4 h-4 text-blue-600" />
                    <span>Masuk dengan Google ({meta.shortTitle})</span>
                  </>
                )}
              </button>
              {googleProviderEnabled === false ? (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-relaxed text-center">
                  Login Google di Supabase belum diaktifkan (<b>Authentication → Providers → Google</b>). Silakan gunakan form identitas &amp; kata sandi di atas, atau{' '}
                  <a
                    href={getSupabaseDomainDiagnostics().supabaseDashboardProvidersUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline text-amber-950"
                  >
                    aktifkan Google OAuth ↗
                  </a>
                  .
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                  Login dengan Google langsung mengaktifkan sinkronisasi database 2-arah ke Supabase PostgreSQL sesuai email terdaftar.
                </p>
              )}
            </form>

            {/* Student Portal Redirect Note */}
            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
                <span>Peserta ujian masuk melalui portal khusus siswa.</span>
              </div>
              <button
                type="button"
                onClick={onOpenStudentPortal}
                className="text-blue-600 hover:text-blue-700 font-semibold hover:underline text-left sm:text-right cursor-pointer shrink-0 whitespace-nowrap"
              >
                Buka Login Siswa →
              </button>
            </div>
          </div>
        </div>
      </main>

      <footer className="bg-white border-t border-slate-200/90 text-slate-500 text-xs py-3.5 px-4 text-center">
        <div className="max-w-5xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            <strong className="text-slate-700">{schoolName}</strong> · CBT SmartGuard
          </span>
          <span className="text-slate-400">
            Administrator · Guru Mapel · Pengawas Ruang
          </span>
        </div>
      </footer>
    </div>
  );
};
