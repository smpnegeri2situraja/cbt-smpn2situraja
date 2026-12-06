import React, { useState, useEffect } from 'react';
import { SystemConfig } from '../types/cbt.ts';
import { StaffRole } from './StaffLoginPage.tsx';
import { fetchServerTime } from '../utils/api.ts';
import {
  formatSupabaseAuthError,
  getSupabaseDomainDiagnostics,
  signInWithSupabaseGoogle,
} from '../supabase.ts';
import {
  CloudSyncStatusSnapshot,
  getCloudSyncSnapshot,
  refreshCloudConnectionAndListeners,
  subscribeCloudSyncState,
} from '../utils/cloudSync.ts';
import { DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';
import {
  Clock,
  UserCheck,
  GraduationCap,
  Eye,
  Settings,
  LogOut,
  ExternalLink,
  Copy,
  Check,
  Maximize,
  Link2,
  ChevronDown,
  Lock,
  Cloud,
  CloudOff,
  RefreshCw,
  ClipboardList,
} from 'lucide-react';

interface NavbarProps {
  authenticatedRole: StaffRole;
  allowedRoles: StaffRole[];
  currentRole: StaffRole;
  currentUser: any;
  config: SystemConfig | null;
  onSelectRole: (role: StaffRole) => void;
  onLogout: () => void;
  isExamActive?: boolean;
  onOpenStudentPortal?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  authenticatedRole,
  allowedRoles,
  currentRole,
  currentUser,
  config,
  onSelectRole,
  onLogout,
  isExamActive = false,
  onOpenStudentPortal,
}) => {
  const [serverTimeStr, setServerTimeStr] = useState<string>('');
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const [studentLinkModalOpen, setStudentLinkModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatusSnapshot>(() => getCloudSyncSnapshot());
  const [connectingCloud, setConnectingCloud] = useState(false);
  const [cloudErrorBanner, setCloudErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeCloudSyncState(setCloudStatus);
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let offset = 0;
    fetchServerTime().then(res => {
      const serverMs = typeof res === 'number' ? res : res.serverTime;
      offset = serverMs - Date.now();
    });

    const timer = setInterval(() => {
      const now = new Date(Date.now() + offset);
      setServerTimeStr(
        now.toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  if (isExamActive) {
    return null;
  }

  const roleLabels: Record<StaffRole, { label: string; icon: any; color: string }> = {
    pengawas: { label: 'Pengawas Ruangan', icon: Eye, color: 'bg-emerald-600' },
    guru: { label: 'Guru Mata Pelajaran', icon: UserCheck, color: 'bg-indigo-600' },
    panitia: { label: 'Panitia Ujian', icon: ClipboardList, color: 'bg-teal-600' },
    admin: { label: 'Administrator CBT', icon: Settings, color: 'bg-purple-600' },
  };

  const ActiveIcon = roleLabels[currentRole].icon;
  const canSwitchRoles =
    allowedRoles.length > 1 &&
    (authenticatedRole === 'admin' ||
      (authenticatedRole === 'guru' && Boolean(currentUser?.isPanitia)));

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200 text-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-3 h-14">
          {/* Logo & School Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={config?.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt={config?.schoolName || 'Logo Sekolah'}
              className="w-8 h-8 object-contain rounded-lg bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-bold text-sm tracking-tight text-slate-900 truncate">
                {config?.schoolName || 'SMP NEGERI 2 SITURAJA'}
              </div>
              <p className="text-[11px] text-slate-500 font-medium truncate max-w-[200px] sm:max-w-xs">
                CBT SmartGuard · {config?.activeExamName || `TP ${config?.academicYear || '2025/2026'}`}
              </p>
            </div>
          </div>

          {/* Center: Synchronized Server Clock */}
          <div className="hidden lg:flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap shrink-0">
            <Clock className="w-3.5 h-3.5 text-emerald-600" />
            <span>{serverTimeStr || '--:--:--'} WIB</span>
          </div>

          {/* Right Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Cloud Sync Indicator / Connect */}
            {!cloudStatus.online ? (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-xl text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap"
                title={`Perangkat sedang offline. Antrean tertunda: ${cloudStatus.pendingCount}`}
              >
                <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                <span className="tabular-nums">Offline ({cloudStatus.pendingCount})</span>
              </span>
            ) : !cloudStatus.supabaseAuthenticated || cloudStatus.state === 'awaiting_auth' || cloudStatus.state === 'unauthorized' ? (
              <button
                type="button"
                disabled={connectingCloud}
                onClick={async () => {
                  setConnectingCloud(true);
                  setCloudErrorBanner(null);
                  try {
                    await signInWithSupabaseGoogle();
                    await refreshCloudConnectionAndListeners();
                  } catch (err) {
                    setCloudErrorBanner(formatSupabaseAuthError(err));
                  } finally {
                    setConnectingCloud(false);
                  }
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-xl text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                title={
                  cloudStatus.state === 'unauthorized'
                    ? 'Email akun ini belum terdaftar sebagai Admin/Guru/Pengawas. Klik untuk ganti akun.'
                    : 'Aktifkan koneksi database Full Online Supabase PostgreSQL'
                }
              >
                <Cloud className="w-3.5 h-3.5 text-blue-600" />
                <span className="hidden md:inline">
                  {connectingCloud
                    ? 'Menghubungkan...'
                    : cloudStatus.state === 'unauthorized'
                    ? 'Ganti Akun Cloud'
                    : 'Hubungkan Cloud'}
                </span>
              </button>
            ) : cloudStatus.state === 'syncing' ? (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-xl text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 whitespace-nowrap"
                title={`Menyinkronkan data Full Online (${cloudStatus.supabaseEmail || ''})`}
              >
                <RefreshCw className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                <span className="hidden md:inline">Sinkron</span>
              </span>
            ) : cloudStatus.state === 'error' ? (
              <button
                type="button"
                onClick={() => void refreshCloudConnectionAndListeners()}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-xl text-[11px] font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 cursor-pointer whitespace-nowrap"
                title={cloudStatus.lastError || 'Terjadi kendala sinkronisasi Cloud. Klik untuk muat ulang.'}
              >
                <CloudOff className="w-3.5 h-3.5 text-rose-600" />
                <span className="hidden md:inline">Retry ({cloudStatus.pendingCount})</span>
              </button>
            ) : (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-xl text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
                title={`Terhubung Full Online ke Supabase (${cloudStatus.supabaseEmail || 'Cloud'})`}
              >
                <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden md:inline">
                  Cloud Aktif{cloudStatus.pendingCount > 0 ? ` (${cloudStatus.pendingCount})` : ''}
                </span>
              </span>
            )}

            {/* Quick Link Portal Siswa Button */}
            {(authenticatedRole === 'admin' || authenticatedRole === 'pengawas' || currentRole === 'panitia' || Boolean(currentUser?.isPanitia)) && (
              <button
                type="button"
                onClick={() => setStudentLinkModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                title="Dapatkan Link Khusus Portal Login Siswa"
              >
                <Link2 className="w-3.5 h-3.5 text-slate-500" />
                <span className="hidden sm:inline">Portal Siswa</span>
              </button>
            )}

            {/* Role Indicator / Multi-Role Switcher */}
            {canSwitchRoles ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setRoleMenuOpen(!roleMenuOpen)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-semibold text-white transition-all cursor-pointer whitespace-nowrap ${roleLabels[currentRole].color} hover:brightness-105`}
                  title={
                    authenticatedRole === 'admin'
                      ? 'Admin dapat mengakses peran Guru Mapel & Pengawas Ruang'
                      : 'Panitia dapat mengakses Portal Guru (seluruh mapel), Panel Panitia, & Pengawas Ruangan'
                  }
                >
                  <ActiveIcon className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">{roleLabels[currentRole].label}</span>
                  <span className="sm:hidden">{currentRole.toUpperCase()}</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-90" />
                </button>

                {roleMenuOpen && (
                  <div
                    className="absolute right-0 mt-2 w-72 rounded-2xl bg-white border border-slate-200 shadow-lg py-1.5 z-50 text-xs"
                    onClick={() => setRoleMenuOpen(false)}
                  >
                    <div className="px-3.5 py-2 text-[11px] font-semibold text-slate-500 border-b border-slate-100">
                      {authenticatedRole === 'admin' ? 'Pindah Ruang Kerja Admin' : 'Pindah Ruang Kerja Panitia'}
                    </div>
                    {allowedRoles.map(r => {
                      const RoleIcon = roleLabels[r].icon;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => onSelectRole(r)}
                          className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors cursor-pointer ${
                            currentRole === r ? 'text-blue-700 font-semibold bg-blue-50/70' : 'text-slate-700'
                          }`}
                        >
                          <RoleIcon className="w-4 h-4 shrink-0" />
                          <div>
                            <div className="font-semibold">{roleLabels[r].label}</div>
                            <div className="text-[11px] text-slate-500 font-normal">
                              {r === 'admin' && 'Kelola data siswa, jadwal & sistem'}
                              {r === 'panitia' && 'Kelola mapel, pengawas, ruang, siswa & jadwal'}
                              {r === 'guru' &&
                                (authenticatedRole === 'admin' || currentUser?.isPanitia
                                  ? 'Portal bank soal (seluruh mapel), koreksi & nilai'
                                  : 'Akses portal bank soal, koreksi & nilai')}
                              {r === 'pengawas' && 'Akses monitoring ruangan & buka kunci'}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div
                className={`flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-semibold text-white whitespace-nowrap ${roleLabels[currentRole].color}`}
                title="Hak akses sesuai peran login"
              >
                <ActiveIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{roleLabels[currentRole].label}</span>
                <span className="sm:hidden">{currentRole.toUpperCase()}</span>
              </div>
            )}

            {/* User display */}
            {currentUser && (
              <div className="hidden xl:flex flex-col text-right">
                <span className="text-xs font-semibold text-slate-800 truncate max-w-[140px]">
                  {currentUser.name || 'Pengguna'}
                </span>
                <span className="text-[10px] text-slate-500 truncate max-w-[140px]">
                  {authenticatedRole === 'admin' && currentRole !== 'admin'
                    ? `Mode ${roleLabels[currentRole].label}`
                    : authenticatedRole === 'guru' && currentUser?.isPanitia
                    ? `Panitia Ujian`
                    : currentUser.roomName || currentUser.subject || currentUser.email || 'CBT'}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onLogout}
              title="Keluar dari akun"
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-semibold text-slate-700 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 transition-colors cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </div>

      {cloudErrorBanner && (
        <div className="bg-amber-50 border-t border-amber-200 px-4 py-2 text-xs text-amber-950">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium leading-snug">{cloudErrorBanner}</span>
            <div className="flex items-center gap-2 shrink-0">
              {cloudErrorBanner.toLowerCase().includes('google oauth') && (
                <a
                  href={getSupabaseDomainDiagnostics().supabaseDashboardProvidersUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-2.5 py-1 rounded-lg bg-amber-200/70 hover:bg-amber-200 text-amber-950 font-semibold text-[11px]"
                >
                  Buka Providers ↗
                </a>
              )}
              <button
                type="button"
                onClick={() => setCloudErrorBanner(null)}
                className="px-2 py-0.5 rounded-lg hover:bg-amber-200/60 text-amber-800 font-semibold cursor-pointer"
                aria-label="Tutup pemberitahuan"
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Link Khusus Portal Siswa (Fullscreen) */}
      {studentLinkModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full border border-slate-200 shadow-xl p-6 space-y-5">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 border border-blue-100 flex items-center justify-center">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Link Khusus Portal Ujian Siswa
                  </h3>
                  <p className="text-xs text-slate-500">
                    Tampilan mandiri fokus ujian untuk PC &amp; ponsel tanpa menu admin
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setStudentLinkModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-base p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
                aria-label="Tutup"
              >
                ✕
              </button>
            </div>

            {/* Link Box */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-700">
                Tautan Resmi untuk Siswa
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/?portal=siswa`
                      : 'https://sekolah-cbt.com/?portal=siswa'
                  }
                  className="flex-1 min-h-[40px] bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-medium text-slate-800 select-all"
                />
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/?portal=siswa`;
                    navigator.clipboard.writeText(url);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2500);
                  }}
                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    copiedLink
                      ? 'bg-emerald-600 text-white'
                      : 'bg-blue-600 hover:bg-blue-700 text-white'
                  }`}
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Salin</span>
                    </>
                  )}
                </button>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center gap-2">
                <span>Alternatif URL singkat:</span>
                <code className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono text-[10px]">
                  /siswa
                </code>
                <code className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono text-[10px]">
                  /portal-siswa
                </code>
              </div>
            </div>

            {/* Feature Highlights */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2 text-xs text-slate-700">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Maximize className="w-4 h-4 text-blue-600" />
                <span>Karakteristik Portal Siswa</span>
              </div>
              <ul className="space-y-1 list-disc list-inside text-[11px] text-slate-600">
                <li>Layar penuh otomatis saat peserta memulai ujian pada perangkat PC.</li>
                <li>Bebas menu admin, pengawas, atau tautan demo agar siswa fokus.</li>
                <li>Tampilan ringan &amp; responsif untuk smartphone maupun komputer.</li>
                <li>Deteksi pindah tab &amp; keluar layar penuh tetap aktif.</li>
              </ul>
            </div>

            {/* Actions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setStudentLinkModalOpen(false);
                  if (onOpenStudentPortal) {
                    onOpenStudentPortal();
                  } else {
                    window.location.href = '/?portal=siswa';
                  }
                }}
                className="w-full min-h-[42px] py-2 px-4 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Maximize className="w-4 h-4" />
                <span>Buka di Halaman Ini</span>
              </button>

              <a
                href="/?portal=siswa"
                target="_blank"
                rel="noreferrer"
                className="w-full min-h-[42px] py-2 px-4 bg-slate-100 hover:bg-slate-200/80 text-slate-800 font-semibold rounded-xl text-xs flex items-center justify-center gap-2 transition-colors border border-slate-200 text-center cursor-pointer"
              >
                <ExternalLink className="w-4 h-4 text-slate-600" />
                <span>Buka di Tab Baru ↗</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
