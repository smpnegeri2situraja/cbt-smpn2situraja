import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Teacher, Proctor, SystemConfig, ExamSchedule } from './types/cbt.ts';
import { fetchConfig, setStaffAuthToken } from './utils/api.ts';
import { Navbar } from './components/Navbar.tsx';
import { StaffLoginPage, StaffRole } from './components/StaffLoginPage.tsx';
import { DEFAULT_SCHOOL_LOGO } from './utils/defaultLogos.ts';
import { requestExamFullscreen } from './utils/antiCheat.ts';
import { startCloudSyncEngine } from './utils/cloudSync.ts';
import { Maximize, LogOut } from 'lucide-react';

const StudentPortal = lazy(() =>
  import('./components/StudentPortal.tsx').then(m => ({ default: m.StudentPortal }))
);
const ExamRunner = lazy(() =>
  import('./components/ExamRunner.tsx').then(m => ({ default: m.ExamRunner }))
);
const ProctorDashboard = lazy(() =>
  import('./components/ProctorDashboard.tsx').then(m => ({ default: m.ProctorDashboard }))
);
const TeacherPortal = lazy(() =>
  import('./components/TeacherPortal.tsx').then(m => ({ default: m.TeacherPortal }))
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard.tsx').then(m => ({ default: m.AdminDashboard }))
);
const DedicatedStudentPortal = lazy(() =>
  import('./components/DedicatedStudentPortal.tsx').then(m => ({ default: m.DedicatedStudentPortal }))
);

function WorkspaceLoader({ label = 'Menyiapkan ruang kerja...' }: { label?: string }) {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center px-4 text-slate-600 gap-3">
      <div className="w-9 h-9 border-[3px] border-blue-600/25 border-t-blue-600 rounded-full animate-spin" />
      <p className="text-xs font-medium tracking-wide text-slate-500">{label}</p>
    </div>
  );
}

interface StaffSessionState {
  authenticatedRole: StaffRole;
  allowedRoles: StaffRole[];
  token?: string;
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
      if (parsed.authenticatedRole === 'admin' && (typeof parsed.token !== 'string' || !parsed.token.trim())) {
        return null;
      }
      const token = typeof parsed.token === 'string' && parsed.token.trim() ? parsed.token.trim() : undefined;
      if (token) {
        setStaffAuthToken(token);
      }
      return {
        authenticatedRole: parsed.authenticatedRole,
        allowedRoles: sanitizedAllowed.length > 0 ? sanitizedAllowed : [parsed.authenticatedRole],
        token,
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
    token?: string;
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

    setStaffAuthToken(payload.token || null);
    const nextSession: StaffSessionState = {
      authenticatedRole: payload.role,
      allowedRoles,
      token: payload.token,
      user: payload.user,
    };
    setStaffSession(nextSession);
    setActiveStaffRole(payload.role);
    try {
      window.sessionStorage.setItem(STAFF_SESSION_STORAGE_KEY, JSON.stringify(nextSession));
    } catch {}
  };

  const handleStaffLogout = () => {
    setStaffAuthToken(null);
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
      <div className="min-h-screen bg-[#f6f8fb] flex flex-col items-center justify-center text-slate-700 gap-3 px-4">
        <div className="w-10 h-10 border-[3px] border-blue-600/25 border-t-blue-600 rounded-full animate-spin" />
        <p className="text-sm font-medium text-slate-600">
          Memuat CBT SmartGuard...
        </p>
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
        <Suspense fallback={<WorkspaceLoader label="Membuka Portal Siswa..." />}>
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
        </Suspense>
      );
    }

    if (activeExam) {
      return (
        <Suspense fallback={<WorkspaceLoader label="Memuat lembar soal..." />}>
          <ExamRunner
            student={studentUser}
            schedule={activeExam.schedule}
            questions={activeExam.questions}
            initialSession={activeExam.session}
            config={activeExam.config}
            onExit={() => setActiveExam(null)}
          />
        </Suspense>
      );
    }

    return (
      <div className="min-h-screen bg-[#f6f8fb] flex flex-col font-sans text-slate-800">
        <header className="sticky top-0 z-40 h-14 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={config?.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt="Logo Sekolah"
              className="w-8 h-8 object-contain rounded-lg bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold tracking-tight text-slate-900 truncate">
                {studentUser?.name || studentUser?.studentName}
              </div>
              <div className="text-[11px] text-slate-500 font-medium truncate">
                {studentUser?.classRoom || studentUser?.class || '-'} · NISN {studentUser?.nisn}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => requestExamFullscreen()}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              title="Aktifkan Layar Penuh"
            >
              <Maximize className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Layar Penuh</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStudentUser(null);
                setStudentSessionAuthenticated(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] bg-slate-100 hover:bg-rose-50 text-slate-700 hover:text-rose-700 rounded-xl text-xs font-semibold transition-colors border border-slate-200 hover:border-rose-200 cursor-pointer whitespace-nowrap"
              title="Keluar dari akun siswa"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </header>

        <main className="flex-1">
          <Suspense fallback={<WorkspaceLoader label="Memuat daftar ujian..." />}>
            {config && (
              <StudentPortal
                student={studentUser}
                config={config}
                onExamStarted={data => setActiveExam(data)}
              />
            )}
          </Suspense>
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
    <div className="min-h-screen bg-[#f6f8fb] text-slate-800 flex flex-col font-sans">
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

      <main className="flex-1">
        <Suspense fallback={<WorkspaceLoader />}>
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
        </Suspense>
      </main>

      <footer className="bg-white border-t border-slate-200/90 text-slate-500 text-xs py-3.5 px-4">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div>
            <span className="font-semibold text-slate-700">
              {config?.schoolName || 'SMP NEGERI 2 SITURAJA'}
            </span>{' '}
            · CBT SmartGuard
          </div>
          <div className="text-[11px] text-slate-400">
            TP {config?.academicYear || '2025/2026'}
          </div>
        </div>
      </footer>
    </div>
  );
}
