import React, { useState, useEffect } from 'react';
import { SystemConfig } from '../types/cbt.ts';
import { StaffRole } from './StaffLoginPage.tsx';
import { fetchServerTime } from '../utils/api.ts';
import { signInWithFirebaseGoogle } from '../firebase.ts';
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
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200 text-slate-800 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & School Identity */}
          <div className="flex items-center space-x-3">
            <img
              src={config?.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt={config?.schoolName || 'Logo Sekolah'}
              className="w-10 h-10 object-contain rounded-xl bg-white border border-slate-200 p-0.5 shadow-xs shrink-0"
            />
            <div>
              <div className="flex items-center space-x-2">
                <span className="font-bold text-lg tracking-tight text-slate-900">
                  CBT SmartGuard
                </span>
                <span className="text-[11px] font-semibold text-blue-700 hidden sm:inline">
                  • Sistem Ujian Terpadu
                </span>
              </div>
              <p className="text-xs text-slate-500 font-medium truncate max-w-[200px] sm:max-w-sm">
                {config?.schoolName || 'SMP NEGERI 2 SITURAJA'} •{' '}
                <span className="font-semibold text-purple-700">
                  {config?.activeExamName || `TP ${config?.academicYear || '2025/2026'}`}
                </span>
              </p>
            </div>
          </div>

          {/* Center: Realtime NTP Synchronized Server Clock */}
          <div className="hidden md:flex items-center space-x-2 bg-slate-50 border border-slate-200 px-3.5 py-1.5 rounded-lg text-xs font-mono text-slate-700 shadow-2xs">
            <Clock className="w-3.5 h-3.5 text-emerald-600" />
            <span className="text-slate-500">Waktu Server:</span>
            <span className="font-bold text-emerald-700">{serverTimeStr || '--:--:--'} WIB</span>
          </div>

          {/* Right Actions: Cloud Status, Student Portal Link, Role Switcher (Admin only) / Role Badge, User Profile & Logout */}
          <div className="flex items-center space-x-2 sm:space-x-3">
            {/* Full Online Cloud Firestore Indicator / Quick Connect */}
            {!cloudStatus.online ? (
              <span
                className="hidden sm:inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-300"
                title={`Perangkat sedang offline. Antrean tertunda: ${cloudStatus.pendingCount}`}
              >
                <CloudOff className="w-3.5 h-3.5 text-amber-600" />
                <span>Offline ({cloudStatus.pendingCount})</span>
              </span>
            ) : !cloudStatus.firebaseAuthenticated || cloudStatus.state === 'awaiting_auth' || cloudStatus.state === 'unauthorized' ? (
              <button
                type="button"
                disabled={connectingCloud}
                onClick={async () => {
                  setConnectingCloud(true);
                  try {
                    await signInWithFirebaseGoogle();
                    await refreshCloudConnectionAndListeners();
                  } catch {
                    // Notice shown inside workspace banner
                  } finally {
                    setConnectingCloud(false);
                  }
                }}
                className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-300 transition cursor-pointer disabled:opacity-60"
                title={
                  cloudStatus.state === 'unauthorized'
                    ? 'Email Google ini belum terdaftar sebagai Admin/Guru/Pengawas. Klik untuk ganti akun.'
                    : 'Aktifkan koneksi database Full Online Google Cloud Firestore'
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
                className="hidden sm:inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200"
                title={`Menyinkronkan data Full Online (${cloudStatus.firebaseEmail || ''})`}
              >
                <RefreshCw className="w-3.5 h-3.5 text-indigo-600 animate-spin" />
                <span className="hidden md:inline">Sinkron Cloud...</span>
              </span>
            ) : cloudStatus.state === 'error' ? (
              <button
                type="button"
                onClick={() => void refreshCloudConnectionAndListeners()}
                className="hidden sm:inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 cursor-pointer"
                title={cloudStatus.lastError || 'Terjadi kendala sinkronisasi Cloud. Klik untuk muat ulang.'}
              >
                <CloudOff className="w-3.5 h-3.5 text-rose-600" />
                <span className="hidden md:inline">Cloud Retry ({cloudStatus.pendingCount})</span>
              </button>
            ) : (
              <span
                className="hidden sm:inline-flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300"
                title={`Terhubung Full Online ke Firestore (${cloudStatus.firebaseEmail || 'Cloud'})`}
              >
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <Cloud className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden md:inline">
                  Full Online{cloudStatus.pendingCount > 0 ? ` (${cloudStatus.pendingCount})` : ''}
                </span>
              </span>
            )}

            {/* Quick Link Portal Siswa Button */}
            {(authenticatedRole === 'admin' || authenticatedRole === 'pengawas' || currentRole === 'panitia' || Boolean(currentUser?.isPanitia)) && (
              <button
                type="button"
                onClick={() => setStudentLinkModalOpen(true)}
                className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition shadow-2xs cursor-pointer active:scale-95"
                title="Dapatkan Link Khusus Portal Login Siswa (Langsung Fullscreen)"
              >
                <Link2 className="w-3.5 h-3.5 text-amber-700" />
                <span className="hidden sm:inline">Link Portal Siswa</span>
                <span className="sm:hidden">Siswa</span>
              </button>
            )}

            {/* Role Indicator / Admin Multi-Role Switcher */}
            {canSwitchRoles ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setRoleMenuOpen(!roleMenuOpen)}
                  className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg text-xs font-semibold text-white transition-all shadow-xs cursor-pointer ${roleLabels[currentRole].color} hover:brightness-105 active:scale-95`}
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
                    className="absolute right-0 mt-2 w-72 rounded-xl bg-white border border-slate-200 shadow-xl py-2 z-50 text-xs"
                    onClick={() => setRoleMenuOpen(false)}
                  >
                    <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider border-b border-slate-100">
                      {authenticatedRole === 'admin' ? 'Akses Multi-Role Administrator' : 'Akses Multi-Role Panitia Ujian'}
                    </div>
                    {allowedRoles.map(r => {
                      const RoleIcon = roleLabels[r].icon;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => onSelectRole(r)}
                          className={`w-full flex items-center space-x-2.5 px-3 py-2.5 text-left hover:bg-slate-50 transition cursor-pointer ${
                            currentRole === r ? 'text-purple-700 font-bold bg-purple-50/70' : 'text-slate-700'
                          }`}
                        >
                          <RoleIcon className="w-4 h-4 shrink-0" />
                          <div>
                            <div className="font-semibold">{roleLabels[r].label}</div>
                            <div className="text-[10px] text-slate-500 font-normal">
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
                className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg text-xs font-semibold text-white shadow-xs ${roleLabels[currentRole].color}`}
                title="Hak akses terkunci sesuai peran login"
              >
                <ActiveIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{roleLabels[currentRole].label}</span>
                <span className="sm:hidden">{currentRole.toUpperCase()}</span>
                <Lock className="w-3 h-3 opacity-80" />
              </div>
            )}

            {/* User display */}
            {currentUser && (
              <div className="hidden lg:flex flex-col text-right">
                <span className="text-xs font-semibold text-slate-800 truncate max-w-[160px]">
                  {currentUser.name || 'Pengguna'}
                </span>
                <span className="text-[10px] text-slate-500 truncate max-w-[160px]">
                  {authenticatedRole === 'admin' && currentRole !== 'admin'
                    ? `Login: Admin • Mode ${roleLabels[currentRole].label}`
                    : authenticatedRole === 'guru' && currentUser?.isPanitia
                    ? `Panitia Ujian • ${currentRole === 'guru' ? 'Semua Mapel' : roleLabels[currentRole].label}`
                    : currentUser.roomName || currentUser.subject || currentUser.email || 'Sistem CBT'}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onLogout}
              title="Keluar dari akun"
              className="flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-rose-700 hover:bg-rose-50 border border-slate-200 transition cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modal Link Khusus Portal Siswa (Fullscreen) */}
      {studentLinkModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-slate-200 shadow-2xl p-6 space-y-5 animate-in fade-in duration-200">
            <div className="flex items-start justify-between">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-xs">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    Link Khusus Portal Ujian Siswa
                  </h3>
                  <p className="text-xs text-slate-500 font-medium">
                    Tampilan mandiri langsung fullscreen untuk PC & Mobile tanpa menu admin
                  </p>
                </div>
              </div>
              <button
                onClick={() => setStudentLinkModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 text-lg p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Link Box */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700">
                Tautan Resmi untuk Siswa:
              </label>
              <div className="flex items-center space-x-2">
                <input
                  type="text"
                  readOnly
                  value={
                    typeof window !== 'undefined'
                      ? `${window.location.origin}/?portal=siswa`
                      : 'https://sekolah-cbt.com/?portal=siswa'
                  }
                  className="flex-1 bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono font-medium text-slate-800 select-all"
                />
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/?portal=siswa`;
                    navigator.clipboard.writeText(url);
                    setCopiedLink(true);
                    setTimeout(() => setCopiedLink(false), 2500);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer ${
                    copiedLink
                      ? 'bg-emerald-600 text-white'
                      : 'bg-blue-600 hover:bg-blue-700 text-white'
                  }`}
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-4 h-4" />
                      <span>Tersalin!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Salin</span>
                    </>
                  )}
                </button>
              </div>
              <div className="text-[11px] text-slate-500 flex items-center space-x-2">
                <span>Alternatif short URL:</span>
                <code className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono text-[10px]">
                  /siswa
                </code>
                <code className="bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono text-[10px]">
                  /portal-siswa
                </code>
              </div>
            </div>

            {/* Feature Highlights */}
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3.5 space-y-2 text-xs text-slate-700">
              <div className="font-bold text-blue-900 flex items-center space-x-1.5">
                <Maximize className="w-4 h-4 text-blue-600" />
                <span>Karakteristik Tampilan Portal Siswa:</span>
              </div>
              <ul className="space-y-1.5 list-disc list-inside text-[11px] text-slate-600">
                <li>
                  <b>Layar Penuh Langsung:</b> Tombol masuk langsung memicu mode fullscreen (F11) di PC atau layar penuh di HP.
                </li>
                <li>
                  <b>Bebas Distraksi:</b> Tidak menampilkan menu pengawas, guru, atau tombol demo peran administrator.
                </li>
                <li>
                  <b>Dukungan Mobile 100dvh:</b> Tampilan otomatis menyesuaikan viewport smartphone dan menyembunyikan address bar.
                </li>
                <li>
                  <b>Keamanan Anti-Curang:</b> Deteksi berpindah tab, screenshot, dan perekaman layar tetap aktif.
                </li>
              </ul>
            </div>

            {/* Actions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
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
                className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs flex items-center justify-center space-x-2 transition shadow-xs cursor-pointer"
              >
                <Maximize className="w-4 h-4" />
                <span>Uji di Halaman Ini</span>
              </button>

              <a
                href="/?portal=siswa"
                target="_blank"
                rel="noreferrer"
                className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs flex items-center justify-center space-x-2 transition border border-slate-300 text-center cursor-pointer"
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
