import React, { useState, useEffect } from 'react';
import { Teacher, Proctor, SystemConfig, ExamSchedule } from './types/cbt.ts';
import { fetchConfig } from './utils/api.ts';
import { Navbar } from './components/Navbar.tsx';
import { StudentPortal } from './components/StudentPortal.tsx';
import { ExamRunner } from './components/ExamRunner.tsx';
import { ProctorDashboard } from './components/ProctorDashboard.tsx';
import { TeacherPortal } from './components/TeacherPortal.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import { DedicatedStudentPortal } from './components/DedicatedStudentPortal.tsx';
import { StaffLoginPage, StaffRole } from './components/StaffLoginPage.tsx';
import { DEFAULT_SCHOOL_LOGO } from './utils/defaultLogos.ts';
import { requestExamFullscreen } from './utils/antiCheat.ts';
import { startCloudSyncEngine } from './utils/cloudSync.ts';
import { Maximize, LogOut } from 'lucide-react';

interface StaffSessionState {
  authenticatedRole: StaffRole;
  allowedRoles: StaffRole[];
  user: any;
}

const STAFF_SESSION_STORAGE_KEY = 'cbt_staff_session';

function loadSavedStaffSession(): StaffSessionState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STAFF_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      (parsed.authenticatedRole === 'admin' ||
        parsed.authenticatedRole === 'guru' ||
        parsed.authenticatedRole === 'pengawas') &&
      Array.isArray(parsed.allowedRoles) &&
      parsed.user
    ) {
      const sanitizedAllowed = (parsed.allowedRoles as StaffRole[]).filter(
        r =>
          (r === 'admin' && parsed.authenticatedRole === 'admin') ||
          r === 'guru' ||
          r === 'pengawas' ||
          (r === 'panitia' && (parsed.authenticatedRole === 'admin' || Boolean(parsed.user?.isPanitia)))
      );
      return {
        authenticatedRole: parsed.authenticatedRole,
        allowedRoles: sanitizedAllowed.length > 0 ? sanitizedAllowed : [parsed.authenticatedRole],
        user: parsed.user,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export default function App() {
  const checkIsStudentPortal = () => {
    if (typeof window === 'undefined') return false;
    const search = window.location.search.toLowerCase();
    const pathname = window.location.pathname.toLowerCase();
    const hash = window.location.hash.toLowerCase();
    return (
      search.includes('portal=siswa') ||
      search.includes('login=siswa') ||
      search.includes('role=siswa') ||
      search.includes('view=siswa') ||
      search.includes('mode=siswa') ||
      pathname.includes('/siswa') ||
      pathname.includes('/portal-siswa') ||
      pathname.includes('/login-siswa') ||
      hash.includes('siswa')
    );
  };

  const [isStudentPortalMode, setIsStudentPortalMode] = useState<boolean>(checkIsStudentPortal());
  const [studentSessionAuthenticated, setStudentSessionAuthenticated] = useState<boolean>(false);
  const [studentUser, setStudentUser] = useState<any>(null);

  const [staffSession, setStaffSession] = useState<StaffSessionState | null>(() =>
    loadSavedStaffSession()
  );
  const [activeStaffRole, setActiveStaffRole] = useState<StaffRole>(() => {
    const saved = loadSavedStaffSession();
    return saved?.authenticatedRole || 'admin';
  });

  const [config, setConfig] = useState<SystemConfig | null>(null);
  const [loading, setLoading] = useState(true);

  // Active exam session running on student view
  const [activeExam, setActiveExam] = useState<{
    session: any;
    schedule: ExamSchedule;
    questions: any[];
    config: SystemConfig;
  } | null>(null);

  // Dynamic Favicon Synchronization with Active School Logo
  useEffect(() => {
    const activeLogo = config?.schoolLogo || DEFAULT_SCHOOL_LOGO;
    const mimeMatch = activeLogo.match(/^data:(image\/[^;,]+)/i);
    const detectedMime = mimeMatch
      ? mimeMatch[1].toLowerCase()
      : activeLogo.startsWith('data:image/svg')
      ? 'image/svg+xml'
      : 'image/png';

    let favicon = document.getElementById('app-favicon') as HTMLLinkElement | null;
    if (!favicon) {
      favicon = document.createElement('link');
      favicon.id = 'app-favicon';
      favicon.rel = 'icon';
      document.head.appendChild(favicon);
    }
    favicon.type = detectedMime;
    favicon.href = activeLogo;

    let touchIcon = document.querySelector("link[rel='apple-touch-icon']") as HTMLLinkElement | null;
    if (!touchIcon) {
      touchIcon = document.createElement('link');
      touchIcon.rel = 'apple-touch-icon';
      document.head.appendChild(touchIcon);
    }
    touchIcon.href = activeLogo;
  }, [config?.schoolLogo]);

  // Start realtime online & offline-queued cloud synchronization engine
  useEffect(() => {
    const stopSync = startCloudSyncEngine();
    return () => stopSync();
  }, []);

  // Listen to configuration or logo updates from AdminDashboard or Cloud Firestore
  useEffect(() => {
    const handleConfigEvent = (e: any) => {
      if (e.detail) {
        setConfig(prev => (prev ? { ...prev, ...e.detail } : e.detail));
      } else {
        fetchConfig().then(setConfig).catch(() => {});
      }
    };
    const handleCloudUpdated = (e: any) => {
      const cols: string[] = Array.isArray(e?.detail?.collections) ? e.detail.collections : [];
      if (cols.length === 0 || cols.includes('cbt_configs') || cols.includes('config') || cols.includes('schoolProfile')) {
        fetchConfig().then(setConfig).catch(() => {});
      }
    };
    window.addEventListener('cbt_config_updated', handleConfigEvent);
    window.addEventListener('cbt_cloud_updated', handleCloudUpdated);
    return () => {
      window.removeEventListener('cbt_config_updated', handleConfigEvent);
      window.removeEventListener('cbt_cloud_updated', handleCloudUpdated);
    };
  }, []);

  // Listen for browser popstate or manual navigation
  useEffect(() => {
    const handlePopState = () => {
      setIsStudentPortalMode(checkIsStudentPortal());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleOpenStudentPortal = () => {
    setIsStudentPortalMode(true);
    setStudentUser(null);
    setStudentSessionAuthenticated(false);
    try {
      window.history.pushState({}, '', '/?portal=siswa');
    } catch {}
  };

  // Initial Boot (load config only — never auto-login demo accounts)
  useEffect(() => {
    async function init() {
      try {
        const isPortal = checkIsStudentPortal();
        const cfg = await fetchConfig();
        setConfig(cfg);

        if (isPortal) {
          setIsStudentPortalMode(true);
          setStudentUser(null);
          setStudentSessionAuthenticated(false);
        }
      } catch (err) {
        console.warn('Initialization warning:', err);
      } finally {
        setLoading(false);
      }
    }
    init();
  }, []);

  const handleStaffLoginSuccess = (payload: {
    role: StaffRole;
    allowedRoles: StaffRole[];
    user: any;
  }) => {
    const isPanitiaGuru =
      payload.role === 'guru' &&
      (Boolean(payload.user?.isPanitia) || payload.allowedRoles.includes('panitia'));

    const allowedRoles: StaffRole[] =
      payload.role === 'admin'
        ? ['admin', 'guru', 'pengawas']
        : isPanitiaGuru
        ? ['guru', 'panitia', 'pengawas']
        : [payload.role];

    const nextSession: StaffSessionState = {
      authenticatedRole: payload.role,
      allowedRoles,
      user: payload.user,
    };
    setStaffSession(nextSession);
    setActiveStaffRole(payload.role);
    try {
      window.sessionStorage.setItem(STAFF_SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    } catch {}
  };

  const handleStaffLogout = () => {
    setStaffSession(null);
    setActiveStaffRole('admin');
    try {
      window.sessionStorage.removeItem(STAFF_SESSION_STORAGE_KEY);
    } catch {}
  };

  // Strict RBAC Role Switching: Admin can switch Admin/Guru/Pengawas; Panitia-designated Guru can switch Guru/Panitia/Pengawas
  const handleSelectStaffRole = (role: StaffRole) => {
    if (!staffSession) return;
    const canSwitchAsAdmin = staffSession.authenticatedRole === 'admin';
    const canSwitchAsPanitia =
      staffSession.authenticatedRole === 'guru' &&
      Boolean(staffSession.user?.isPanitia) &&
      staffSession.allowedRoles.includes('panitia');
    if (!canSwitchAsAdmin && !canSwitchAsPanitia) return;
    if (role === 'admin' && !canSwitchAsAdmin) return;
    if (!staffSession.allowedRoles.includes(role)) return;
    setActiveStaffRole(role);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center text-slate-800 space-y-4">
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
        <div className="text-sm font-semibold tracking-wide text-slate-700">
          Memuat CBT SmartGuard & Database Ujian...
        </div>
      </div>
    );
  }

  // ==========================================
  // DEDICATED STUDENT PORTAL MODE (FULLSCREEN DIRECT LINK)
  // Activated by URL query ?portal=siswa or /siswa
  // ==========================================
  if (isStudentPortalMode) {
    if (!studentUser || !studentSessionAuthenticated) {
      return (
        <DedicatedStudentPortal
          config={config || ({} as any)}
          onLoginSuccess={std => {
            setStudentUser(std);
            setStudentSessionAuthenticated(true);
          }}
          onExitDedicatedPortal={() => {
            setIsStudentPortalMode(false);
            setStudentUser(null);
            setStudentSessionAuthenticated(false);
            try {
              window.history.replaceState({}, '', '/');
            } catch {}
          }}
        />
      );
    }

    if (activeExam) {
      return (
        <ExamRunner
          student={studentUser}
          schedule={activeExam.schedule}
          questions={activeExam.questions}
          initialSession={activeExam.session}
          config={activeExam.config}
          onExit={() => setActiveExam(null)}
        />
      );
    }

    return (
      <div className="min-h-screen min-h-[100dvh] bg-slate-50 flex flex-col font-sans">
        <header className="sticky top-0 z-40 bg-slate-900 text-white px-4 py-2.5 shadow-md flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center space-x-3">
            <img
              src={config?.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt="Logo Sekolah"
              className="w-9 h-9 object-contain rounded-xl bg-white border border-slate-700 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center space-x-2">
                <span className="font-extrabold text-xs tracking-wide text-white">
                  PORTAL UJIAN SISWA
                </span>
                <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-blue-600 text-white font-mono">
                  TERKUNCI
                </span>
              </div>
              <div className="text-[11px] text-slate-300 font-medium truncate max-w-[200px] sm:max-w-md">
                <b>{studentUser?.name || studentUser?.studentName}</b> • Kelas{' '}
                {studentUser?.classRoom || studentUser?.class || '-'} • NISN {studentUser?.nisn}
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              onClick={() => requestExamFullscreen()}
              className="flex items-center space-x-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition shadow-xs cursor-pointer active:scale-95"
              title="Kunci Layar Penuh (F11 / Mobile Fullscreen)"
            >
              <Maximize className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Layar Penuh (F11)</span>
            </button>

            <button
              onClick={() => {
                if (confirm('Keluar dari sesi ujian siswa ini?')) {
                  setStudentUser(null);
                  setStudentSessionAuthenticated(false);
                }
              }}
              className="flex items-center space-x-1 px-3 py-1.5 bg-slate-800 hover:bg-rose-900/70 text-slate-300 hover:text-white rounded-xl text-xs font-semibold transition border border-slate-700 cursor-pointer"
              title="Keluar dari akun siswa"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </header>

        <main className="flex-1">
          {config && (
            <StudentPortal
              student={studentUser}
              config={config}
              onExamStarted={data => setActiveExam(data)}
            />
          )}
        </main>
      </div>
    );
  }

  // ==========================================
  // UNIFIED STAFF LOGIN GATE (Admin, Guru Mapel, Pengawas Ruang)
  // ==========================================
  if (!staffSession) {
    return (
      <StaffLoginPage
        config={config}
        onLoginSuccess={handleStaffLoginSuccess}
        onOpenStudentPortal={handleOpenStudentPortal}
      />
    );
  }

  // Hard RBAC Resolution: Admin can switch Admin/Guru/Pengawas; Panitia Guru can switch Guru/Panitia/Pengawas; other roles locked
  const isPanitiaTeacher =
    staffSession.authenticatedRole === 'guru' &&
    Boolean(staffSession.user?.isPanitia) &&
    staffSession.allowedRoles.includes('panitia');

  const canSwitchWorkspace =
    staffSession.authenticatedRole === 'admin' || isPanitiaTeacher;

  const effectiveRole: StaffRole =
    canSwitchWorkspace &&
    staffSession.allowedRoles.includes(activeStaffRole) &&
    (activeStaffRole !== 'admin' || staffSession.authenticatedRole === 'admin')
      ? activeStaffRole
      : staffSession.authenticatedRole;

  const teacherProp: Teacher =
    staffSession.authenticatedRole === 'guru'
      ? staffSession.user
      : {
          id: staffSession.user?.id || 'adm-1',
          nip: 'ADMIN',
          name: staffSession.user?.name || 'Administrator CBT',
          subject: 'Semua Mata Pelajaran',
          email: staffSession.user?.email || 'admin@smpn2situraja.sch.id',
          status: 'Aktif',
        };

  const proctorProp: Proctor =
    staffSession.authenticatedRole === 'pengawas'
      ? staffSession.user
      : {
          id: staffSession.user?.id || (isPanitiaTeacher ? 'panitia-1' : 'adm-1'),
          name:
            staffSession.user?.name ||
            (isPanitiaTeacher ? 'Panitia Ujian' : 'Administrator CBT'),
          roomName: 'Semua Ruangan',
          code: isPanitiaTeacher ? 'PANITIA' : 'ADMIN',
          status: 'Bertugas',
        };

  return (
    <div
      className={`min-h-screen ${effectiveRole === 'guru' ? 'bg-white' : 'bg-slate-50'} text-slate-800 flex flex-col font-sans`}
    >
      <Navbar
        authenticatedRole={staffSession.authenticatedRole}
        allowedRoles={staffSession.allowedRoles}
        currentRole={effectiveRole}
        currentUser={staffSession.user}
        config={config}
        onSelectRole={handleSelectStaffRole}
        onLogout={handleStaffLogout}
        onOpenStudentPortal={handleOpenStudentPortal}
      />

      <main className={`flex-1 ${effectiveRole === 'guru' ? 'bg-white' : ''}`}>
        {effectiveRole === 'pengawas' && <ProctorDashboard proctor={proctorProp} />}

        {effectiveRole === 'guru' && (
          <TeacherPortal
            teacher={teacherProp}
            allowAllSubjects={staffSession.authenticatedRole === 'admin' || isPanitiaTeacher}
          />
        )}

        {effectiveRole === 'panitia' && isPanitiaTeacher && config && (
          <AdminDashboard
            initialConfig={config}
            restrictedTabs={['mapel', 'pengawas', 'ruang', 'siswa', 'jadwal']}
            panitiaUser={staffSession.user}
          />
        )}

        {effectiveRole === 'admin' && staffSession.authenticatedRole === 'admin' && config && (
          <AdminDashboard initialConfig={config} />
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 text-slate-600 text-xs py-4 px-4 text-center">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            <b className="text-slate-800">{config?.schoolName || 'SMP NEGERI 2 SITURAJA'}</b> •
            Sistem Ujian Online CBT Anti-Curang Terpusat
          </div>
          <div className="text-[11px] text-slate-500">
            Kapasitas 500+ Siswa • Fullscreen Lock • NTP Time Sync • RBAC Terverifikasi
          </div>
        </div>
      </footer>
    </div>
  );
}
