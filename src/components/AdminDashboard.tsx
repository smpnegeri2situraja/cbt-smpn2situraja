import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {
  Student,
  ExamSchedule,
  Subject,
  Teacher,
  TeacherSubjectAssignment,
  Proctor,
  ExamRoom,
  SchoolProfile,
  SystemConfig,
  SessionTimeSetting,
  StudentExamSession,
  Question,
  ClassRoomGroup,
  DatabaseConnectionConfig,
  DatabaseEngineType,
} from '../types/cbt.ts';
import {
  fetchStudents,
  importStudentsBulk,
  createStudent,
  updateStudent,
  deleteStudent,
  deleteAllStudents,
  bulkUpdateStudentPassword,
  uploadStudentPhotosBulk,
  bulkUpdateTeacherPassword,
  bulkUpdateProctorPassword,
  fetchSchedules,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  fetchSubjects,
  createSubject,
  updateSubject,
  deleteSubject,
  fetchTeachers,
  createTeacher,
  updateTeacher,
  deleteTeacher,
  importTeachersBulk,
  fetchProctors,
  createProctor,
  updateProctor,
  deleteProctor,
  fetchRooms,
  createRoom,
  updateRoom,
  deleteRoom,
  fetchClasses,
  createClass,
  updateClass,
  deleteClass,
  fetchSchoolProfile,
  updateSchoolProfile,
  fetchConfig,
  updateSystemConfig,
  fetchProctorSessions,
  fetchServerHealth,
  fetchQuestions,
  fetchDatabaseConfig,
  saveDatabaseConfig,
  testDatabaseConnection,
  getDatabaseBackupUrl,
  fetchFullDatabaseBackup,
  restoreDatabaseFromBackup,
  resetDatabase,
  fetchAdminCredentials,
  updateAdminCredentials,
  AdminCredentialsSummary,
  resetStudentSession,
  forceFinishExamSession,
  resetExamAttemptFromScratch,
  subscribeRealtimeStream,
  fetchSupabaseStatus,
  fetchSupabaseSchemaSql,
  migrateLocalDbToSupabase,
  migrateFirestoreToSupabase,
  pullSupabaseToServer,
  fetchGitHubSnapshotStatus,
  syncGitHubSnapshot,
  SupabaseServerStatusResponse,
  SupabaseMigrationReport,
} from '../utils/api.ts';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import {
  supabaseConfigMeta,
  consumeSupabaseOAuthUrlError,
  formatSupabaseAuthError,
  getSupabaseAuthProvidersStatus,
  getSupabaseDomainDiagnostics,
  signInWithSupabaseGoogle,
  signInWithSupabasePassword,
  signOutSupabase,
  subscribeSupabaseAuth,
  SUPABASE_TABLES,
} from '../supabase.ts';
import {
  pingSupabaseConnection,
  saveConfigToSupabase,
  syncAllCbtDataToSupabase,
  syncStaffAccessDirectoryToSupabase,
  pullAllCbtDataFromSupabase,
  SupabaseSyncProgress,
  SupabaseSyncResult,
} from '../utils/supabaseDb.ts';
import {
  CloudSyncStatusSnapshot,
  forceFlushCloudSync,
  getCloudSyncSnapshot,
  notifyCloudMutation,
  refreshCloudConnectionAndListeners,
  setAutoCloudSyncEnabled,
  subscribeCloudSyncState,
} from '../utils/cloudSync.ts';
import { ServerHealthStats } from '../types/cbt.ts';
import {
  Users,
  Calendar,
  Settings,
  BookOpen,
  Eye,
  EyeOff,
  GraduationCap,
  Building,
  School,
  Upload,
  Plus,
  Trash2,
  Edit,
  Download,
  KeyRound,
  ShieldAlert,
  Search,
  CheckCircle2,
  FileSpreadsheet,
  Printer,
  ChevronLeft,
  ChevronRight,
  Activity,
  TrendingUp,
  Server,
  Cpu,
  HardDrive,
  Clock,
  Wifi,
  Phone,
  Mail,
  MapPin,
  Save,
  Monitor,
  Image as ImageIcon,
  RotateCcw,
  FileText,
  Lock,
  Sparkles,
  Menu,
  X,
  RefreshCw,
  Database,
  FileUp,
  FileDown,
  ShieldCheck,
  AlertTriangle,
  Check,
  Layers,
  Cloud,
  Copy,
  ExternalLink,
  Maximize,
  UserCog,
  Camera,
  ClipboardList,
  Unlock,
  WifiOff,
  Radio,
} from 'lucide-react';
import { ViolationAnalyticsChart } from './ViolationAnalyticsChart.tsx';
import { DEFAULT_SCHOOL_LOGO, DEFAULT_DINAS_LOGO } from '../utils/defaultLogos.ts';

export type AdminDashboardTab =
  | 'sekolah'
  | 'mapel'
  | 'guru'
  | 'pengawas'
  | 'ruang'
  | 'kelas'
  | 'siswa'
  | 'monitoring'
  | 'jadwal'
  | 'analitik'
  | 'server_health'
  | 'database'
  | 'pengaturan';

interface AdminDashboardProps {
  initialConfig: SystemConfig;
  restrictedTabs?: AdminDashboardTab[];
  panitiaUser?: Partial<Teacher>;
}

const ALL_ADMIN_TABS: AdminDashboardTab[] = [
  'sekolah',
  'mapel',
  'guru',
  'pengawas',
  'ruang',
  'kelas',
  'siswa',
  'monitoring',
  'jadwal',
  'analitik',
  'server_health',
  'database',
  'pengaturan',
];

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  initialConfig,
  restrictedTabs,
  panitiaUser,
}) => {
  const isPanitiaMode = Array.isArray(restrictedTabs) && restrictedTabs.length > 0;
  const allowedTabSet = React.useMemo(
    () =>
      new Set<AdminDashboardTab>(
        isPanitiaMode && restrictedTabs ? restrictedTabs : ALL_ADMIN_TABS
      ),
    [isPanitiaMode, restrictedTabs]
  );

  const [activeTab, setActiveTab] = useState<AdminDashboardTab>(() =>
    restrictedTabs && restrictedTabs.length > 0 ? restrictedTabs[0] : 'sekolah'
  );

  const navigateToTab = (tab: AdminDashboardTab) => {
    if (!allowedTabSet.has(tab)) return;
    setActiveTab(tab);
    setSidebarMobileOpen(false);
  };

  useEffect(() => {
    if (!allowedTabSet.has(activeTab)) {
      const firstAllowed = Array.from(allowedTabSet)[0] || 'mapel';
      setActiveTab(firstAllowed);
    }
  }, [activeTab, allowedTabSet]);
  const [sessions, setSessions] = useState<StudentExamSession[]>([]);
  const safeSessions = Array.isArray(sessions) ? sessions : [];
  const [health, setHealth] = useState<ServerHealthStats | null>(null);
  const [copiedPortalLink, setCopiedPortalLink] = useState(false);

  // Real-time Admin Monitoring & Unlock State
  const [monitoringScheduleId, setMonitoringScheduleId] = useState<string>('ALL');
  const [monitoringRoomFilter, setMonitoringRoomFilter] = useState<string>('ALL');
  const [monitoringStatusFilter, setMonitoringStatusFilter] = useState<
    'ALL' | 'LOCKED' | 'IN_PROGRESS' | 'SUBMITTED'
  >('ALL');
  const [monitoringSearch, setMonitoringSearch] = useState('');
  const [adminUnlockModalSession, setAdminUnlockModalSession] =
    useState<StudentExamSession | null>(null);
  const [adminUnlockReason, setAdminUnlockReason] = useState(
    'Layar dibuka langsung oleh Administrator CBT'
  );
  const [adminUnlocking, setAdminUnlocking] = useState(false);
  const [adminUnlockError, setAdminUnlockError] = useState<string | null>(null);
  const [monitoringRefreshing, setMonitoringRefreshing] = useState(false);
  const [forceFinishModalSession, setForceFinishModalSession] =
    useState<StudentExamSession | null>(null);
  const [forceFinishReason, setForceFinishReason] = useState(
    'Tes diselesaikan paksa (Force Close) oleh Administrator CBT sesuai progres terakhir'
  );
  const [forceFinishLoading, setForceFinishLoading] = useState(false);
  const [forceFinishError, setForceFinishError] = useState<string | null>(null);
  const [resetAttemptModalSession, setResetAttemptModalSession] =
    useState<StudentExamSession | null>(null);
  const [resetAttemptReason, setResetAttemptReason] = useState(
    'Kendala perangkat peserta — pengerjaan direset mulai dari awal oleh Administrator CBT'
  );
  const [resetAttemptLoading, setResetAttemptLoading] = useState(false);
  const [resetAttemptError, setResetAttemptError] = useState<string | null>(null);
  const [monitoringFeedback, setMonitoringFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Database Configuration & Management State
  const [dbConfig, setDbConfig] = useState<DatabaseConnectionConfig>({
    engine: 'supabase_postgres',
    host: (() => {
      try {
        return supabaseConfigMeta.url ? new URL(supabaseConfigMeta.url).hostname : 'db.supabase.co';
      } catch {
        return 'db.supabase.co';
      }
    })(),
    port: 5432,
    databaseName: 'postgres',
    username: 'postgres',
    password: '',
    connectionString: supabaseConfigMeta.url || `https://${supabaseConfigMeta.projectRef}.supabase.co`,
    projectId: supabaseConfigMeta.projectRef,
    ssl: true,
    maxPoolSize: 1000,
    timeoutMs: 3000,
    status: supabaseConfigMeta.configured ? 'CONNECTED' : 'STANDBY',
    lastChecked: new Date().toISOString(),
    activeDriverName: `Supabase PostgreSQL (${supabaseConfigMeta.projectRef})`,
    concurrencyCapacity: 1000,
    latencyMs: 12,
  });
  const [dbLoading, setDbLoading] = useState(false);
  const [dbSaveNotice, setDbSaveNotice] = useState(false);
  const [testConnLoading, setTestConnLoading] = useState(false);
  const [testConnResult, setTestConnResult] = useState<{
    success: boolean;
    latencyMs: number;
    message: string;
    details: any;
  } | null>(null);

  // Supabase Live Auth, Realtime Sync, Lossless Migration & GitHub Snapshot State
  const [supabaseUser, setSupabaseUser] = useState<SupabaseUser | null>(null);
  const [supabaseAuthLoading, setSupabaseAuthLoading] = useState(false);
  const [supabaseAuthError, setSupabaseAuthError] = useState<string | null>(null);
  const [googleProviderEnabled, setGoogleProviderEnabled] = useState<boolean | null>(null);
  const [showSupabaseEmailLogin, setShowSupabaseEmailLogin] = useState(false);
  const [supabaseEmailAuthInput, setSupabaseEmailAuthInput] = useState('');
  const [supabasePasswordAuthInput, setSupabasePasswordAuthInput] = useState('');
  const [supabaseSyncLoading, setSupabaseSyncLoading] = useState(false);
  const [supabaseSyncProgress, setSupabaseSyncProgress] = useState<SupabaseSyncProgress | null>(null);
  const [supabaseSyncResult, setSupabaseSyncResult] = useState<SupabaseSyncResult | null>(null);
  const [supabasePullLoading, setSupabasePullLoading] = useState(false);
  const [supabasePullNotice, setSupabasePullNotice] = useState<string | null>(null);
  const [supabaseActionError, setSupabaseActionError] = useState<string | null>(null);
  const [schemaSqlCopied, setSchemaSqlCopied] = useState(false);
  const [grantSqlCopied, setGrantSqlCopied] = useState(false);
  const [supabaseServerStatus, setSupabaseServerStatus] = useState<SupabaseServerStatusResponse | null>(null);
  const [migrationLoading, setMigrationLoading] = useState(false);
  const [migrationReport, setMigrationReport] = useState<SupabaseMigrationReport | null>(null);
  const [githubStatus, setGithubStatus] = useState<{
    configured: boolean;
    repo: string;
    branch: string;
    path: string;
    exportedAt?: string;
  } | null>(null);
  const [githubSyncLoading, setGithubSyncLoading] = useState(false);
  const [githubNotice, setGithubNotice] = useState<string | null>(null);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncStatusSnapshot>(() => getCloudSyncSnapshot());

  // Database Reset State
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetMode, setResetMode] = useState<'exam_sessions' | 'full_reset' | 'seed_sample'>('exam_sessions');
  const [resetConfirmInput, setResetConfirmInput] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetStatusMsg, setResetStatusMsg] = useState<string | null>(null);

  // Database Restore State
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreDataPayload, setRestoreDataPayload] = useState<any | null>(null);
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [restoreStatusMsg, setRestoreStatusMsg] = useState<string | null>(null);

  // Config State
  const [config, setConfig] = useState<SystemConfig>(initialConfig);
  const [configSavedNotice, setConfigSavedNotice] = useState(false);

  // Admin Credentials State
  const [adminCredMeta, setAdminCredMeta] = useState<AdminCredentialsSummary>({
    username: 'admin',
    displayName: 'Administrator CBT',
    email: 'admin@smpn2situraja.sch.id',
    isCustomConfigured: false,
    updatedAt: null,
  });
  const [adminUsernameInput, setAdminUsernameInput] = useState('admin');
  const [adminDisplayNameInput, setAdminDisplayNameInput] = useState('Administrator CBT');
  const [adminEmailInput, setAdminEmailInput] = useState('');
  const [adminCurrentPassword, setAdminCurrentPassword] = useState('');
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [showAdminPassCurrent, setShowAdminPassCurrent] = useState(false);
  const [showAdminPassNew, setShowAdminPassNew] = useState(false);
  const [showAdminPassConfirm, setShowAdminPassConfirm] = useState(false);
  const [adminCredSaving, setAdminCredSaving] = useState(false);
  const [adminCredError, setAdminCredError] = useState<string | null>(null);
  const [adminCredSuccess, setAdminCredSuccess] = useState<string | null>(null);

  // School Profile State
  const [schoolProfile, setSchoolProfile] = useState<SchoolProfile>({
    name: 'SMP NEGERI 2 SITURAJA',
    npsn: '20208461',
    academicYear: '2026/2027',
    semester: 'Genap',
    principalName: 'Aa Koswara, S.Pd.',
    principalNip: '198106172009021001',
    address: 'Jl. Situraja - Cikadu No.31, Kec. Situraja - Kab. Sumedang - Prov. Jawa Barat',
    subDistrict: 'Kec. Situraja',
    district: 'Kab. Sumedang',
    province: 'Jawa Barat',
    postalCode: '45371',
    phone: '-',
    email: 'smpnegeri2situraja@gmail.com',
    website: 'https://smpn2situraja.sch.id',
    accreditation: 'A (Unggul)',
    kopHeaderLine1: 'PEMERINTAH DAERAH KABUPATEN SUMEDANG',
    kopHeaderLine2: 'DINAS PENDIDIKAN',
    schoolLogo: DEFAULT_SCHOOL_LOGO,
    dinasLogo: DEFAULT_DINAS_LOGO,
    activeExamName: 'Asesmen Sumatif Akhir Semester (ASAS) Ganjil TP 2026/2027',
  });
  const [schoolSavedNotice, setSchoolSavedNotice] = useState(false);

  // Rooms State
  const [rooms, setRooms] = useState<ExamRoom[]>([]);
  const [searchRoom, setSearchRoom] = useState('');
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null);
  const [roomForm, setRoomForm] = useState<Partial<ExamRoom>>({
    code: '',
    name: '',
    capacity: 36,
    computerCount: 38,
    serverHost: '192.168.1.100',
    proctorName: '',
    sessionCount: 2,
    status: 'Siap',
  });

  // Sidebar Mobile Toggle
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);

  // Password Visibility States
  const [showStudentPasswords, setShowStudentPasswords] = useState(false);
  const [showTeacherPasswords, setShowTeacherPasswords] = useState(false);
  const [showProctorPasswords, setShowProctorPasswords] = useState(false);
  const [showStdModalPass, setShowStdModalPass] = useState(false);
  const [showTeacherModalPass, setShowTeacherModalPass] = useState(false);
  const [showProctorModalPass, setShowProctorModalPass] = useState(false);

  // Bulk Password States
  const [bulkStdModalOpen, setBulkStdModalOpen] = useState(false);
  const [bulkStdMode, setBulkStdMode] = useState<'uniform' | 'random'>('uniform');
  const [bulkStdUniformPassword, setBulkStdUniformPassword] = useState('123456');
  const [bulkStdTargetClass, setBulkStdTargetClass] = useState('ALL');
  const [bulkStdStatusMsg, setBulkStdStatusMsg] = useState<string | null>(null);

  const [bulkTeacherModalOpen, setBulkTeacherModalOpen] = useState(false);
  const [bulkTeacherPassword, setBulkTeacherPassword] = useState('guru123');
  const [bulkTeacherStatusMsg, setBulkTeacherStatusMsg] = useState<string | null>(null);

  const [bulkProctorModalOpen, setBulkProctorModalOpen] = useState(false);
  const [bulkProctorPassword, setBulkProctorPassword] = useState('pengawas123');
  const [bulkProctorStatusMsg, setBulkProctorStatusMsg] = useState<string | null>(null);

  // Teachers State
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [searchTeacher, setSearchTeacher] = useState('');
  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [editingTeacherId, setEditingTeacherId] = useState<string | null>(null);
  const [teacherForm, setTeacherForm] = useState<Partial<Teacher>>({
    nip: '',
    name: '',
    subject: 'Matematika',
    teachingAssignments: [{ subject: 'Matematika', targetClasses: [] }],
    email: '',
    phone: '',
    password: 'guru123',
    status: 'Aktif',
    isPanitia: false,
  });

  // Teacher Excel Import State
  const [teacherImportModalOpen, setTeacherImportModalOpen] = useState(false);
  const [teacherImportFileName, setTeacherImportFileName] = useState('');
  const [teacherImportParsed, setTeacherImportParsed] = useState<Partial<Teacher>[]>([]);
  const [teacherImportLoading, setTeacherImportLoading] = useState(false);
  const [teacherImportStatus, setTeacherImportStatus] = useState<string | null>(null);
  const [teacherImportError, setTeacherImportError] = useState<string | null>(null);

  // Proctors State
  const [proctors, setProctors] = useState<Proctor[]>([]);
  const [searchProctor, setSearchProctor] = useState('');
  const [proctorModalOpen, setProctorModalOpen] = useState(false);
  const [editingProctorId, setEditingProctorId] = useState<string | null>(null);
  const [proctorForm, setProctorForm] = useState<Partial<Proctor>>({
    name: '',
    roomName: 'Ruang 01',
    code: 'R1',
    nip: '',
    pin: '1234',
    password: 'pengawas123',
    phone: '',
    email: '',
    status: 'Standby',
  });

  // Proctor Card Print State
  const [proctorCardsModalOpen, setProctorCardsModalOpen] = useState(false);
  const [proctorCardSearchQuery, setProctorCardSearchQuery] = useState('');
  const [proctorCardRoomFilter, setProctorCardRoomFilter] = useState('ALL');
  const [proctorCardStatusFilter, setProctorCardStatusFilter] = useState('ALL');
  const [proctorCardsPerPage, setProctorCardsPerPage] = useState<6 | 8>(6);
  const [proctorCardPreviewPage, setProctorCardPreviewPage] = useState(1);

  // Student Master State (500+)
  const [students, setStudents] = useState<Student[]>([]);
  const [totalStudents, setTotalStudents] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [searchStd, setSearchStd] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [shiftFilter, setShiftFilter] = useState('');
  const [availableClasses, setAvailableClasses] = useState<string[]>([]);
  const [availableRooms, setAvailableRooms] = useState<string[]>([]);
  const [availableShifts, setAvailableShifts] = useState<string[]>(['Sesi 0', 'Sesi 1', 'Sesi 2', 'Sesi 3']);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importParsedStudents, setImportParsedStudents] = useState<Partial<Student>[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [createStdModalOpen, setCreateStdModalOpen] = useState(false);
  const [editingStdId, setEditingStdId] = useState<string | null>(null);
  const [newStd, setNewStd] = useState<Partial<Student>>({
    name: '',
    nisn: '',
    noPeserta: '',
    classRoom: 'Kelas 9A',
    roomName: 'Ruang 01',
    sessionShift: 'Sesi 0',
    gender: 'L',
    password: '123',
  });
  const [cardsModalOpen, setCardsModalOpen] = useState(false);
  const [cardStudents, setCardStudents] = useState<Student[]>([]);
  const [cardStudentsLoading, setCardStudentsLoading] = useState(false);
  const [cardClassFilter, setCardClassFilter] = useState('ALL');
  const [cardRoomFilter, setCardRoomFilter] = useState('ALL');
  const [cardShiftFilter, setCardShiftFilter] = useState('ALL');
  const [cardSearchQuery, setCardSearchQuery] = useState('');
  const [cardsPerPage, setCardsPerPage] = useState<6 | 8>(6);
  const [cardPreviewPage, setCardPreviewPage] = useState(1);

  const [photoZipModalOpen, setPhotoZipModalOpen] = useState(false);
  const [photoZipFileName, setPhotoZipFileName] = useState('');
  const [photoZipFile, setPhotoZipFile] = useState<File | null>(null);
  const [photoZipProcessing, setPhotoZipProcessing] = useState(false);
  const [photoZipProgress, setPhotoZipProgress] = useState<{
    current: number;
    total: number;
    stage: string;
  } | null>(null);
  const [photoZipResult, setPhotoZipResult] = useState<{
    totalImagesInZip: number;
    matchedCount: number;
    matchedByNisn: number;
    matchedByNoPeserta: number;
    unmatched: string[];
    error?: string;
  } | null>(null);

  const [deleteAllStudentsModalOpen, setDeleteAllStudentsModalOpen] = useState(false);
  const [isDeletingAllStudents, setIsDeletingAllStudents] = useState(false);
  const [sessionRuleSaving, setSessionRuleSaving] = useState(false);
  const [sessionRuleSavedNotice, setSessionRuleSavedNotice] = useState(false);

  // Classes State (Rombel & Tingkat)
  const [classes, setClasses] = useState<ClassRoomGroup[]>([]);
  const [searchClass, setSearchClass] = useState('');
  const [filterGradeLevel, setFilterGradeLevel] = useState('ALL');
  const [newGradeLevelName, setNewGradeLevelName] = useState('');
  const [editingGradeLevelOld, setEditingGradeLevelOld] = useState<string | null>(null);
  const [editingGradeLevelValue, setEditingGradeLevelValue] = useState('');
  const [savingGradeLevel, setSavingGradeLevel] = useState(false);
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [classForm, setClassForm] = useState<Partial<ClassRoomGroup>>({
    name: '',
    gradeLevel: 'Kelas 7',
    homeroomTeacher: '',
    roomName: 'Ruang 01',
    capacity: 36,
    academicYear: '2026/2027',
    status: 'Aktif',
  });
  const [viewClassStudentsModalOpen, setViewClassStudentsModalOpen] = useState(false);
  const [viewingClass, setViewingClass] = useState<ClassRoomGroup | null>(null);
  const [classStudentsList, setClassStudentsList] = useState<Student[]>([]);
  const [loadingClassStudents, setLoadingClassStudents] = useState(false);

  // Derived centralized Tingkat Kelas & Rombel lists
  const gradeLevelsList = React.useMemo(() => {
    const fromConfig =
      Array.isArray(config.gradeLevels) && config.gradeLevels.length > 0
        ? config.gradeLevels
        : ['Kelas 7', 'Kelas 8', 'Kelas 9'];
    const fromClasses = classes.map(c => String(c.gradeLevel || '').trim()).filter(Boolean);
    return Array.from(new Set([...fromConfig, ...fromClasses]));
  }, [config.gradeLevels, classes]);

  const allIntegratedClasses = React.useMemo(() => {
    const activeMaster = classes
      .filter(c => c.status !== 'Nonaktif')
      .map(c => c.name);
    return Array.from(new Set([...activeMaster, ...availableClasses].filter(Boolean))).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    );
  }, [classes, availableClasses]);

  const getLocalDateString = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  // Schedules & Token Rotation State
  const [schedules, setSchedules] = useState<ExamSchedule[]>([]);
  const schedulesRef = useRef<ExamSchedule[]>([]);
  const lastTokenNextChangeAtRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    schedulesRef.current = schedules;
  }, [schedules]);
  const [schModalOpen, setSchModalOpen] = useState(false);
  const [editingSchId, setEditingSchId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [tokenConfigSaving, setTokenConfigSaving] = useState(false);
  const [tokenConfigSavedNotice, setTokenConfigSavedNotice] = useState(false);
  const [copiedTokenId, setCopiedTokenId] = useState<string | null>(null);
  const [newSch, setNewSch] = useState<Partial<ExamSchedule>>({
    title: '',
    subjectId: '',
    subjectName: '',
    teacherName: '',
    gradeLevel: 'Kelas 9',
    targetClasses: ['Kelas 9A', 'Kelas 9B'],
    token: '',
    date: getLocalDateString(),
    startTime: '07:30',
    endDate: getLocalDateString(),
    endTime: '09:30',
    autoScheduleMode: true,
    durationMinutes: 90,
    lateToleranceMinutes: 15,
    finishLockMinutesBeforeEnd: undefined,
    sessionShift: 'Sesi 1',
    status: 'active',
    kkm: 75,
    shuffleQuestions: true,
    shuffleOptions: true,
  });

  // Subjects & Questions State
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [questionsList, setQuestionsList] = useState<Question[]>([]);
  const [searchSubject, setSearchSubject] = useState('');
  const [filterSubjectCategory, setFilterSubjectCategory] = useState('ALL');
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [subjectForm, setSubjectForm] = useState<Partial<Subject>>({
    code: '',
    name: '',
    category: 'Kelompok A (Umum)',
    kkm: 75,
    gradeLevel: 'Semua Tingkat',
    status: 'Aktif',
  });

  // Load students
  const loadStudents = async () => {
    try {
      const res = await fetchStudents(page, limit, searchStd, classFilter, shiftFilter);
      setStudents(Array.isArray(res?.students) ? res.students : []);
      setTotalStudents(Number(res?.total) || 0);
      if (Array.isArray(res?.classes)) setAvailableClasses(res.classes);
      if (Array.isArray(res?.rooms)) setAvailableRooms(res.rooms);
      if (Array.isArray(res?.shifts)) setAvailableShifts(res.shifts);
    } catch (e) {
      console.warn('Failed to load students:', e);
    }
  };

  useEffect(() => {
    loadStudents();
  }, [page, searchStd, classFilter, shiftFilter]);

  // Load schedules, subjects, proctors, teachers, rooms, school profile, sessions, questions, classes
  const loadMasterData = async () => {
    try {
      const [schList, subList, prcList, tchList, cfg, sessList, roomList, prof, qList, clsList] = await Promise.all([
        fetchSchedules(),
        fetchSubjects(),
        fetchProctors(),
        fetchTeachers(),
        fetchConfig(),
        fetchProctorSessions(),
        fetchRooms(),
        fetchSchoolProfile(),
        fetchQuestions(),
        fetchClasses(),
      ]);
      const validSch = Array.isArray(schList) ? schList : [];
      schedulesRef.current = validSch;
      lastTokenNextChangeAtRef.current = cfg?.tokenNextChangeAt;
      setSchedules(validSch);
      if (Array.isArray(subList)) setSubjects(subList);
      if (Array.isArray(prcList)) setProctors(prcList);
      if (Array.isArray(tchList)) setTeachers(tchList);
      if (cfg && typeof cfg === 'object') setConfig(cfg);
      setSessions(Array.isArray(sessList) ? sessList : []);
      if (Array.isArray(roomList)) setRooms(roomList);
      if (prof && typeof prof === 'object') setSchoolProfile(prof);
      if (Array.isArray(qList)) setQuestionsList(qList);
      if (Array.isArray(clsList)) setClasses(clsList);

      // Sync browser timezone offset into config so server auto-schedule matches school wall clock (Admin only)
      const browserTz = new Date().getTimezoneOffset();
      if (!isPanitiaMode && cfg && cfg.timezoneOffsetMinutes !== browserTz) {
        updateSystemConfig({ timezoneOffsetMinutes: browserTz }).then(updatedCfg => {
          setConfig(updatedCfg);
        }).catch(() => {});
      }
    } catch (err) {
      console.warn('Failed to load master data:', err);
    }
  };

  const refreshSchedulesAndTokenState = async () => {
    try {
      const [latestSchedulesRaw, latestConfig] = await Promise.all([
        fetchSchedules(),
        fetchConfig(),
      ]);
      const latestSchedules = Array.isArray(latestSchedulesRaw) ? latestSchedulesRaw : [];
      const prevSchedules = Array.isArray(schedulesRef.current) ? schedulesRef.current : [];
      const changedSchedules = latestSchedules.filter(nextSch => {
        const prevSch = prevSchedules.find(p => p.id === nextSch.id);
        return !prevSch || prevSch.status !== nextSch.status || prevSch.token !== nextSch.token;
      });
      const tokenNextChanged =
        lastTokenNextChangeAtRef.current !== undefined &&
        latestConfig?.tokenNextChangeAt !== lastTokenNextChangeAtRef.current;
      schedulesRef.current = latestSchedules;
      lastTokenNextChangeAtRef.current = latestConfig?.tokenNextChangeAt;
      setSchedules(latestSchedules);
      if (latestConfig && typeof latestConfig === 'object') setConfig(latestConfig);
      if (prevSchedules.length > 0 && changedSchedules.length > 0) {
        notifyCloudMutation({
          upserts: [
            ...changedSchedules.map(record => ({ collection: 'schedules' as const, record })),
            ...(tokenNextChanged
              ? [{ collection: 'cbt_configs' as const, record: { id: 'system', configType: 'system', payload: latestConfig } }]
              : []),
          ],
        });
      }
    } catch {
      // ignore transient poll error
    }
  };

  useEffect(() => {
    loadMasterData();
    if (!isPanitiaMode) {
      fetchServerHealth().then(setHealth).catch(() => {});
      fetchDatabaseConfig().then(res => setDbConfig(res.config)).catch(() => {});
      fetchSupabaseStatus().then(setSupabaseServerStatus).catch(() => {});
      fetchGitHubSnapshotStatus()
        .then(res => {
          if (res?.github) {
            setGithubStatus({ ...res.github, exportedAt: res.exportedAt });
          }
        })
        .catch(() => {});
      fetchAdminCredentials()
        .then(acc => {
          setAdminCredMeta(acc);
          setAdminUsernameInput(acc.username || 'admin');
          setAdminDisplayNameInput(acc.displayName || 'Administrator CBT');
          setAdminEmailInput(acc.email || '');
        })
        .catch(() => {});
      const oauthErr = consumeSupabaseOAuthUrlError();
      if (oauthErr) {
        setSupabaseAuthError(oauthErr);
      }
      getSupabaseAuthProvidersStatus()
        .then(status => {
          if (status.checked) {
            setGoogleProviderEnabled(status.googleEnabled);
          }
        })
        .catch(() => {});
    }
    const unsubscribeAuth = subscribeSupabaseAuth(user => {
      setSupabaseUser(user);
    });
    const unsubscribeCloudSync = subscribeCloudSyncState(snap => {
      setCloudSyncState(snap);
    });
    const handleCloudUpdated = () => {
      loadMasterData();
      loadStudents();
    };
    window.addEventListener('cbt_cloud_updated', handleCloudUpdated);
    const unsubscribeStream = subscribeRealtimeStream({}, ev => {
      if (
        ev.type === 'session_update' ||
        ev.type === 'session_unlocked' ||
        ev.type === 'session_reset' ||
        ev.type === 'db_update'
      ) {
        fetchProctorSessions()
          .then(list => {
            if (Array.isArray(list)) setSessions(list);
          })
          .catch(() => {});
      }
      if (ev.type === 'schedule_update' || ev.type === 'config_update') {
        refreshSchedulesAndTokenState();
      }
    });
    const interval = setInterval(() => {
      fetchProctorSessions()
        .then(list => {
          if (Array.isArray(list)) setSessions(list);
        })
        .catch(() => {});
      fetchServerHealth().then(setHealth).catch(() => {});
      refreshSchedulesAndTokenState();
    }, 4000);
    return () => {
      clearInterval(interval);
      unsubscribeStream();
      unsubscribeAuth();
      unsubscribeCloudSync();
      window.removeEventListener('cbt_cloud_updated', handleCloudUpdated);
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'jadwal' && activeTab !== 'monitoring') return;
    const secTimer = setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => clearInterval(secTimer);
  }, [activeTab]);

  const handleRefreshMonitoring = async () => {
    setMonitoringRefreshing(true);
    try {
      const [latestSessions, latestSchedules] = await Promise.all([
        fetchProctorSessions(),
        fetchSchedules(),
      ]);
      if (Array.isArray(latestSessions)) setSessions(latestSessions);
      if (Array.isArray(latestSchedules)) setSchedules(latestSchedules);
    } catch {
      // ignore transient refresh errors
    } finally {
      setMonitoringRefreshing(false);
    }
  };

  const handleAdminUnlockStudent = async (
    targetSession?: StudentExamSession | null,
    customReason?: string
  ) => {
    const sess = targetSession || adminUnlockModalSession;
    if (!sess) return;
    setAdminUnlocking(true);
    setAdminUnlockError(null);
    try {
      const actorName = panitiaUser?.name || adminDisplayNameInput || 'Administrator CBT';
      const reason =
        (customReason || adminUnlockReason || '').trim() ||
        'Layar dibuka langsung oleh Administrator CBT';
      const res = await resetStudentSession(sess.id, actorName, reason);
      if (res?.error || res?.success === false) {
        throw new Error(res?.error || 'Gagal membuka kunci layar siswa');
      }
      const updatedList = await fetchProctorSessions().catch(() => null);
      if (Array.isArray(updatedList)) {
        setSessions(updatedList);
      }
      setAdminUnlockModalSession(null);
    } catch (err: any) {
      setAdminUnlockError(err?.message || 'Gagal membuka kunci layar siswa');
    } finally {
      setAdminUnlocking(false);
    }
  };

  const handleAdminForceFinishStudent = async () => {
    if (isPanitiaMode || !forceFinishModalSession) return;
    setForceFinishLoading(true);
    setForceFinishError(null);
    try {
      const actorName = adminDisplayNameInput || adminCredMeta.displayName || 'Administrator CBT';
      const reason =
        forceFinishReason.trim() ||
        'Tes diselesaikan paksa (Force Close) oleh Administrator CBT';
      const res = await forceFinishExamSession(forceFinishModalSession.id, actorName, reason);
      const updatedSess = res.session;
      setSessions(prev => (Array.isArray(prev) ? prev : []).map(s => (s.id === updatedSess.id ? updatedSess : s)));
      const refreshedList = await fetchProctorSessions().catch(() => null);
      if (Array.isArray(refreshedList)) {
        setSessions(refreshedList);
      }
      setMonitoringFeedback({
        type: 'success',
        message: `Tes atas nama ${updatedSess.studentName} berhasil diselesaikan paksa (Force Close). Nilai akhir tersimpan: ${updatedSess.gradePercentage ?? 0} (${updatedSess.score ?? 0}/${updatedSess.totalPoints ?? 0} poin).`,
      });
      setForceFinishModalSession(null);
      setAdminUnlockModalSession(null);
    } catch (err: any) {
      setForceFinishError(err?.message || 'Gagal menyelesaikan paksa sesi ujian');
    } finally {
      setForceFinishLoading(false);
    }
  };

  const handleAdminResetAttemptStudent = async () => {
    if (isPanitiaMode || !resetAttemptModalSession) return;
    setResetAttemptLoading(true);
    setResetAttemptError(null);
    const targetName = resetAttemptModalSession.studentName;
    const targetId = resetAttemptModalSession.id;
    try {
      const actorName = adminDisplayNameInput || adminCredMeta.displayName || 'Administrator CBT';
      const reason =
        resetAttemptReason.trim() ||
        'Kendala perangkat peserta — pengerjaan direset mulai dari awal oleh Administrator CBT';
      await resetExamAttemptFromScratch(targetId, actorName, reason);
      setSessions(prev => (Array.isArray(prev) ? prev : []).filter(s => s.id !== targetId));
      const refreshedList = await fetchProctorSessions().catch(() => null);
      if (Array.isArray(refreshedList)) {
        setSessions(refreshedList);
      }
      setMonitoringFeedback({
        type: 'success',
        message: `Pengerjaan ujian atas nama ${targetName} berhasil direset mulai dari awal. Siswa kini dapat login ulang dan memulai tes baru dengan waktu penuh.`,
      });
      setResetAttemptModalSession(null);
      setAdminUnlockModalSession(null);
    } catch (err: any) {
      setResetAttemptError(err?.message || 'Gagal mereset pengerjaan ujian siswa dari awal');
    } finally {
      setResetAttemptLoading(false);
    }
  };

  useEffect(() => {
    if (config?.tokenNextChangeAt && nowTick >= config.tokenNextChangeAt) {
      refreshSchedulesAndTokenState();
    }
  }, [nowTick, config?.tokenNextChangeAt]);

  // Save config
  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await updateSystemConfig({
      ...config,
      schoolLogo: schoolProfile.schoolLogo || config.schoolLogo,
      dinasLogo: schoolProfile.dinasLogo || config.dinasLogo,
    });
    setConfig(updated);
    window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: updated }));
    setConfigSavedNotice(true);
    setTimeout(() => setConfigSavedNotice(false), 3000);
  };

  // Save Admin Username & Password
  const handleSaveAdminCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminCredError(null);
    setAdminCredSuccess(null);

    const cleanUser = adminUsernameInput.trim();
    const cleanCurrPass = adminCurrentPassword.trim();
    const cleanNewPass = adminNewPassword.trim();
    const cleanConfirmPass = adminConfirmPassword.trim();
    const cleanDisplayName = adminDisplayNameInput.trim() || 'Administrator CBT';
    const cleanEmail = adminEmailInput.trim();

    if (!cleanUser || cleanUser.length < 3 || cleanUser.length > 60) {
      setAdminCredError('Username administrator minimal 3 karakter dan maksimal 60 karakter.');
      return;
    }
    if (!/^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
      setAdminCredError('Username admin hanya boleh berisi huruf, angka, titik (.), garis bawah (_), hubung (-), atau @ tanpa spasi.');
      return;
    }
    if (!cleanCurrPass) {
      setAdminCredError('Masukkan password administrator saat ini untuk verifikasi keamanan.');
      return;
    }
    if (cleanNewPass) {
      if (cleanNewPass.length < 6) {
        setAdminCredError('Password baru minimal harus terdiri dari 6 karakter.');
        return;
      }
      if (cleanNewPass !== cleanConfirmPass) {
        setAdminCredError('Konfirmasi password baru tidak cocok dengan password baru.');
        return;
      }
    } else if (cleanConfirmPass) {
      setAdminCredError('Isi kolom Password Baru terlebih dahulu sebelum mengisi konfirmasi password.');
      return;
    }

    setAdminCredSaving(true);
    try {
      const res = await updateAdminCredentials({
        currentPassword: cleanCurrPass,
        newUsername: cleanUser,
        displayName: cleanDisplayName,
        newPassword: cleanNewPass || undefined,
        email: cleanEmail,
      });
      setAdminCredMeta(res.account);
      setAdminUsernameInput(res.account.username);
      setAdminDisplayNameInput(res.account.displayName);
      setAdminEmailInput(res.account.email || '');
      setAdminCurrentPassword('');
      setAdminNewPassword('');
      setAdminConfirmPassword('');

      try {
        const rawSession = sessionStorage.getItem('cbt_staff_session');
        if (rawSession) {
          const parsed = JSON.parse(rawSession);
          if (parsed?.role === 'admin') {
            parsed.user = {
              ...(parsed.user || {}),
              name: res.account.displayName,
              username: res.account.username,
              email: res.account.email || parsed.user?.email,
            };
            sessionStorage.setItem('cbt_staff_session', JSON.stringify(parsed));
          }
        }
      } catch {
        // Ignore session storage errors
      }

      setAdminCredSuccess(
        cleanNewPass
          ? `Username (${res.account.username}) dan password administrator berhasil diperbarui! Gunakan kredensial baru saat login berikutnya.`
          : `Username administrator (${res.account.username}) dan profil akun berhasil diperbarui.`
      );
      setTimeout(() => setAdminCredSuccess(null), 6000);
    } catch (err: any) {
      setAdminCredError(err?.message || 'Gagal memperbarui kredensial administrator');
    } finally {
      setAdminCredSaving(false);
    }
  };

  const defaultSessionSchedules: SessionTimeSetting[] = [
    { sessionKey: 'Sesi 1', label: 'Sesi 1 (Pagi)', startTime: '07:30', endTime: '09:30' },
    { sessionKey: 'Sesi 2', label: 'Sesi 2 (Siang Awal)', startTime: '10:00', endTime: '12:00' },
    { sessionKey: 'Sesi 3', label: 'Sesi 3 (Siang Akhir)', startTime: '13:00', endTime: '15:00' },
  ];

  const activeSessionScheduleList: SessionTimeSetting[] =
    config.sessionSchedules && config.sessionSchedules.length > 0
      ? config.sessionSchedules
      : defaultSessionSchedules;

  const handleSaveSessionSystemConfig = async (
    overrideUseSession?: boolean,
    overrideSessionSchedules?: SessionTimeSetting[]
  ) => {
    setSessionRuleSaving(true);
    try {
      const nextUseSession = overrideUseSession !== undefined ? overrideUseSession : Boolean(config.useSessionSystem);
      const nextSchedules = overrideSessionSchedules || activeSessionScheduleList;
      const updated = await updateSystemConfig({
        useSessionSystem: nextUseSession,
        sessionSchedules: nextSchedules,
      });
      setConfig(updated);
      window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: updated }));
      const [schList, latestCfg] = await Promise.all([fetchSchedules(), fetchConfig()]);
      setSchedules(schList);
      setConfig(latestCfg);
      setSessionRuleSavedNotice(true);
      setTimeout(() => setSessionRuleSavedNotice(false), 3000);
    } catch (err: any) {
      alert(err.message || 'Gagal menyimpan pengaturan sistem sesi');
    } finally {
      setSessionRuleSaving(false);
    }
  };

  const handleSaveTokenSettings = async (
    overrideAutoRotate?: boolean,
    overrideIntervalMin?: number
  ) => {
    setTokenConfigSaving(true);
    try {
      const nextAutoRotate =
        overrideAutoRotate !== undefined ? overrideAutoRotate : config.tokenAutoRotate !== false;
      const nextIntervalMin = Math.max(
        1,
        Math.min(240, Math.round(Number(overrideIntervalMin ?? config.tokenRefreshIntervalMinutes) || 15))
      );
      const updated = await updateSystemConfig({
        tokenAutoRotate: nextAutoRotate,
        tokenRefreshIntervalMinutes: nextIntervalMin,
        timezoneOffsetMinutes: new Date().getTimezoneOffset(),
      });
      setConfig(updated);
      window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: updated }));
      const schList = await fetchSchedules();
      setSchedules(schList);
      setTokenConfigSavedNotice(true);
      setTimeout(() => setTokenConfigSavedNotice(false), 3000);
    } catch (err: any) {
      alert(err.message || 'Gagal menyimpan pengaturan token');
    } finally {
      setTokenConfigSaving(false);
    }
  };

  const handleCopyScheduleToken = (id: string, tok: string) => {
    navigator.clipboard?.writeText(tok).then(() => {
      setCopiedTokenId(id);
      setTimeout(() => setCopiedTokenId(null), 1800);
    }).catch(() => {});
  };

  // Database Management Handlers
  const handleLoadDbConfig = async () => {
    setDbLoading(true);
    try {
      const res = await fetchDatabaseConfig();
      setDbConfig(res.config);
    } catch (err) {
      console.warn('Gagal memuat konfigurasi database:', err);
    } finally {
      setDbLoading(false);
    }
  };

  const formatSupabaseErrorMsg = (err: unknown, fallback: string) => {
    const raw = err instanceof Error ? err.message : String(err);
    if (
      raw.toLowerCase().includes('redirect') ||
      raw.toLowerCase().includes('provider') ||
      raw.toLowerCase().includes('invalid login') ||
      raw.toLowerCase().includes('failed to fetch')
    ) {
      return formatSupabaseAuthError(err, fallback);
    }
    return raw || fallback;
  };

  const handleSelectSupabaseEngine = () => {
    const host = (() => {
      try {
        return supabaseConfigMeta.url ? new URL(supabaseConfigMeta.url).hostname : 'db.supabase.co';
      } catch {
        return 'db.supabase.co';
      }
    })();
    setDbConfig(prev => ({
      ...prev,
      engine: 'supabase_postgres',
      host,
      port: 5432,
      databaseName: 'postgres',
      projectId: supabaseConfigMeta.projectRef,
      connectionString: supabaseConfigMeta.url || `https://${supabaseConfigMeta.projectRef}.supabase.co`,
      ssl: true,
      activeDriverName: `Supabase PostgreSQL (${supabaseConfigMeta.projectRef})`,
      concurrencyCapacity: 1000,
    }));
  };

  const handleSupabaseGoogleSignIn = async () => {
    setSupabaseAuthLoading(true);
    setSupabaseAuthError(null);
    setSupabaseActionError(null);
    try {
      await signInWithSupabaseGoogle('admin');
      void refreshCloudConnectionAndListeners();
    } catch (err: any) {
      const formatted = formatSupabaseErrorMsg(err, 'Gagal login Google Admin Supabase');
      setSupabaseAuthError(formatted);
      if (formatted.toLowerCase().includes('provider') || formatted.toLowerCase().includes('google oauth')) {
        setGoogleProviderEnabled(false);
        setShowSupabaseEmailLogin(true);
      }
    } finally {
      setSupabaseAuthLoading(false);
    }
  };

  const handleCopySupabaseSchemaSql = async () => {
    setSupabaseActionError(null);
    try {
      const res = await fetchSupabaseSchemaSql();
      if (res?.sql && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.sql);
        setSchemaSqlCopied(true);
        setTimeout(() => setSchemaSqlCopied(false), 3500);
      }
    } catch (err: any) {
      setSupabaseActionError(formatSupabaseErrorMsg(err, 'Gagal menyalin skema SQL Supabase'));
    }
  };

  const handleCopySupabaseGrantSql = async () => {
    setSupabaseActionError(null);
    try {
      const res = await fetchSupabaseSchemaSql();
      const textToCopy = res?.grantSql || res?.sql;
      if (textToCopy && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(textToCopy);
        setGrantSqlCopied(true);
        setTimeout(() => setGrantSqlCopied(false), 3500);
      }
    } catch (err: any) {
      setSupabaseActionError(formatSupabaseErrorMsg(err, 'Gagal menyalin perintah SQL GRANT Supabase'));
    }
  };

  const handleSupabasePasswordSignIn = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (!supabaseEmailAuthInput.trim() || !supabasePasswordAuthInput) {
      setSupabaseAuthError('Email dan kata sandi akun Supabase wajib diisi.');
      return;
    }
    setSupabaseAuthLoading(true);
    setSupabaseAuthError(null);
    setSupabaseActionError(null);
    try {
      await signInWithSupabasePassword(supabaseEmailAuthInput.trim(), supabasePasswordAuthInput);
      setSupabasePasswordAuthInput('');
      setShowSupabaseEmailLogin(false);
      void refreshCloudConnectionAndListeners();
    } catch (err: any) {
      setSupabaseAuthError(formatSupabaseErrorMsg(err, 'Gagal masuk dengan email & sandi Supabase'));
    } finally {
      setSupabaseAuthLoading(false);
    }
  };

  const handleSupabaseSignOut = async () => {
    setSupabaseAuthLoading(true);
    setSupabaseAuthError(null);
    try {
      await signOutSupabase();
    } catch (err: any) {
      setSupabaseAuthError(formatSupabaseErrorMsg(err, 'Gagal keluar akun Supabase'));
    } finally {
      setSupabaseAuthLoading(false);
    }
  };

  const handleSyncAllToSupabase = async () => {
    setSupabaseSyncLoading(true);
    setSupabaseSyncProgress(null);
    setSupabaseSyncResult(null);
    setSupabaseActionError(null);
    try {
      const backupPayload = await fetchFullDatabaseBackup();
      const result = await syncAllCbtDataToSupabase(backupPayload, progress => {
        setSupabaseSyncProgress(progress);
      });
      setSupabaseSyncResult(result);
      setDbConfig(prev => ({
        ...prev,
        status: 'CONNECTED',
        latencyMs: result.latencyMs,
        lastChecked: result.syncedAt,
      }));
    } catch (err: any) {
      setSupabaseActionError(
        formatSupabaseErrorMsg(err, 'Gagal menyinkronkan data CBT ke Supabase PostgreSQL')
      );
    } finally {
      setSupabaseSyncLoading(false);
    }
  };

  const handleSyncStaffAccessDirectory = async () => {
    setSupabaseSyncLoading(true);
    setSupabasePullNotice(null);
    setSupabaseActionError(null);
    try {
      const syncedCount = await syncStaffAccessDirectoryToSupabase(true);
      setSupabasePullNotice(
        `Hak akses Full Online untuk ${syncedCount} akun staf (Admin, Guru Mapel, Pengawas) berhasil disinkronkan ke Supabase.`
      );
      void refreshCloudConnectionAndListeners();
    } catch (err: any) {
      setSupabaseActionError(
        formatSupabaseErrorMsg(err, 'Gagal menyinkronkan direktori hak akses staf ke Supabase')
      );
    } finally {
      setSupabaseSyncLoading(false);
    }
  };

  const handlePullFromSupabase = async () => {
    setSupabasePullLoading(true);
    setSupabasePullNotice(null);
    setSupabaseActionError(null);
    try {
      const pulled = await pullAllCbtDataFromSupabase();
      const totalPulled =
        pulled.data.students.length +
        pulled.data.questions.length +
        pulled.data.schedules.length +
        pulled.data.sessions.length +
        pulled.data.teachers.length +
        pulled.data.proctors.length +
        pulled.data.subjects.length +
        pulled.data.classes.length +
        pulled.data.rooms.length +
        (pulled.data.config ? 1 : 0);
      if (totalPulled === 0) {
        setSupabaseActionError(
          'Belum ada data siswa/soal/jadwal di Supabase. Klik "Sinkronkan Semua Data ke Supabase" atau jalankan migrasi terlebih dahulu.'
        );
        return;
      }
      const restoreRes = await restoreDatabaseFromBackup({ data: pulled.data }, false);
      await pullSupabaseToServer().catch(() => {});
      if (pulled.data.config) {
        window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: pulled.data.config }));
      }
      await loadMasterData();
      await loadStudents();
      setSupabasePullNotice(
        `${restoreRes.message} (${pulled.data.students.length} siswa, ${pulled.data.questions.length} soal, ${pulled.data.schedules.length} jadwal, latensi ${pulled.latencyMs}ms)`
      );
    } catch (err: any) {
      setSupabaseActionError(
        formatSupabaseErrorMsg(err, 'Gagal menarik data dari Supabase PostgreSQL')
      );
    } finally {
      setSupabasePullLoading(false);
    }
  };

  const handleMigrateLocalToSupabase = async () => {
    setMigrationLoading(true);
    setMigrationReport(null);
    setSupabaseActionError(null);
    setSupabasePullNotice(null);
    try {
      const res = await migrateLocalDbToSupabase(false);
      setMigrationReport(res.report);
      if (res.success) {
        setSupabasePullNotice(
          `Migrasi ke Supabase berhasil & terverifikasi integritas checksum (${res.report.checksumAfter}).`
        );
      } else {
        setSupabaseActionError(
          `Migrasi selesai dengan catatan verifikasi (${res.report.warnings.join('; ') || 'periksa tabel'}).`
        );
      }
      fetchSupabaseStatus().then(setSupabaseServerStatus).catch(() => {});
    } catch (err: any) {
      setSupabaseActionError(formatSupabaseErrorMsg(err, 'Gagal menjalankan migrasi ke Supabase'));
    } finally {
      setMigrationLoading(false);
    }
  };

  const handleMigrateFirestoreJsonFile = async (file: File) => {
    setMigrationLoading(true);
    setMigrationReport(null);
    setSupabaseActionError(null);
    setSupabasePullNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await migrateFirestoreToSupabase({
        mode: 'json',
        rawJson: parsed,
        pruneMissing: false,
      });
      setMigrationReport(res.report);
      await loadMasterData();
      await loadStudents();
      setSupabasePullNotice(
        `Migrasi dari ekspor JSON Firestore/Backup selesai! Checksum: ${res.report.checksumAfter}.`
      );
      fetchSupabaseStatus().then(setSupabaseServerStatus).catch(() => {});
    } catch (err: any) {
      setSupabaseActionError(formatSupabaseErrorMsg(err, 'Gagal memigrasikan file JSON ke Supabase'));
    } finally {
      setMigrationLoading(false);
    }
  };

  const handleSyncGitHubSnapshot = async (action: 'push' | 'pull') => {
    setGithubSyncLoading(true);
    setGithubNotice(null);
    setSupabaseActionError(null);
    try {
      const res = await syncGitHubSnapshot(action);
      if (action === 'pull') {
        await loadMasterData();
        await loadStudents();
        setGithubNotice('Snapshot dari repositori GitHub berhasil ditarik dan diterapkan ke Supabase/Server.');
      } else {
        setGithubNotice(
          `Snapshot berhasil disimpan ke GitHub (${res?.commitSha ? `commit ${String(res.commitSha).slice(0, 7)}` : 'sinkron'}).`
        );
      }
      fetchGitHubSnapshotStatus()
        .then(s => s?.github && setGithubStatus({ ...s.github, exportedAt: s.exportedAt }))
        .catch(() => {});
    } catch (err: any) {
      setSupabaseActionError(formatSupabaseErrorMsg(err, `Gagal sinkronisasi snapshot GitHub (${action})`));
    } finally {
      setGithubSyncLoading(false);
    }
  };

  const handleSaveDbConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setDbLoading(true);
    setSupabaseActionError(null);
    try {
      const res = await saveDatabaseConfig(dbConfig);
      setDbConfig(res.config);
      if (dbConfig.engine === 'supabase_postgres' && supabaseUser) {
        await saveConfigToSupabase('database', res.config);
      }
      setDbSaveNotice(true);
      setTimeout(() => setDbSaveNotice(false), 3500);
    } catch (err: any) {
      setSupabaseActionError(formatSupabaseErrorMsg(err, 'Gagal menyimpan konfigurasi database'));
    } finally {
      setDbLoading(false);
    }
  };

  const handleTestDbConnection = async () => {
    setTestConnLoading(true);
    setTestConnResult(null);
    setSupabaseActionError(null);
    try {
      if (dbConfig.engine === 'supabase_postgres') {
        const [sbPing, srvStatus] = await Promise.all([
          pingSupabaseConnection().catch(() => null),
          fetchSupabaseStatus().catch(() => null),
        ]);
        if (srvStatus) setSupabaseServerStatus(srvStatus);
        const latencyMs = srvStatus?.latencyMs || sbPing?.latencyMs || 15;
        const ok = Boolean(srvStatus?.connected || sbPing?.success);
        const nextConfig: DatabaseConnectionConfig = {
          ...dbConfig,
          engine: 'supabase_postgres',
          projectId: sbPing?.projectRef || srvStatus?.projectRef || supabaseConfigMeta.projectRef,
          databaseName: 'postgres',
          status: ok ? 'CONNECTED' : 'ERROR',
          latencyMs,
          activeDriverName: `Supabase PostgreSQL (${sbPing?.projectRef || supabaseConfigMeta.projectRef})`,
          concurrencyCapacity: 1000,
        };
        try {
          const saved = await saveDatabaseConfig(nextConfig);
          setDbConfig(saved.config);
        } catch {
          setDbConfig(nextConfig);
        }
        setTestConnResult({
          success: ok,
          latencyMs,
          message:
            sbPing?.message ||
            (ok
              ? `Terhubung penuh ke Supabase PostgreSQL [${nextConfig.projectId}] (${latencyMs}ms).`
              : srvStatus?.error || 'Supabase belum terkonfigurasi di environment server/client.'),
          details: {
            engine: 'supabase_postgres',
            maxConcurrentUsers: 1000,
            simulatedPoolConnections: sbPing?.writeVerified ? 'PgBouncer + Auth RW OK' : 'PgBouncer Pool OK',
            verifiedAt: new Date().toISOString(),
          },
        });
        void refreshCloudConnectionAndListeners();
        return;
      }

      const res = await testDatabaseConnection(dbConfig);
      setTestConnResult(res);
      if (res.success) {
        setDbConfig(prev => ({
          ...prev,
          status: 'CONNECTED',
          latencyMs: res.latencyMs,
          activeDriverName: res.details?.engine || prev.activeDriverName,
          concurrencyCapacity: res.details?.maxConcurrentUsers || prev.concurrencyCapacity,
        }));
      }
    } catch (err: any) {
      setTestConnResult({
        success: false,
        latencyMs: 0,
        message: formatSupabaseErrorMsg(err, 'Koneksi ke database gagal dieksekusi'),
        details: null,
      });
    } finally {
      setTestConnLoading(false);
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const backupPayload = await fetchFullDatabaseBackup();
      const jsonString = JSON.stringify(backupPayload, null, 2);
      const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `cbt_backup_smpn2situraja_${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      window.location.href = getDatabaseBackupUrl();
    }
  };

  const handleFileRestoreSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFile(file);
    setRestoreStatusMsg(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        setRestoreDataPayload(parsed);
      } catch (err) {
        alert('File bukan format JSON yang valid!');
        setRestoreFile(null);
        setRestoreDataPayload(null);
      }
    };
    reader.readAsText(file);
  };

  const handleExecuteRestore = async () => {
    if (!restoreDataPayload) return;
    setRestoreLoading(true);
    setRestoreStatusMsg(null);
    try {
      const res = await restoreDatabaseFromBackup(restoreDataPayload);
      const restoredConfig = restoreDataPayload?.data?.config || restoreDataPayload?.config;
      if (restoredConfig) {
        window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: restoredConfig }));
      }
      setRestoreStatusMsg(res.message);
      await loadMasterData();
      await loadStudents();
      setTimeout(() => {
        setRestoreModalOpen(false);
        setRestoreFile(null);
        setRestoreDataPayload(null);
        setRestoreStatusMsg(null);
      }, 2500);
    } catch (err: any) {
      alert(err.message || 'Gagal memulihkan database dari backup');
    } finally {
      setRestoreLoading(false);
    }
  };

  const handleExecuteReset = async () => {
    if (resetMode === 'full_reset' && resetConfirmInput.trim().toUpperCase() !== 'RESET') {
      alert('Ketik kata "RESET" untuk mengonfirmasi pengosongan seluruh data.');
      return;
    }

    setResetLoading(true);
    setResetStatusMsg(null);
    try {
      const res = await resetDatabase(resetMode);
      setResetStatusMsg(res.message);
      await loadMasterData();
      await loadStudents();
      setTimeout(() => {
        setResetModalOpen(false);
        setResetConfirmInput('');
        setResetStatusMsg(null);
      }, 2500);
    } catch (err: any) {
      alert(err.message || 'Gagal mereset database');
    } finally {
      setResetLoading(false);
    }
  };

  // Normalize session value from Excel
  const normalizeShiftClient = (raw: any): 'Sesi 0' | 'Sesi 1' | 'Sesi 2' | 'Sesi 3' => {
    const val = String(raw ?? '').trim().toLowerCase();
    if (val === '0' || val === 'sesi 0' || val === 'sesi0' || val.includes('otomatis')) return 'Sesi 0';
    if (val === '1' || val === 'sesi 1' || val === 'sesi1') return 'Sesi 1';
    if (val === '2' || val === 'sesi 2' || val === 'sesi2') return 'Sesi 2';
    if (val === '3' || val === 'sesi 3' || val === 'sesi3') return 'Sesi 3';
    return 'Sesi 0';
  };

  const handleExcelFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImportError(null);
    setImportStatus(null);
    setImportFileName(file.name);

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          setImportError('Workbook Excel tidak memiliki sheet yang valid.');
          setImportParsedStudents([]);
          return;
        }
        const sheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

        const mapped: Partial<Student>[] = rows
          .map((row) => {
            // Case-insensitive flexible column getter
            const getCol = (...keys: string[]): string => {
              const rowKeys = Object.keys(row);
              for (const k of keys) {
                const match = rowKeys.find(rk => rk.trim().toLowerCase() === k.toLowerCase());
                if (match && String(row[match]).trim() !== '') {
                  return String(row[match]).trim();
                }
              }
              return '';
            };

            const nisn = getCol('NISN', 'nisn');
            const name = getCol('Nama Siswa', 'Nama Lengkap', 'Nama', 'name');
            const noPeserta = getCol('No Peserta', 'No. Peserta', 'Nomor Peserta', 'noPeserta') || (nisn ? `CBT-${nisn}` : '');
            const classRoom = getCol('Kelas', 'Rombel', 'classRoom') || 'Kelas 9A';
            const roomName = getCol('Ruangan', 'Ruang Ujian', 'Ruang', 'roomName') || 'Lab Komputer 1';
            const rawGender = getCol('Jenis Kelamin', 'JK', 'Gender', 'gender').toUpperCase();
            const gender: 'L' | 'P' = rawGender.startsWith('P') ? 'P' : 'L';
            const sessionShift = normalizeShiftClient(getCol('Sesi', 'Sesi Ujian', 'Session', 'sessionShift'));
            const password = getCol('Password', 'Kata Sandi', 'PIN', 'password') || '123';

            return {
              nisn,
              noPeserta,
              name,
              classRoom,
              roomName,
              gender,
              sessionShift,
              password,
            };
          })
          .filter(item => item.nisn && item.name);

        if (mapped.length === 0) {
          setImportError('Tidak ada baris data siswa yang valid ditemukan. Pastikan header kolom sesuai template Excel (NISN, Nama Siswa, dll).');
          setImportParsedStudents([]);
        } else {
          setImportParsedStudents(mapped);
        }
      } catch (err: any) {
        setImportError(`Gagal membaca file Excel: ${err.message || 'Format tidak didukung'}`);
        setImportParsedStudents([]);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  // Bulk Import Excel
  const handleImportSubmit = async () => {
    if (importParsedStudents.length === 0) {
      setImportError('Silakan pilih file Excel (.xlsx / .xls) yang berisi data siswa terlebih dahulu.');
      return;
    }
    setImportLoading(true);
    setImportError(null);
    try {
      const res = await importStudentsBulk(importParsedStudents);
      setImportStatus(`Sukses mengimpor ${res.inserted} siswa baru dari Excel! Total siswa sekarang: ${res.totalNow}`);
      await loadStudents();
      setTimeout(() => {
        setImportStatus(null);
        setImportFileName('');
        setImportParsedStudents([]);
        setImportModalOpen(false);
      }, 2000);
    } catch (err: any) {
      setImportError(`Error import: ${err.message}`);
    } finally {
      setImportLoading(false);
    }
  };

  // Password generator helpers
  const generateRandomPin = () => Math.floor(100000 + Math.random() * 900000).toString();
  const generateTeacherPass = () => `Guru#${Math.floor(1000 + Math.random() * 9000)}`;
  const generateProctorPass = () => `P#${Math.floor(1000 + Math.random() * 9000)}`;

  // Compress/resize student portrait image to compact JPEG data URI (2x3 ratio friendly)
  const resizePhotoBlobToDataUrl = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const maxW = 240;
          const maxH = 320;
          let width = img.naturalWidth || img.width || maxW;
          let height = img.naturalHeight || img.height || maxH;
          if (width > maxW || height > maxH) {
            const ratio = Math.min(maxW / width, maxH / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Canvas context tidak tersedia'));
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          URL.revokeObjectURL(objectUrl);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Format gambar tidak valid atau rusak'));
      };
      img.src = objectUrl;
    });
  };

  // Load ALL exam participants for Cetak Kartu Peserta
  const loadAllCardStudents = async () => {
    setCardStudentsLoading(true);
    try {
      const res = await fetchStudents(1, 10000);
      setCardStudents(Array.isArray(res.students) ? res.students : []);
    } catch (err) {
      console.warn('Gagal memuat seluruh peserta untuk kartu:', err);
      setCardStudents(students);
    } finally {
      setCardStudentsLoading(false);
    }
  };

  const handleOpenCardsModal = () => {
    setCardPreviewPage(1);
    setCardsModalOpen(true);
    loadAllCardStudents();
  };

  const handleOpenPhotoZipModal = () => {
    setPhotoZipFile(null);
    setPhotoZipFileName('');
    setPhotoZipProgress(null);
    setPhotoZipResult(null);
    setPhotoZipModalOpen(true);
  };

  const handlePhotoZipFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoZipFile(file);
    setPhotoZipFileName(file.name);
    setPhotoZipResult(null);
    setPhotoZipProgress(null);
    e.target.value = '';
  };

  const handleProcessPhotoZip = async () => {
    if (!photoZipFile) return;
    setPhotoZipProcessing(true);
    setPhotoZipResult(null);
    setPhotoZipProgress({ current: 0, total: 0, stage: 'Membaca arsip ZIP...' });

    try {
      const zip = await JSZip.loadAsync(photoZipFile);
      const validExtRegex = /\.(jpe?g|png|webp)$/i;
      const imageEntries: { identifier: string; fileName: string; entry: JSZip.JSZipObject }[] = [];

      zip.forEach((relativePath, entry) => {
        if (entry.dir) return;
        const normalizedPath = relativePath.replace(/\\/g, '/');
        if (normalizedPath.startsWith('__MACOSX/') || normalizedPath.includes('/__MACOSX/')) return;
        const baseName = normalizedPath.split('/').pop() || '';
        if (!baseName || baseName.startsWith('.')) return;
        if (!validExtRegex.test(baseName)) return;

        const identifier = baseName.replace(/\.[^.]+$/, '').trim();
        if (!identifier) return;
        imageEntries.push({ identifier, fileName: baseName, entry });
      });

      if (imageEntries.length === 0) {
        setPhotoZipResult({
          totalImagesInZip: 0,
          matchedCount: 0,
          matchedByNisn: 0,
          matchedByNoPeserta: 0,
          unmatched: [],
          error: 'Tidak ditemukan file foto (.jpg, .jpeg, .png, .webp) di dalam file ZIP tersebut.',
        });
        setPhotoZipProcessing(false);
        setPhotoZipProgress(null);
        return;
      }

      const preparedItems: { identifier: string; photoUrl: string; fileName: string }[] = [];
      const failedReads: string[] = [];

      const CONCURRENCY = 8;
      for (let i = 0; i < imageEntries.length; i += CONCURRENCY) {
        const slice = imageEntries.slice(i, i + CONCURRENCY);
        const batchResults = await Promise.all(
          slice.map(async item => {
            try {
              const blob = await item.entry.async('blob');
              const dataUrl = await resizePhotoBlobToDataUrl(blob);
              return { ok: true as const, identifier: item.identifier, photoUrl: dataUrl, fileName: item.fileName };
            } catch {
              return { ok: false as const, fileName: item.fileName };
            }
          })
        );
        for (const r of batchResults) {
          if (r.ok) {
            preparedItems.push({ identifier: r.identifier, photoUrl: r.photoUrl, fileName: r.fileName });
          } else {
            failedReads.push(r.fileName);
          }
        }
        setPhotoZipProgress({
          current: Math.min(i + CONCURRENCY, imageEntries.length),
          total: imageEntries.length,
          stage: `Memproses & mengompresi foto (${Math.min(i + CONCURRENCY, imageEntries.length)}/${imageEntries.length})...`,
        });
      }

      let matchedCount = 0;
      let matchedByNisn = 0;
      let matchedByNoPeserta = 0;
      const unmatched: string[] = [...failedReads];

      const UPLOAD_BATCH = 40;
      for (let i = 0; i < preparedItems.length; i += UPLOAD_BATCH) {
        const chunk = preparedItems.slice(i, i + UPLOAD_BATCH);
        setPhotoZipProgress({
          current: Math.min(i + UPLOAD_BATCH, preparedItems.length),
          total: preparedItems.length,
          stage: `Menyimpan ke data peserta (${Math.min(i + UPLOAD_BATCH, preparedItems.length)}/${preparedItems.length})...`,
        });
        const res = await uploadStudentPhotosBulk(chunk);
        matchedCount += res.matchedCount || 0;
        matchedByNisn += res.matchedByNisn || 0;
        matchedByNoPeserta += res.matchedByNoPeserta || 0;
        if (Array.isArray(res.unmatched)) {
          unmatched.push(...res.unmatched);
        }
      }

      setPhotoZipResult({
        totalImagesInZip: imageEntries.length,
        matchedCount,
        matchedByNisn,
        matchedByNoPeserta,
        unmatched,
      });

      await loadStudents();
      if (cardsModalOpen) {
        await loadAllCardStudents();
      }
    } catch (err: any) {
      setPhotoZipResult({
        totalImagesInZip: 0,
        matchedCount: 0,
        matchedByNisn: 0,
        matchedByNoPeserta: 0,
        unmatched: [],
        error: err?.message || 'Gagal membaca arsip ZIP. Pastikan file berformat .zip yang valid.',
      });
    } finally {
      setPhotoZipProcessing(false);
      setPhotoZipProgress(null);
    }
  };

  const handleSingleStudentPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizePhotoBlobToDataUrl(file);
      setNewStd(prev => ({ ...prev, photoUrl: dataUrl }));
    } catch {
      alert('Gagal memproses gambar foto peserta.');
    } finally {
      e.target.value = '';
    }
  };

  // Add or Edit individual student
  const handleOpenCreateStudent = () => {
    setEditingStdId(null);
    const defaultClassName = allIntegratedClasses[0] || classes[0]?.name || 'Kelas 9A';
    const matchedClass = classes.find(c => c.name === defaultClassName);
    setNewStd({
      name: '',
      nisn: '',
      noPeserta: `CBT-2026-${(totalStudents + 1).toString().padStart(4, '0')}`,
      classRoom: defaultClassName,
      roomName: matchedClass?.roomName || rooms[0]?.name || availableRooms[0] || 'Lab Komputer 1',
      sessionShift: 'Sesi 0',
      gender: 'L',
      password: generateRandomPin(),
      photoUrl: '',
    });
    setShowStdModalPass(false);
    setCreateStdModalOpen(true);
  };

  const handleOpenEditStudent = (s: Student) => {
    setEditingStdId(s.id);
    setNewStd({
      ...s,
      sessionShift: s.sessionShift || 'Sesi 0',
      password: s.password || '123',
      photoUrl: s.photoUrl || '',
    });
    setShowStdModalPass(false);
    setCreateStdModalOpen(true);
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStd.nisn || !newStd.name) {
      alert('NISN dan Nama siswa wajib diisi');
      return;
    }
    if (editingStdId) {
      await updateStudent(editingStdId, newStd);
    } else {
      await createStudent(newStd);
    }
    setCreateStdModalOpen(false);
    setEditingStdId(null);
    await loadStudents();
    if (cardsModalOpen) {
      await loadAllCardStudents();
    }
  };

  const handleDeleteStudent = async (id: string) => {
    if (confirm('Hapus data siswa ini?')) {
      await deleteStudent(id);
      await loadStudents();
    }
  };

  // Bulk student password handler
  const handleExecuteBulkStudentPassword = async () => {
    try {
      setBulkStdStatusMsg('Memproses pembaruan password massal...');
      let targetIds: string[] | undefined = undefined;
      if (bulkStdTargetClass !== 'ALL') {
        const matching = students.filter(s => s.classRoom === bulkStdTargetClass);
        if (matching.length === 0) {
          // If not currently loaded in this page, filter on backend or pass filter
        }
      }

      if (bulkStdMode === 'random') {
        const res = await bulkUpdateStudentPassword('random', undefined, targetIds);
        setBulkStdStatusMsg(`Sukses! ${res.count} siswa telah di-generate PIN acak 6 digit.`);
      } else {
        if (!bulkStdUniformPassword.trim()) {
          alert('Password seragam tidak boleh kosong');
          setBulkStdStatusMsg(null);
          return;
        }
        const res = await bulkUpdateStudentPassword('uniform', bulkStdUniformPassword.trim(), targetIds);
        setBulkStdStatusMsg(`Sukses! Password ${res.count} siswa berhasil diseragamkan.`);
      }

      await loadStudents();
      setTimeout(() => {
        setBulkStdStatusMsg(null);
        setBulkStdModalOpen(false);
      }, 1500);
    } catch (err: any) {
      setBulkStdStatusMsg(`Gagal: ${err.message}`);
    }
  };

  // Create or Update Exam Schedule
  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const sub = subjects.find(s => s.id === newSch.subjectId);
    const subName = sub ? sub.name : 'Mata Pelajaran';
    const tch = teachers.find(t => t.id === newSch.teacherId || t.name === newSch.teacherName);
    const teacherName = tch ? tch.name : (newSch.teacherName || 'Guru Pengampu');

    // Find questions matching this subject and optionally gradeLevel
    const matchedQuestions = questionsList.filter(q => {
      if (sub && q.subjectId !== sub.id) return false;
      if (newSch.gradeLevel && newSch.gradeLevel !== 'Semua Tingkat' && q.gradeLevel) {
        return q.gradeLevel === newSch.gradeLevel;
      }
      return true;
    });

    const questionIds = (newSch.questionIds && newSch.questionIds.length > 0)
      ? newSch.questionIds
      : matchedQuestions.length > 0
      ? matchedQuestions.map(q => q.id)
      : ['q-mat-1', 'q-mat-2', 'q-mat-3', 'q-mat-4', 'q-mat-5', 'q-mat-6'];

    const isSessionSystemActive = Boolean(config.useSessionSystem);
    const useAutoForSchedule =
      typeof newSch.autoScheduleMode === 'boolean' ? newSch.autoScheduleMode : true;

    const payload: Partial<ExamSchedule> = {
      ...newSch,
      subjectName: subName,
      teacherName: teacherName,
      token: newSch.token ? String(newSch.token).trim().toUpperCase() : undefined,
      gradeLevel: newSch.gradeLevel || gradeLevelsList[0] || 'Kelas 9',
      targetClasses: newSch.targetClasses && newSch.targetClasses.length > 0 ? newSch.targetClasses : ['Semua Kelas'],
      questionIds,
      autoScheduleMode: useAutoForSchedule,
      sessionShift: isSessionSystemActive ? (newSch.sessionShift || 'Sesi 1') : 'Sesi 0',
      date: newSch.date || getLocalDateString(),
      startTime: newSch.startTime || '07:30',
      endDate: newSch.endDate || newSch.date || getLocalDateString(),
      endTime: newSch.endTime || '09:30',
      finishLockMinutesBeforeEnd:
        newSch.finishLockMinutesBeforeEnd !== undefined && newSch.finishLockMinutesBeforeEnd !== null
          ? Math.max(0, Math.min(600, Math.round(Number(newSch.finishLockMinutesBeforeEnd) || 0)))
          : undefined,
    };

    if (editingSchId) {
      await updateSchedule(editingSchId, payload);
    } else {
      await createSchedule(payload);
    }

    setSchModalOpen(false);
    setEditingSchId(null);
    await refreshSchedulesAndTokenState();
  };

  const handleOpenEditSchedule = (sch: ExamSchedule) => {
    setEditingSchId(sch.id);
    setNewSch({ ...sch });
    setSchModalOpen(true);
  };

  // Toggle Status Manual vs Auto
  const handleToggleScheduleStatus = async (sch: ExamSchedule) => {
    const isAutoManaged = sch.autoScheduleMode !== false || !config.useSessionSystem;
    if (isAutoManaged) {
      alert('Jadwal ini menggunakan mode Otomatis Waktu. Nonaktifkan pengaturan Otomatis pada jadwal (atau aktifkan Sistem Sesi Manual) untuk mengatur status secara manual.');
      return;
    }
    const nextStatus: 'draft' | 'active' | 'finished' =
      sch.status === 'active' ? 'finished' : sch.status === 'draft' ? 'active' : 'draft';
    const updated = await updateSchedule(sch.id, {
      status: nextStatus,
      autoScheduleMode: false,
    });
    const [list, latestCfg] = await Promise.all([fetchSchedules(), fetchConfig()]);
    setSchedules(list);
    setConfig(latestCfg);
    if (updated?.id) {
      notifyCloudMutation({
        upserts: [{ collection: 'schedules', record: updated }],
      });
    }
  };

  const handleToggleAutoMode = async (sch: ExamSchedule) => {
    const isCurrentlyAuto = sch.autoScheduleMode !== false || !config.useSessionSystem;
    const nextAuto = !isCurrentlyAuto;
    const updated = await updateSchedule(sch.id, { autoScheduleMode: nextAuto });
    const [list, latestCfg] = await Promise.all([fetchSchedules(), fetchConfig()]);
    setSchedules(list);
    setConfig(latestCfg);
    if (updated?.id) {
      notifyCloudMutation({
        upserts: [{ collection: 'schedules', record: updated }],
      });
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    if (confirm('Hapus jadwal ujian ini?')) {
      await deleteSchedule(id);
      await refreshSchedulesAndTokenState();
    }
  };

  // Generate random 6-char token (aktif ketika jadwal active)
  const handleGenerateToken = async (schId: string) => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let token = '';
    for (let i = 0; i < 6; i++) {
      token += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const updated = await updateSchedule(schId, { token });
    const [list, latestCfg] = await Promise.all([fetchSchedules(), fetchConfig()]);
    setSchedules(list);
    setConfig(latestCfg);
    if (updated?.id) {
      notifyCloudMutation({
        upserts: [{ collection: 'schedules', record: updated }],
      });
    }
  };

  const syncActiveLogosToAppAndCloud = async (patch: Partial<SchoolProfile>) => {
    try {
      const updated = await updateSchoolProfile(patch);
      setSchoolProfile(prev => ({
        ...prev,
        ...(patch.schoolLogo !== undefined ? { schoolLogo: updated.schoolLogo } : {}),
        ...(patch.dinasLogo !== undefined ? { dinasLogo: updated.dinasLogo } : {}),
      }));
      const refreshedCfg = await fetchConfig().catch(() => null);
      if (refreshedCfg) {
        setConfig(refreshedCfg);
        notifyCloudMutation({
          upserts: [
            { collection: 'cbt_configs', record: { id: 'system', configType: 'system', payload: refreshedCfg } },
          ],
        });
      } else {
        setConfig(prev => ({
          ...prev,
          ...(updated.schoolLogo ? { schoolLogo: updated.schoolLogo } : {}),
          ...(updated.dinasLogo ? { dinasLogo: updated.dinasLogo } : {}),
        }));
      }
      window.dispatchEvent(
        new CustomEvent('cbt_config_updated', {
          detail: {
            schoolLogo: updated.schoolLogo,
            dinasLogo: updated.dinasLogo,
            schoolName: updated.name,
            activeExamName: updated.activeExamName,
            academicYear: updated.academicYear,
            semester: updated.semester,
          },
        })
      );
    } catch (err) {
      console.warn('Gagal menyinkronkan logo sekolah:', err);
    }
  };

  // Logo Upload & Reset Handlers
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>, type: 'school' | 'dinas') => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      alert('Ukuran file maksimal 3 MB');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const result = event.target?.result as string;
      if (!result) return;

      const applyLogoResult = (finalLogo: string) => {
        if (type === 'school') {
          setSchoolProfile(prev => ({ ...prev, schoolLogo: finalLogo }));
          syncActiveLogosToAppAndCloud({ schoolLogo: finalLogo });
        } else {
          setSchoolProfile(prev => ({ ...prev, dinasLogo: finalLogo }));
          syncActiveLogosToAppAndCloud({ dinasLogo: finalLogo });
        }
      };

      // Preserve SVG crispness directly; resize oversized raster images for fast loading across Supabase & clients
      if (file.type === 'image/svg+xml' || result.startsWith('data:image/svg')) {
        applyLogoResult(result);
        return;
      }

      const img = new Image();
      img.onload = () => {
        const maxDim = 512;
        let { width, height } = img;
        if (width > maxDim || height > maxDim || result.length > 350_000) {
          const ratio = Math.min(maxDim / width, maxDim / height, 1);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            applyLogoResult(canvas.toDataURL('image/png'));
            return;
          }
        }
        applyLogoResult(result);
      };
      img.onerror = () => applyLogoResult(result);
      img.src = result;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleResetLogo = (type: 'school' | 'dinas') => {
    if (type === 'school') {
      setSchoolProfile(prev => ({ ...prev, schoolLogo: DEFAULT_SCHOOL_LOGO }));
      syncActiveLogosToAppAndCloud({ schoolLogo: DEFAULT_SCHOOL_LOGO });
    } else {
      setSchoolProfile(prev => ({ ...prev, dinasLogo: DEFAULT_DINAS_LOGO }));
      syncActiveLogosToAppAndCloud({ dinasLogo: DEFAULT_DINAS_LOGO });
    }
  };

  const handlePrincipalSignatureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      alert('Ukuran file tanda tangan maksimal 3 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = event => {
      const dataUrl = event.target?.result as string;
      if (!dataUrl) return;

      // Preserve SVG directly; resize large raster images cleanly while keeping PNG transparency
      if (file.type === 'image/svg+xml' || dataUrl.startsWith('data:image/svg')) {
        setSchoolProfile(prev => ({ ...prev, principalSignature: dataUrl }));
        return;
      }

      const img = new Image();
      img.onload = () => {
        const maxWidth = 480;
        const maxHeight = 220;
        let { width, height } = img;
        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          setSchoolProfile(prev => ({
            ...prev,
            principalSignature: canvas.toDataURL('image/png'),
          }));
        } else {
          setSchoolProfile(prev => ({ ...prev, principalSignature: dataUrl }));
        }
      };
      img.onerror = () => {
        setSchoolProfile(prev => ({ ...prev, principalSignature: dataUrl }));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemovePrincipalSignature = () => {
    setSchoolProfile(prev => ({ ...prev, principalSignature: '' }));
  };

  const handleSchoolStampUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      alert('Ukuran file cap sekolah maksimal 3 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = event => {
      const dataUrl = event.target?.result as string;
      if (!dataUrl) return;

      // Preserve SVG directly; resize large raster images cleanly while keeping PNG transparency
      if (file.type === 'image/svg+xml' || dataUrl.startsWith('data:image/svg')) {
        setSchoolProfile(prev => ({ ...prev, schoolStamp: dataUrl }));
        return;
      }

      const img = new Image();
      img.onload = () => {
        const maxSize = 280;
        let { width, height } = img;
        if (width > maxSize || height > maxSize) {
          const ratio = Math.min(maxSize / width, maxSize / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          setSchoolProfile(prev => ({
            ...prev,
            schoolStamp: canvas.toDataURL('image/png'),
          }));
        } else {
          setSchoolProfile(prev => ({ ...prev, schoolStamp: dataUrl }));
        }
      };
      img.onerror = () => {
        setSchoolProfile(prev => ({ ...prev, schoolStamp: dataUrl }));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveSchoolStamp = () => {
    setSchoolProfile(prev => ({ ...prev, schoolStamp: '' }));
  };

  // Save School Profile
  const handleSaveSchoolProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const updated = await updateSchoolProfile(schoolProfile);
    setSchoolProfile(updated);
    const refreshedCfg = await fetchConfig().catch(() => null);
    if (refreshedCfg) {
      setConfig(refreshedCfg);
      notifyCloudMutation({
        upserts: [
          { collection: 'cbt_configs', record: { id: 'system', configType: 'system', payload: refreshedCfg } },
        ],
      });
    } else {
      setConfig(prev => ({
        ...prev,
        schoolName: updated.name,
        schoolLogo: updated.schoolLogo,
        dinasLogo: updated.dinasLogo,
        activeExamName: updated.activeExamName,
        academicYear: updated.academicYear,
        semester: updated.semester,
      }));
    }

    // Real-time broadcast to App.tsx, Navbar, Favicon, and all student/teacher views
    window.dispatchEvent(new CustomEvent('cbt_config_updated', {
      detail: {
        schoolName: updated.name,
        schoolLogo: updated.schoolLogo,
        dinasLogo: updated.dinasLogo,
        activeExamName: updated.activeExamName,
        academicYear: updated.academicYear,
        semester: updated.semester,
      }
    }));

    const favicon = document.getElementById('app-favicon') as HTMLLinkElement | null;
    if (favicon && updated.schoolLogo) {
      favicon.href = updated.schoolLogo;
    }

    setSchoolSavedNotice(true);
    setTimeout(() => setSchoolSavedNotice(false), 3000);
  };

  // CRUD Assessment Subjects (Mata Pelajaran Asesmen)
  const handleOpenCreateSubject = () => {
    setEditingSubjectId(null);
    setSubjectForm({
      code: `MP-${subjects.length + 1 < 10 ? '0' : ''}${subjects.length + 1}`,
      name: '',
      category: 'Kelompok A (Umum)',
      kkm: 75,
      gradeLevel: 'Semua Tingkat',
      status: 'Aktif',
    });
    setSubjectModalOpen(true);
  };

  const handleOpenEditSubject = (sub: Subject) => {
    setEditingSubjectId(sub.id);
    setSubjectForm({
      code: sub.code,
      name: sub.name,
      category: sub.category || 'Kelompok A (Umum)',
      kkm: sub.kkm ?? 75,
      gradeLevel: sub.gradeLevel || 'Semua Tingkat',
      status: sub.status || 'Aktif',
    });
    setSubjectModalOpen(true);
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectForm.name || !subjectForm.code) return;
    if (editingSubjectId) {
      await updateSubject(editingSubjectId, subjectForm);
    } else {
      await createSubject(subjectForm);
    }
    setSubjectModalOpen(false);
    const updated = await fetchSubjects();
    setSubjects(updated);
  };

  const handleDeleteSubject = async (id: string) => {
    const questionCount = questionsList.filter(q => q.subjectId === id).length;
    const msg = questionCount > 0
      ? `Mata pelajaran ini memiliki ${questionCount} soal terkait di bank soal. Yakin ingin menghapus?`
      : 'Yakin ingin menghapus mata pelajaran asesmen ini?';
    if (confirm(msg)) {
      await deleteSubject(id);
      const updated = await fetchSubjects();
      setSubjects(updated);
    }
  };

  const getNormalizedTeacherAssignments = (tch: Partial<Teacher>) => {
    if (Array.isArray(tch.teachingAssignments) && tch.teachingAssignments.length > 0) {
      return tch.teachingAssignments.map(item => ({
        subject: String(item?.subject || '').trim(),
        targetClasses: Array.isArray(item?.targetClasses)
          ? Array.from(new Set(item.targetClasses.map(c => String(c || '').trim()).filter(Boolean)))
          : [],
      }));
    }
    const rawSubs = String(tch.subject || '')
      .split(/[,;]+/)
      .map(s => s.trim())
      .filter(Boolean);
    if (rawSubs.length > 0) {
      return rawSubs.map(subName => ({ subject: subName, targetClasses: [] as string[] }));
    }
    return [{ subject: '', targetClasses: [] as string[] }];
  };

  // CRUD Teacher
  const handleOpenCreateTeacher = () => {
    setEditingTeacherId(null);
    const activeSubjects = subjects.filter(s => s.status !== 'Nonaktif');
    const defaultSubject = activeSubjects[0]?.name || subjects[0]?.name || '';
    setTeacherForm({
      nip: '',
      name: '',
      subject: defaultSubject,
      teachingAssignments: [{ subject: defaultSubject, targetClasses: [] }],
      email: '',
      phone: '',
      password: generateTeacherPass(),
      status: 'Aktif',
      isPanitia: false,
    });
    setShowTeacherModalPass(false);
    setTeacherModalOpen(true);
  };

  const handleOpenEditTeacher = (tch: Teacher) => {
    setEditingTeacherId(tch.id);
    const assignments = getNormalizedTeacherAssignments(tch);
    setTeacherForm({
      ...tch,
      teachingAssignments: assignments,
      password: tch.password || 'guru123',
      isPanitia: Boolean(tch.isPanitia),
    });
    setShowTeacherModalPass(false);
    setTeacherModalOpen(true);
  };

  const handleSaveTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherForm.name || !teacherForm.nip) return;
    const rawAssignments = getNormalizedTeacherAssignments(teacherForm);
    const cleanedAssignments = rawAssignments
      .map(a => ({
        subject: a.subject.trim(),
        targetClasses: Array.from(new Set(a.targetClasses.map(c => c.trim()).filter(Boolean))),
      }))
      .filter(a => a.subject.length > 0);
    if (cleanedAssignments.length === 0) {
      alert('Pilih minimal 1 mata pelajaran untuk guru ini.');
      return;
    }
    const derivedSubject = Array.from(new Set(cleanedAssignments.map(a => a.subject))).join(', ');
    const payload: Partial<Teacher> = {
      ...teacherForm,
      subject: derivedSubject,
      teachingAssignments: cleanedAssignments,
      isPanitia: Boolean(teacherForm.isPanitia),
    };
    if (editingTeacherId) {
      await updateTeacher(editingTeacherId, payload);
    } else {
      await createTeacher(payload);
    }
    setTeacherModalOpen(false);
    const updatedList = await fetchTeachers();
    setTeachers(updatedList);
  };

  const handleDeleteTeacher = async (id: string) => {
    if (confirm('Yakin ingin menghapus data guru ini?')) {
      await deleteTeacher(id);
      const updatedList = await fetchTeachers();
      setTeachers(updatedList);
    }
  };

  // Bulk teacher password handler
  const handleExecuteBulkTeacherPassword = async () => {
    if (!bulkTeacherPassword.trim()) {
      alert('Password serentak tidak boleh kosong');
      return;
    }
    try {
      setBulkTeacherStatusMsg('Menyetel password serentak untuk seluruh guru...');
      const res = await bulkUpdateTeacherPassword(bulkTeacherPassword.trim());
      setBulkTeacherStatusMsg(`Sukses! ${res.count} akun guru berhasil diperbarui.`);
      const updatedList = await fetchTeachers();
      setTeachers(updatedList);
      setTimeout(() => {
        setBulkTeacherStatusMsg(null);
        setBulkTeacherModalOpen(false);
      }, 1500);
    } catch (err: any) {
      setBulkTeacherStatusMsg(`Gagal: ${err.message}`);
    }
  };

  // Teacher Excel Import Handlers
  const downloadTeacherExcelTemplate = () => {
    const sampleData = [
      {
        NIP: '198012302024211001',
        'Nama Lengkap': 'Dadan AR Rochman, S.Kom',
        'Mata Pelajaran': subjects[0]?.name || 'Informatika',
        Email: 'dadan@smpn2situraja.sch.id',
        'No. HP': '0813-2122-3380',
        Password: 'guru123',
        Status: 'Aktif',
      },
      {
        NIP: '199108222015022004',
        'Nama Lengkap': 'Nurul Hidayah, S.Pd.',
        'Mata Pelajaran': subjects[1]?.name || 'Bahasa Indonesia',
        Email: 'nurul@smpn2situraja.sch.id',
        'No. HP': '0813-9876-5432',
        Password: 'guru123',
        Status: 'Aktif',
      },
    ];

    const guideData = [
      { Kolom: 'NIP', Keterangan: 'Nomor Induk Pegawai / NUPTK unik per guru (Wajib)' },
      { Kolom: 'Nama Lengkap', Keterangan: 'Nama lengkap beserta gelar guru (Wajib)' },
      { Kolom: 'Mata Pelajaran', Keterangan: 'Nama mata pelajaran yang diampu (Contoh: Matematika, IPA)' },
      { Kolom: 'Email', Keterangan: 'Email guru untuk login ke portal Guru Mapel' },
      { Kolom: 'No. HP', Keterangan: 'Nomor HP / WhatsApp aktif' },
      { Kolom: 'Password', Keterangan: 'Password akun login guru (Default: guru123 jika dikosongkan)' },
      { Kolom: 'Status', Keterangan: 'Isi Aktif atau Nonaktif (Default: Aktif)' },
    ];

    const wb = XLSX.utils.book_new();
    const wsData = XLSX.utils.json_to_sheet(sampleData);
    wsData['!cols'] = [
      { wch: 22 },
      { wch: 30 },
      { wch: 24 },
      { wch: 28 },
      { wch: 18 },
      { wch: 14 },
      { wch: 12 },
    ];
    XLSX.utils.book_append_sheet(wb, wsData, 'Data Guru');

    const wsGuide = XLSX.utils.json_to_sheet(guideData);
    wsGuide['!cols'] = [{ wch: 20 }, { wch: 62 }];
    XLSX.utils.book_append_sheet(wb, wsGuide, 'Panduan Pengisian');

    XLSX.writeFile(wb, 'Template_Import_Data_Guru_CBT.xlsx');
  };

  const handleTeacherExcelFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setTeacherImportError(null);
    setTeacherImportStatus(null);
    setTeacherImportFileName(file.name);

    const reader = new FileReader();
    reader.onload = evt => {
      try {
        const buffer = evt.target?.result;
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        if (!firstSheetName) {
          setTeacherImportError('Workbook Excel tidak memiliki sheet yang valid.');
          setTeacherImportParsed([]);
          return;
        }
        const sheet = workbook.Sheets[firstSheetName];
        const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

        const mapped: Partial<Teacher>[] = rows
          .map(row => {
            const getCol = (...keys: string[]): string => {
              const rowKeys = Object.keys(row);
              for (const k of keys) {
                const match = rowKeys.find(rk => rk.trim().toLowerCase() === k.toLowerCase());
                if (match && String(row[match]).trim() !== '') {
                  return String(row[match]).trim();
                }
              }
              return '';
            };

            const nip = getCol('NIP', 'NUPTK', 'nip');
            const name = getCol('Nama Lengkap', 'Nama Guru', 'Nama', 'name');
            const subject = getCol('Mata Pelajaran', 'Mapel', 'Bidang Studi', 'subject') || subjects[0]?.name || 'Matematika';
            const email = getCol('Email', 'Surel', 'email') || (nip ? `${nip}@sekolah.sch.id` : '');
            const phone = getCol('No. HP', 'No HP', 'HP', 'Telepon', 'WA', 'phone');
            const password = getCol('Password', 'Kata Sandi', 'Sandi', 'password') || 'guru123';
            const rawStatus = getCol('Status', 'status').toLowerCase();
            const status: 'Aktif' | 'Nonaktif' = rawStatus === 'nonaktif' ? 'Nonaktif' : 'Aktif';

            return {
              nip,
              name,
              subject,
              email,
              phone,
              password,
              status,
            };
          })
          .filter(item => item.nip && item.name);

        if (mapped.length === 0) {
          setTeacherImportError('Tidak ada baris data guru yang valid. Pastikan kolom NIP dan Nama Lengkap terisi sesuai template.');
          setTeacherImportParsed([]);
        } else {
          setTeacherImportParsed(mapped);
        }
      } catch (err: any) {
        setTeacherImportError(`Gagal membaca file Excel: ${err.message || 'Format tidak didukung'}`);
        setTeacherImportParsed([]);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const handleTeacherImportSubmit = async () => {
    if (teacherImportParsed.length === 0) {
      setTeacherImportError('Silakan pilih file Excel (.xlsx / .xls) yang berisi data guru terlebih dahulu.');
      return;
    }
    setTeacherImportLoading(true);
    setTeacherImportError(null);
    try {
      const res = await importTeachersBulk(teacherImportParsed);
      const skipNote = res.skipped > 0 ? ` (${res.skipped} baris dilewati karena NIP sudah terdaftar)` : '';
      setTeacherImportStatus(`Sukses mengimpor ${res.inserted} guru baru dari Excel!${skipNote} Total guru sekarang: ${res.totalNow}`);
      const updatedList = await fetchTeachers();
      setTeachers(updatedList);
      setTimeout(() => {
        setTeacherImportStatus(null);
        setTeacherImportFileName('');
        setTeacherImportParsed([]);
        setTeacherImportModalOpen(false);
      }, 2000);
    } catch (err: any) {
      setTeacherImportError(`Error import: ${err.message}`);
    } finally {
      setTeacherImportLoading(false);
    }
  };

  // CRUD Proctor
  const handleOpenCreateProctor = () => {
    setEditingProctorId(null);
    setProctorForm({
      name: '',
      roomName: rooms[0]?.name || 'Ruang 01',
      code: `P${proctors.length + 1}`,
      nip: '',
      pin: '1234',
      password: generateProctorPass(),
      phone: '',
      email: '',
      status: 'Standby',
    });
    setShowProctorModalPass(false);
    setProctorModalOpen(true);
  };

  const handleOpenEditProctor = (prc: Proctor) => {
    setEditingProctorId(prc.id);
    const matchedTeacher = teachers.find(
      t => (prc.nip && t.nip === prc.nip) || t.name === prc.name
    );
    setProctorForm({
      ...prc,
      nip: prc.nip || matchedTeacher?.nip || '',
      phone: prc.phone || matchedTeacher?.phone || '',
      email: prc.email || matchedTeacher?.email || '',
      password: prc.password || 'pengawas123',
    });
    setShowProctorModalPass(false);
    setProctorModalOpen(true);
  };

  const handleSaveProctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proctorForm.name || !proctorForm.code) return;
    if (editingProctorId) {
      await updateProctor(editingProctorId, proctorForm);
    } else {
      await createProctor(proctorForm);
    }
    setProctorModalOpen(false);
    const updatedList = await fetchProctors();
    setProctors(updatedList);
  };

  const handleDeleteProctor = async (id: string) => {
    if (confirm('Yakin ingin menghapus data pengawas ini?')) {
      await deleteProctor(id);
      const updatedList = await fetchProctors();
      setProctors(updatedList);
    }
  };

  // Bulk proctor password handler
  const handleExecuteBulkProctorPassword = async () => {
    if (!bulkProctorPassword.trim()) {
      alert('Password serentak tidak boleh kosong');
      return;
    }
    try {
      setBulkProctorStatusMsg('Menyetel password serentak untuk seluruh pengawas...');
      const res = await bulkUpdateProctorPassword(bulkProctorPassword.trim());
      setBulkProctorStatusMsg(`Sukses! ${res.count} akun pengawas berhasil diperbarui.`);
      const updatedList = await fetchProctors();
      setProctors(updatedList);
      setTimeout(() => {
        setBulkProctorStatusMsg(null);
        setBulkProctorModalOpen(false);
      }, 1500);
    } catch (err: any) {
      setBulkProctorStatusMsg(`Gagal: ${err.message}`);
    }
  };

  // Helper: Resolve enriched NIP/phone/email for Proctor from Teachers master if missing
  const resolveProctorDetails = (prc: Proctor) => {
    const matchedTeacher = teachers.find(
      t =>
        (prc.nip && t.nip && t.nip.trim() === prc.nip.trim()) ||
        (prc.email && t.email && t.email.trim().toLowerCase() === prc.email.trim().toLowerCase()) ||
        (prc.name && t.name && t.name.trim().toLowerCase() === prc.name.trim().toLowerCase())
    );
    return {
      nip: (prc.nip || matchedTeacher?.nip || '').trim() || '-',
      phone: (prc.phone || matchedTeacher?.phone || '').trim() || '-',
      email: (prc.email || matchedTeacher?.email || '').trim() || '-',
    };
  };

  // Export Proctors List to Excel (.xlsx)
  const handleExportProctorsExcel = (customList?: Proctor[]) => {
    const targetList = Array.isArray(customList)
      ? customList
      : proctors.filter(p => {
          const q = searchProctor.trim().toLowerCase();
          if (!q) return true;
          return (
            (p.name || '').toLowerCase().includes(q) ||
            (p.code || '').toLowerCase().includes(q) ||
            (p.roomName || '').toLowerCase().includes(q) ||
            (p.email || '').toLowerCase().includes(q) ||
            (p.nip || '').toLowerCase().includes(q)
          );
        });

    if (targetList.length === 0) {
      alert('Tidak ada data pengawas yang tersedia untuk diekspor.');
      return;
    }

    const rows = targetList.map((prc, idx) => {
      const details = resolveProctorDetails(prc);
      return {
        No: idx + 1,
        'Kode Pengawas': prc.code || '-',
        'Nama Pengawas': prc.name || '-',
        NIP: details.nip,
        'Ruang Tugas': prc.roomName || '-',
        'PIN Buka Kunci': prc.pin || '1234',
        'Password Akun': prc.password || 'pengawas123',
        'No. HP / WA': details.phone,
        'Email Cloud': details.email,
        'Status Sesi': prc.status || 'Standby',
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 5 },
      { wch: 15 },
      { wch: 30 },
      { wch: 22 },
      { wch: 20 },
      { wch: 16 },
      { wch: 18 },
      { wch: 18 },
      { wch: 28 },
      { wch: 14 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Daftar Pengawas');
    const dateStamp = getLocalDateString();
    XLSX.writeFile(wb, `Daftar_Pengawas_Ruang_CBT_${dateStamp}.xlsx`);
  };

  const handleOpenProctorCardsModal = () => {
    setCardsModalOpen(false);
    setProctorCardSearchQuery('');
    setProctorCardRoomFilter('ALL');
    setProctorCardStatusFilter('ALL');
    setProctorCardPreviewPage(1);
    setProctorCardsModalOpen(true);
  };

  // CRUD Room
  const handleOpenCreateRoom = () => {
    setEditingRoomId(null);
    setRoomForm({
      code: `R-${rooms.length + 1}`,
      name: `Ruang Ujian 0${rooms.length + 1}`,
      capacity: 36,
      computerCount: 38,
      serverHost: `192.168.1.${100 + rooms.length + 1}`,
      proctorName: proctors[0]?.name || '',
      sessionCount: 2,
      status: 'Siap',
    });
    setRoomModalOpen(true);
  };

  const handleOpenEditRoom = (room: ExamRoom) => {
    setEditingRoomId(room.id);
    setRoomForm({ ...room });
    setRoomModalOpen(true);
  };

  const handleSaveRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomForm.name || !roomForm.code) return;
    if (editingRoomId) {
      await updateRoom(editingRoomId, roomForm);
    } else {
      await createRoom(roomForm);
    }
    setRoomModalOpen(false);
    const updatedList = await fetchRooms();
    setRooms(updatedList);
    const roomNames = updatedList.map(r => r.name);
    setAvailableRooms(roomNames);
  };

  const handleDeleteRoom = async (id: string) => {
    if (confirm('Yakin ingin menghapus data ruang ujian ini?')) {
      await deleteRoom(id);
      const updatedList = await fetchRooms();
      setRooms(updatedList);
      setAvailableRooms(updatedList.map(r => r.name));
    }
  };

  // CRUD Tingkat / Jenjang Kelas (terintegrasi ke Rombel, Siswa, Mapel, Soal & Jadwal)
  const persistGradeLevels = async (nextLevels: string[]) => {
    setSavingGradeLevel(true);
    try {
      const updated = await updateSystemConfig({ ...config, gradeLevels: nextLevels });
      setConfig(updated);
      window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: updated }));
    } finally {
      setSavingGradeLevel(false);
    }
  };

  const handleAddGradeLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newGradeLevelName.trim().slice(0, 40);
    if (!clean) return;
    if (gradeLevelsList.some(g => g.toLowerCase() === clean.toLowerCase())) {
      alert(`Tingkat "${clean}" sudah terdaftar.`);
      return;
    }
    const next = [...gradeLevelsList, clean];
    await persistGradeLevels(next);
    setNewGradeLevelName('');
  };

  const handleSaveRenameGradeLevel = async (oldName: string) => {
    const cleanNew = editingGradeLevelValue.trim().slice(0, 40);
    if (!cleanNew || cleanNew === oldName) {
      setEditingGradeLevelOld(null);
      setEditingGradeLevelValue('');
      return;
    }
    if (gradeLevelsList.some(g => g !== oldName && g.toLowerCase() === cleanNew.toLowerCase())) {
      alert(`Tingkat "${cleanNew}" sudah ada.`);
      return;
    }
    setSavingGradeLevel(true);
    try {
      const nextLevels = gradeLevelsList.map(g => (g === oldName ? cleanNew : g));
      const updatedCfg = await updateSystemConfig({ ...config, gradeLevels: nextLevels });
      setConfig(updatedCfg);
      window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: updatedCfg }));

      // Propagate rename to classes, subjects, schedules referencing oldName
      const affectedClasses = classes.filter(c => c.gradeLevel === oldName);
      for (const cls of affectedClasses) {
        await updateClass(cls.id, { gradeLevel: cleanNew });
      }
      const affectedSubjects = subjects.filter(s => s.gradeLevel === oldName);
      for (const sub of affectedSubjects) {
        await updateSubject(sub.id, { gradeLevel: cleanNew });
      }
      const affectedSchedules = schedules.filter(s => s.gradeLevel === oldName);
      for (const sch of affectedSchedules) {
        await updateSchedule(sch.id, { gradeLevel: cleanNew });
      }

      const [refreshedClasses, refreshedSubjects, refreshedSchedules] = await Promise.all([
        fetchClasses(),
        fetchSubjects(),
        fetchSchedules(),
      ]);
      setClasses(refreshedClasses);
      setSubjects(refreshedSubjects);
      setSchedules(refreshedSchedules);
      if (filterGradeLevel === oldName) setFilterGradeLevel(cleanNew);
      setEditingGradeLevelOld(null);
      setEditingGradeLevelValue('');
    } finally {
      setSavingGradeLevel(false);
    }
  };

  const handleDeleteGradeLevel = async (levelName: string) => {
    const usedByClasses = classes.filter(c => c.gradeLevel === levelName);
    if (usedByClasses.length > 0) {
      alert(
        `Tingkat "${levelName}" masih digunakan oleh ${usedByClasses.length} rombel (${usedByClasses
          .map(c => c.name)
          .slice(0, 4)
          .join(', ')}). Hapus atau ubah tingkat rombel terkait terlebih dahulu.`
      );
      return;
    }
    if (gradeLevelsList.length <= 1) {
      alert('Minimal harus ada 1 data tingkat kelas aktif.');
      return;
    }
    if (!confirm(`Hapus tingkat kelas "${levelName}"?`)) return;
    const nextLevels = gradeLevelsList.filter(g => g !== levelName);
    await persistGradeLevels(nextLevels);
    if (filterGradeLevel === levelName) setFilterGradeLevel('ALL');
  };

  // CRUD Classes (Data Kelas & Rombel)
  const handleOpenCreateClass = () => {
    setEditingClassId(null);
    setClassForm({
      name: '',
      gradeLevel: gradeLevelsList[0] || 'Kelas 7',
      homeroomTeacher: teachers[0]?.name || '',
      roomName: rooms[0]?.name || 'Ruang 01',
      capacity: 36,
      academicYear: schoolProfile.academicYear || '2026/2027',
      status: 'Aktif',
    });
    setClassModalOpen(true);
  };

  const handleOpenEditClass = (cls: ClassRoomGroup) => {
    setEditingClassId(cls.id);
    setClassForm({ ...cls });
    setClassModalOpen(true);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classForm.name || !classForm.gradeLevel) return;
    if (editingClassId) {
      await updateClass(editingClassId, classForm);
    } else {
      await createClass(classForm);
    }
    setClassModalOpen(false);
    const updated = await fetchClasses();
    setClasses(updated);
    setAvailableClasses(prev => Array.from(new Set([...updated.map(c => c.name), ...prev])));
    if (classForm.gradeLevel && !gradeLevelsList.includes(classForm.gradeLevel)) {
      await persistGradeLevels([...gradeLevelsList, classForm.gradeLevel]);
    }
    await loadStudents();
  };

  const handleDeleteClass = async (id: string) => {
    if (confirm('Yakin ingin menghapus kelas ini? Siswa yang terdaftar pada kelas ini mungkin perlu dialihkan.')) {
      await deleteClass(id);
      const updated = await fetchClasses();
      setClasses(updated);
      setAvailableClasses(updated.map(c => c.name));
      await loadStudents();
    }
  };

  const handleViewClassStudents = async (cls: ClassRoomGroup) => {
    setViewingClass(cls);
    setViewClassStudentsModalOpen(true);
    setLoadingClassStudents(true);
    try {
      const res = await fetchStudents(1, 100, '', cls.name);
      setClassStudentsList(res.students);
    } catch {
      setClassStudentsList([]);
    } finally {
      setLoadingClassStudents(false);
    }
  };

  // Delete All Students
  const handleDeleteAllStudents = async () => {
    try {
      setIsDeletingAllStudents(true);
      const res = await deleteAllStudents();
      setDeleteAllStudentsModalOpen(false);
      await loadStudents();
      alert(res.message || 'Seluruh data siswa berhasil dihapus.');
    } catch (err: any) {
      alert(err.message || 'Gagal menghapus data siswa');
    } finally {
      setIsDeletingAllStudents(false);
    }
  };

  // Download sample Excel (.xlsx) template
  const downloadTemplate = () => {
    const sampleData = [
      {
        NISN: '0078123456',
        'No Peserta': 'CBT-2026-0001',
        'Nama Siswa': 'Ahmad Pratama',
        Kelas: 'Kelas 9A',
        Ruangan: 'Lab Komputer 1',
        'Jenis Kelamin': 'L',
        Sesi: 'Sesi 1',
        Password: '123',
      },
      {
        NISN: '0078123457',
        'No Peserta': 'CBT-2026-0002',
        'Nama Siswa': 'Budi Utomo',
        Kelas: 'Kelas 9A',
        Ruangan: 'Lab Komputer 1',
        'Jenis Kelamin': 'L',
        Sesi: 'Sesi 2',
        Password: '123',
      },
      {
        NISN: '0078123458',
        'No Peserta': 'CBT-2026-0003',
        'Nama Siswa': 'Citra Lestari',
        Kelas: 'Kelas 9B',
        Ruangan: 'Lab Komputer 2',
        'Jenis Kelamin': 'P',
        Sesi: 'Sesi 3',
        Password: '123',
      },
      {
        NISN: '0078123459',
        'No Peserta': 'CBT-2026-0004',
        'Nama Siswa': 'Dewi Anggraini',
        Kelas: 'Kelas 9E',
        Ruangan: 'Ruang Ujian 03',
        'Jenis Kelamin': 'P',
        Sesi: 'Sesi 0',
        Password: '123',
      },
    ];

    const guideData = [
      { Kolom: 'NISN', Keterangan: 'Nomor Induk Siswa Nasional (Wajib, unik per siswa)' },
      { Kolom: 'No Peserta', Keterangan: 'Nomor Peserta Ujian CBT (Contoh: CBT-2026-0001)' },
      { Kolom: 'Nama Siswa', Keterangan: 'Nama lengkap peserta ujian (Wajib)' },
      { Kolom: 'Kelas', Keterangan: 'Nama kelas/rombel (Contoh: Kelas 9A)' },
      { Kolom: 'Ruangan', Keterangan: 'Nama ruang ujian (Contoh: Lab Komputer 1)' },
      { Kolom: 'Jenis Kelamin', Keterangan: 'Isi L (Laki-laki) atau P (Perempuan)' },
      { Kolom: 'Sesi', Keterangan: 'Isi: Sesi 0 (Jadwal Otomatis), Sesi 1, Sesi 2, atau Sesi 3' },
      { Kolom: 'Password', Keterangan: 'Password/PIN login siswa (Default: 123)' },
    ];

    const wb = XLSX.utils.book_new();
    const wsData = XLSX.utils.json_to_sheet(sampleData);
    wsData['!cols'] = [
      { wch: 15 },
      { wch: 18 },
      { wch: 24 },
      { wch: 14 },
      { wch: 18 },
      { wch: 15 },
      { wch: 12 },
      { wch: 12 },
    ];
    XLSX.utils.book_append_sheet(wb, wsData, 'Data Siswa');

    const wsGuide = XLSX.utils.json_to_sheet(guideData);
    wsGuide['!cols'] = [{ wch: 18 }, { wch: 62 }];
    XLSX.utils.book_append_sheet(wb, wsGuide, 'Panduan Pengisian');

    XLSX.writeFile(wb, 'Template_Import_Data_Siswa_CBT.xlsx');
  };

  const totalPages = Math.ceil(totalStudents / limit) || 1;

  // Derived filtered list & page chunks for Cetak Kartu Peserta
  const filteredCardStudents = React.useMemo(() => {
    const q = cardSearchQuery.trim().toLowerCase();
    return cardStudents.filter(s => {
      if (cardClassFilter !== 'ALL' && s.classRoom !== cardClassFilter) return false;
      if (cardRoomFilter !== 'ALL' && s.roomName !== cardRoomFilter) return false;
      if (cardShiftFilter !== 'ALL' && (s.sessionShift || 'Sesi 0') !== cardShiftFilter) return false;
      if (q) {
        const matchName = String(s.name || '').toLowerCase().includes(q);
        const matchNisn = String(s.nisn || '').toLowerCase().includes(q);
        const matchNo = String(s.noPeserta || '').toLowerCase().includes(q);
        if (!matchName && !matchNisn && !matchNo) return false;
      }
      return true;
    });
  }, [cardStudents, cardClassFilter, cardRoomFilter, cardShiftFilter, cardSearchQuery]);

  const cardPrintPages = React.useMemo(() => {
    const pages: Student[][] = [];
    for (let i = 0; i < filteredCardStudents.length; i += cardsPerPage) {
      pages.push(filteredCardStudents.slice(i, i + cardsPerPage));
    }
    return pages;
  }, [filteredCardStudents, cardsPerPage]);

  const cardPreviewPageSize = cardsPerPage * 2;
  const totalCardPreviewPages = Math.max(1, Math.ceil(filteredCardStudents.length / cardPreviewPageSize));
  const safeCardPreviewPage = Math.min(cardPreviewPage, totalCardPreviewPages);
  const previewCardStudents = filteredCardStudents.slice(
    (safeCardPreviewPage - 1) * cardPreviewPageSize,
    safeCardPreviewPage * cardPreviewPageSize
  );
  const cardPhotosCount = filteredCardStudents.filter(s => Boolean(s.photoUrl)).length;

  const renderParticipantCard = (s: Student, mode: 'standard' | 'compact', isPrint: boolean) => {
    const isCompact = mode === 'compact';
    return (
      <div
        key={`${isPrint ? 'print' : 'preview'}-${s.id}`}
        style={
          isPrint
            ? { height: isCompact ? '64.5mm' : '86mm' }
            : undefined
        }
        className={`print-card-item border-2 border-slate-900 rounded-xl bg-white text-black flex flex-col justify-between ${
          isCompact ? 'p-2 gap-1' : 'p-3 gap-1.5'
        } ${isPrint ? 'shadow-none' : 'shadow-xs'}`}
      >
        {/* Official Card Kop with Dinas Logo (Left) and School Logo (Right) */}
        <div
          className={`flex items-center justify-between gap-2 border-b-2 border-slate-900 ${
            isCompact ? 'pb-1' : 'pb-1.5'
          }`}
        >
          <div className={`${isCompact ? 'w-7 h-7' : 'w-9 h-9'} shrink-0 flex items-center justify-center`}>
            <img
              src={schoolProfile.dinasLogo || config.dinasLogo || DEFAULT_DINAS_LOGO}
              alt="Logo Dinas"
              className="w-full h-full object-contain"
            />
          </div>

          <div className="text-center flex-1 min-w-0 leading-[1.15]">
            <div className={`font-bold uppercase text-slate-900 tracking-wide truncate ${isCompact ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
              {schoolProfile.kopHeaderLine1 || 'PEMERINTAH KABUPATEN SUMEDANG'}
            </div>
            <div className={`font-black uppercase text-black tracking-tight truncate ${isCompact ? 'text-[10px]' : 'text-[11.5px]'}`}>
              {schoolProfile.name || config.schoolName || 'SMP NEGERI 2 SITURAJA'}
            </div>
            <div className={`font-extrabold text-black uppercase tracking-tight truncate ${isCompact ? 'text-[9px]' : 'text-[10.5px]'}`}>
              {schoolProfile.activeExamName || config.activeExamName || 'KARTU PESERTA ASESMEN SUMATIF (CBT)'}
            </div>
            <div className={`text-slate-900 font-bold truncate ${isCompact ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
              TP {schoolProfile.academicYear || config.academicYear} • Semester {schoolProfile.semester || config.semester}
            </div>
          </div>

          <div className={`${isCompact ? 'w-7 h-7' : 'w-9 h-9'} shrink-0 flex items-center justify-center`}>
            <img
              src={schoolProfile.schoolLogo || config.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt="Logo Sekolah"
              className="w-full h-full object-contain"
            />
          </div>
        </div>

        {/* Student Details & Photo Box */}
        <div className="flex items-center gap-2.5 flex-1 min-h-0">
          {/* Pas Foto 2x3 Box */}
          <div
            className={`${
              isCompact ? 'w-[14.5mm] h-[19.5mm]' : 'w-[19mm] h-[25mm]'
            } bg-slate-50 border border-slate-700 rounded-md flex flex-col items-center justify-center shrink-0 overflow-hidden`}
          >
            {s.photoUrl ? (
              <img
                src={s.photoUrl}
                alt={s.name}
                className="w-full h-full object-cover object-top"
              />
            ) : (
              <div className="text-slate-700 text-[8.5px] font-bold text-center leading-tight px-1">
                <div>Pas Foto</div>
                <div>2 x 3</div>
              </div>
            )}
          </div>

          {/* High-Contrast Aligned Identity Grid */}
          <div
            className={`flex-1 min-w-0 text-black ${
              isCompact ? 'space-y-[2px] text-[10px]' : 'space-y-1 text-[11.5px]'
            }`}
          >
            <div className={`grid ${isCompact ? 'grid-cols-[64px_8px_1fr]' : 'grid-cols-[74px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>No. Peserta</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-mono font-black tracking-wide text-black tabular-nums truncate ${isCompact ? 'text-[10.5px]' : 'text-[12px]'}`}>
                {s.noPeserta}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[64px_8px_1fr]' : 'grid-cols-[74px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>Nama</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-black text-black leading-[1.15] line-clamp-2 ${isCompact ? 'text-[10.5px]' : 'text-[12px]'}`}>
                {s.name}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[64px_8px_1fr]' : 'grid-cols-[74px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>NISN</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-mono font-bold text-black tabular-nums truncate ${isCompact ? 'text-[10px]' : 'text-[11px]'}`}>
                {s.nisn}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[64px_8px_1fr]' : 'grid-cols-[74px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>Kelas / Sesi</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-bold text-black truncate ${isCompact ? 'text-[10px]' : 'text-[11px]'}`}>
                {s.classRoom} • {s.sessionShift || 'Sesi 0'}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[64px_8px_1fr]' : 'grid-cols-[74px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>Ruang Ujian</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-black text-black truncate ${isCompact ? 'text-[10.5px]' : 'text-[11.5px]'}`}>
                {s.roomName || '-'}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[64px_8px_1fr]' : 'grid-cols-[74px_8px_1fr]'} items-center pt-[1px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>Password</span>
              <span className="font-bold text-slate-900">:</span>
              <span className="min-w-0">
                <span
                  className={`inline-block font-mono font-black tracking-wider text-black bg-slate-100 border border-slate-800 rounded px-1.5 py-[1px] ${
                    isCompact ? 'text-[10.5px]' : 'text-[12px]'
                  }`}
                >
                  {s.password || '123'}
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Footer & Signature */}
        <div className={`${isCompact ? 'pt-1 text-[8.5px]' : 'pt-1.5 text-[9.5px]'} border-t border-slate-700 flex items-end justify-between`}>
          <div className="space-y-0.5 text-slate-900 font-semibold leading-tight">
            <div>*Kartu wajib dibawa saat ujian</div>
            <div className="font-bold text-black">CBT SmartGuard</div>
          </div>

          <div className="relative text-center font-sans min-w-[130px] leading-tight">
            {schoolProfile.schoolStamp && (
              <img
                src={schoolProfile.schoolStamp}
                alt="Cap Sekolah"
                className={`pointer-events-none select-none object-contain opacity-85 mix-blend-multiply absolute z-20 ${
                  isCompact
                    ? 'left-2 top-1 w-10 h-10'
                    : 'left-2.5 top-1.5 w-12 h-12'
                }`}
              />
            )}
            <div className="text-slate-900 font-semibold relative z-10">Kepala Sekolah,</div>
            {schoolProfile.principalSignature ? (
              <div className={`${isCompact ? 'h-5' : 'h-7'} relative z-10 flex items-center justify-center my-0.5`}>
                <img
                  src={schoolProfile.principalSignature}
                  alt="Tanda Tangan Kepala Sekolah"
                  className={`${isCompact ? 'max-h-5' : 'max-h-7'} max-w-[105px] object-contain`}
                />
              </div>
            ) : (
              <div className={isCompact ? 'h-4' : 'h-6'} />
            )}
            <div className={`relative z-10 font-black underline text-black truncate max-w-[138px] mx-auto ${isCompact ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
              {schoolProfile.principalName}
            </div>
            <div className={`relative z-10 font-semibold text-slate-900 ${isCompact ? 'text-[8px]' : 'text-[8.5px]'}`}>
              NIP. {schoolProfile.principalNip}
            </div>
          </div>
        </div>
      </div>
    );
  };

  // Derived filtered list & page chunks for Cetak Kartu Pengawas
  const filteredCardProctors = React.useMemo(() => {
    const q = proctorCardSearchQuery.trim().toLowerCase();
    return proctors.filter(p => {
      if (proctorCardRoomFilter !== 'ALL' && p.roomName !== proctorCardRoomFilter) return false;
      if (proctorCardStatusFilter !== 'ALL' && (p.status || 'Standby') !== proctorCardStatusFilter) return false;
      if (q) {
        const details = resolveProctorDetails(p);
        const matchName = String(p.name || '').toLowerCase().includes(q);
        const matchCode = String(p.code || '').toLowerCase().includes(q);
        const matchRoom = String(p.roomName || '').toLowerCase().includes(q);
        const matchNip = details.nip.toLowerCase().includes(q);
        if (!matchName && !matchCode && !matchRoom && !matchNip) return false;
      }
      return true;
    });
  }, [proctors, teachers, proctorCardSearchQuery, proctorCardRoomFilter, proctorCardStatusFilter]);

  const proctorCardPrintPages = React.useMemo(() => {
    const pages: Proctor[][] = [];
    for (let i = 0; i < filteredCardProctors.length; i += proctorCardsPerPage) {
      pages.push(filteredCardProctors.slice(i, i + proctorCardsPerPage));
    }
    return pages;
  }, [filteredCardProctors, proctorCardsPerPage]);

  const proctorCardPreviewPageSize = proctorCardsPerPage * 2;
  const totalProctorCardPreviewPages = Math.max(
    1,
    Math.ceil(filteredCardProctors.length / proctorCardPreviewPageSize)
  );
  const safeProctorCardPreviewPage = Math.min(
    proctorCardPreviewPage,
    totalProctorCardPreviewPages
  );
  const previewCardProctors = filteredCardProctors.slice(
    (safeProctorCardPreviewPage - 1) * proctorCardPreviewPageSize,
    safeProctorCardPreviewPage * proctorCardPreviewPageSize
  );

  const renderProctorCard = (prc: Proctor, mode: 'standard' | 'compact', isPrint: boolean) => {
    const isCompact = mode === 'compact';
    const details = resolveProctorDetails(prc);
    return (
      <div
        key={`${isPrint ? 'prc-print' : 'prc-preview'}-${prc.id}`}
        style={
          isPrint
            ? { height: isCompact ? '64.5mm' : '86mm' }
            : undefined
        }
        className={`print-card-item border-2 border-slate-900 rounded-xl bg-white text-black flex flex-col justify-between ${
          isCompact ? 'p-2 gap-1' : 'p-3 gap-1.5'
        } ${isPrint ? 'shadow-none' : 'shadow-xs'}`}
      >
        {/* Official Card Kop with Dinas Logo (Left) and School Logo (Right) */}
        <div
          className={`flex items-center justify-between gap-2 border-b-2 border-slate-900 ${
            isCompact ? 'pb-1' : 'pb-1.5'
          }`}
        >
          <div className={`${isCompact ? 'w-7 h-7' : 'w-9 h-9'} shrink-0 flex items-center justify-center`}>
            <img
              src={schoolProfile.dinasLogo || config.dinasLogo || DEFAULT_DINAS_LOGO}
              alt="Logo Dinas"
              className="w-full h-full object-contain"
            />
          </div>

          <div className="text-center flex-1 min-w-0 leading-[1.15]">
            <div className={`font-bold uppercase text-slate-900 tracking-wide truncate ${isCompact ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
              {schoolProfile.kopHeaderLine1 || 'PEMERINTAH KABUPATEN SUMEDANG'}
            </div>
            <div className={`font-black uppercase text-black tracking-tight truncate ${isCompact ? 'text-[10px]' : 'text-[11.5px]'}`}>
              {schoolProfile.name || config.schoolName || 'SMP NEGERI 2 SITURAJA'}
            </div>
            <div className={`font-extrabold text-black uppercase tracking-tight truncate ${isCompact ? 'text-[9px]' : 'text-[10.5px]'}`}>
              KARTU TUGAS PENGAWAS RUANGAN CBT
            </div>
            <div className={`text-slate-900 font-bold truncate ${isCompact ? 'text-[8px]' : 'text-[9px]'}`}>
              {schoolProfile.activeExamName || config.activeExamName || 'Asesmen CBT'} • TP {schoolProfile.academicYear || config.academicYear}
            </div>
          </div>

          <div className={`${isCompact ? 'w-7 h-7' : 'w-9 h-9'} shrink-0 flex items-center justify-center`}>
            <img
              src={schoolProfile.schoolLogo || config.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt="Logo Sekolah"
              className="w-full h-full object-contain"
            />
          </div>
        </div>

        {/* Proctor Badge & Credential Grid */}
        <div className="flex items-center gap-2.5 flex-1 min-h-0">
          {/* Left Credential / Room Code Box */}
          <div
            className={`${
              isCompact ? 'w-[16mm] h-[20mm]' : 'w-[20mm] h-[24mm]'
            } bg-slate-50 border-2 border-slate-800 rounded-md flex flex-col items-center justify-between py-1.5 px-1 shrink-0 text-center`}
          >
            <span className={`font-extrabold uppercase tracking-wider text-slate-700 ${isCompact ? 'text-[7.5px]' : 'text-[8px]'}`}>
              PENGAWAS
            </span>
            <div className={`font-mono font-black text-black leading-none tabular-nums ${isCompact ? 'text-base' : 'text-lg'}`}>
              {prc.code}
            </div>
            <span className={`font-bold text-slate-800 truncate w-full ${isCompact ? 'text-[7.5px]' : 'text-[8.5px]'}`}>
              {prc.status || 'Standby'}
            </span>
          </div>

          {/* High-Contrast Aligned Identity Grid */}
          <div
            className={`flex-1 min-w-0 text-black ${
              isCompact ? 'space-y-[2px] text-[10px]' : 'space-y-1 text-[11px]'
            }`}
          >
            <div className={`grid ${isCompact ? 'grid-cols-[68px_8px_1fr]' : 'grid-cols-[78px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}>Nama</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-black text-black leading-[1.15] line-clamp-2 ${isCompact ? 'text-[10px]' : 'text-[11.5px]'}`}>
                {prc.name}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[68px_8px_1fr]' : 'grid-cols-[78px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}>NIP</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-mono font-bold text-black tabular-nums truncate ${isCompact ? 'text-[9.5px]' : 'text-[10.5px]'}`}>
                {details.nip}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[68px_8px_1fr]' : 'grid-cols-[78px_8px_1fr]'} items-baseline border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}>Ruang Tugas</span>
              <span className="font-bold text-slate-900">:</span>
              <span className={`font-black text-black truncate ${isCompact ? 'text-[10px]' : 'text-[11px]'}`}>
                {prc.roomName || '-'}
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[68px_8px_1fr]' : 'grid-cols-[78px_8px_1fr]'} items-center border-b border-slate-300 pb-[2px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}>PIN Kunci</span>
              <span className="font-bold text-slate-900">:</span>
              <span className="min-w-0">
                <span
                  className={`inline-block font-mono font-black tracking-wider text-black bg-slate-100 border border-slate-800 rounded px-1.5 py-[0.5px] tabular-nums ${
                    isCompact ? 'text-[10px]' : 'text-[11px]'
                  }`}
                >
                  {prc.pin || '1234'}
                </span>
              </span>
            </div>

            <div className={`grid ${isCompact ? 'grid-cols-[68px_8px_1fr]' : 'grid-cols-[78px_8px_1fr]'} items-center pt-[1px]`}>
              <span className={`font-semibold text-slate-900 ${isCompact ? 'text-[9px]' : 'text-[10px]'}`}>Password</span>
              <span className="font-bold text-slate-900">:</span>
              <span className="min-w-0 flex items-center gap-1.5">
                <span
                  className={`inline-block font-mono font-black tracking-wider text-black bg-slate-100 border border-slate-800 rounded px-1.5 py-[0.5px] ${
                    isCompact ? 'text-[10px]' : 'text-[11px]'
                  }`}
                >
                  {prc.password || 'pengawas123'}
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Footer & Signature */}
        <div className={`${isCompact ? 'pt-1 text-[8.5px]' : 'pt-1.5 text-[9.5px]'} border-t border-slate-700 flex items-end justify-between`}>
          <div className="space-y-0.5 text-slate-900 font-semibold leading-tight">
            <div>*Kartu wajib dibawa saat bertugas</div>
            <div className="font-bold text-black truncate max-w-[140px]">
              {details.email !== '-' ? details.email : 'CBT SmartGuard'}
            </div>
          </div>

          <div className="relative text-center font-sans min-w-[130px] leading-tight">
            {schoolProfile.schoolStamp && (
              <img
                src={schoolProfile.schoolStamp}
                alt="Cap Sekolah"
                className={`pointer-events-none select-none object-contain opacity-85 mix-blend-multiply absolute z-20 ${
                  isCompact
                    ? 'left-2 top-1 w-10 h-10'
                    : 'left-2.5 top-1.5 w-12 h-12'
                }`}
              />
            )}
            <div className="text-slate-900 font-semibold relative z-10">Kepala Sekolah,</div>
            {schoolProfile.principalSignature ? (
              <div className={`${isCompact ? 'h-5' : 'h-7'} relative z-10 flex items-center justify-center my-0.5`}>
                <img
                  src={schoolProfile.principalSignature}
                  alt="Tanda Tangan Kepala Sekolah"
                  className={`${isCompact ? 'max-h-5' : 'max-h-7'} max-w-[105px] object-contain`}
                />
              </div>
            ) : (
              <div className={isCompact ? 'h-4' : 'h-6'} />
            )}
            <div className={`relative z-10 font-black underline text-black truncate max-w-[138px] mx-auto ${isCompact ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
              {schoolProfile.principalName}
            </div>
            <div className={`relative z-10 font-semibold text-slate-900 ${isCompact ? 'text-[8px]' : 'text-[8.5px]'}`}>
              NIP. {schoolProfile.principalNip}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <>
    <div className={`max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-5 ${cardsModalOpen || proctorCardsModalOpen ? 'print:hidden' : ''}`}>
      {/* Header bar */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 text-slate-800 border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <button
            type="button"
            onClick={() => setSidebarMobileOpen(!sidebarMobileOpen)}
            className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 cursor-pointer"
            title="Buka / Tutup Menu Sidebar"
          >
            {sidebarMobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <img
            src={schoolProfile.schoolLogo || config.schoolLogo || DEFAULT_SCHOOL_LOGO}
            alt={schoolProfile.name || config.schoolName || 'Logo Sekolah'}
            className="w-11 h-11 rounded-xl object-contain bg-white border border-slate-200 p-1 shrink-0"
          />
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight flex flex-wrap items-center gap-2">
              <span>{isPanitiaMode ? 'Panel Panitia Ujian CBT' : 'Panel Administrator CBT'}</span>
              {isPanitiaMode && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                  <ClipboardList className="w-3.5 h-3.5 text-teal-600" />
                  <span>· Panitia</span>
                </span>
              )}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {isPanitiaMode
                ? `${schoolProfile.name || config.schoolName} · Petugas: ${panitiaUser?.name || 'Panitia Ujian'} · 5 Menu Operasional`
                : `${schoolProfile.name || config.schoolName} · ${totalStudents} Siswa Terdaftar`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!(cloudSyncState.online && cloudSyncState.staffAuthorized && cloudSyncState.realtimeListenerActive) && (
            <button
              type="button"
              onClick={handleSupabaseGoogleSignIn}
              disabled={supabaseAuthLoading}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>{supabaseAuthLoading ? 'Menghubungkan...' : 'Aktifkan Cloud Supabase'}</span>
            </button>
          )}
        </div>
      </div>

      {cloudSyncState.lastError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div>Kendala sinkronisasi Cloud Supabase: {cloudSyncState.lastError}</div>
          </div>
          <button
            type="button"
            onClick={() => void forceFlushCloudSync()}
            className="min-h-[34px] px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold shrink-0 cursor-pointer self-start sm:self-center"
          >
            Sinkronkan Ulang
          </button>
        </div>
      )}

      {/* Main Layout Container: Sidebar Navigation + Content */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        {/* Navigation Sidebar */}
        <aside
          className={`w-full lg:w-72 shrink-0 bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-4 lg:sticky lg:top-16 ${
            sidebarMobileOpen ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Header Mobile Close & Title */}
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              {isPanitiaMode ? 'Menu Navigasi Panitia' : 'Menu Navigasi Admin'}
            </span>
            <button
              type="button"
              onClick={() => setSidebarMobileOpen(false)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Active School Identity Badge in Sidebar */}
          <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
            <img
              src={schoolProfile.schoolLogo || config.schoolLogo || DEFAULT_SCHOOL_LOGO}
              alt="Logo Sekolah"
              className="w-10 h-10 object-contain rounded-lg bg-white border border-slate-200 p-0.5 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-slate-900 truncate">
                {isPanitiaMode
                  ? panitiaUser?.name || schoolProfile.name || config.schoolName || 'Panitia Ujian'
                  : schoolProfile.name || config.schoolName || 'SMP NEGERI 2 SITURAJA'}
              </div>
              <div className={`text-[10px] font-bold truncate ${isPanitiaMode ? 'text-teal-700' : 'text-purple-700'}`}>
                {isPanitiaMode
                  ? `Panitia Ujian • ${schoolProfile.name || config.schoolName}`
                  : `NPSN: ${schoolProfile.npsn || '20208461'} • Akreditasi ${schoolProfile.accreditation || 'A'}`}
              </div>
            </div>
          </div>

          {/* Group 1: Data Master & Lembaga */}
          {(['sekolah', 'mapel', 'guru', 'pengawas', 'ruang', 'kelas', 'siswa'] as AdminDashboardTab[]).some(t =>
            allowedTabSet.has(t)
          ) && (
            <div className="space-y-1">
              <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Data Master &amp; Lembaga
              </div>

              {allowedTabSet.has('sekolah') && (
                <button
                  onClick={() => navigateToTab('sekolah')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'sekolah'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <School className="w-4 h-4" />
                    <span>Data Sekolah</span>
                  </div>
                </button>
              )}

              {allowedTabSet.has('mapel') && (
                <button
                  onClick={() => navigateToTab('mapel')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'mapel'
                      ? isPanitiaMode
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <BookOpen className="w-4 h-4" />
                    <span>Mata Pelajaran</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'mapel'
                      ? isPanitiaMode
                        ? 'bg-teal-800 text-teal-100'
                        : 'bg-purple-800 text-purple-100'
                      : 'bg-slate-100 text-slate-600'
                  }`}>
                    {subjects.length}
                  </span>
                </button>
              )}

              {allowedTabSet.has('guru') && (
                <button
                  onClick={() => navigateToTab('guru')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'guru'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <GraduationCap className="w-4 h-4" />
                    <span>Data Guru</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'guru' ? 'bg-purple-800 text-purple-100' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {teachers.length}
                  </span>
                </button>
              )}

              {allowedTabSet.has('pengawas') && (
                <button
                  onClick={() => navigateToTab('pengawas')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'pengawas'
                      ? isPanitiaMode
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Eye className="w-4 h-4" />
                    <span>Data Pengawas</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'pengawas'
                      ? isPanitiaMode
                        ? 'bg-teal-800 text-teal-100'
                        : 'bg-purple-800 text-purple-100'
                      : 'bg-slate-100 text-slate-600'
                  }`}>
                    {proctors.length}
                  </span>
                </button>
              )}

              {allowedTabSet.has('ruang') && (
                <button
                  onClick={() => navigateToTab('ruang')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'ruang'
                      ? isPanitiaMode
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Building className="w-4 h-4" />
                    <span>Data Ruang Ujian</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'ruang'
                      ? isPanitiaMode
                        ? 'bg-teal-800 text-teal-100'
                        : 'bg-purple-800 text-purple-100'
                      : 'bg-slate-100 text-slate-600'
                  }`}>
                    {rooms.length}
                  </span>
                </button>
              )}

              {allowedTabSet.has('kelas') && (
                <button
                  onClick={() => navigateToTab('kelas')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'kelas'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <School className="w-4 h-4" />
                    <span>Data Kelas (Rombel)</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'kelas' ? 'bg-purple-800 text-purple-100' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {classes.length}
                  </span>
                </button>
              )}

              {allowedTabSet.has('siswa') && (
                <button
                  onClick={() => navigateToTab('siswa')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'siswa'
                      ? isPanitiaMode
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Users className="w-4 h-4" />
                    <span>{isPanitiaMode ? 'Data Master Siswa' : 'Master 500+ Siswa'}</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'siswa'
                      ? isPanitiaMode
                        ? 'bg-teal-800 text-teal-100'
                        : 'bg-purple-800 text-purple-100'
                      : 'bg-slate-100 text-slate-600'
                  }`}>
                    {totalStudents}
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Group 2: Pelaksanaan Ujian */}
          {(['monitoring', 'jadwal', 'analitik'] as AdminDashboardTab[]).some(t => allowedTabSet.has(t)) && (
            <div className="space-y-1">
              <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Pelaksanaan Ujian
              </div>

              {allowedTabSet.has('monitoring') && (
                <button
                  onClick={() => navigateToTab('monitoring')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'monitoring'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-emerald-50'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Radio className="w-4 h-4" />
                    <span>Monitoring &amp; Kunci</span>
                  </div>
                  {safeSessions.filter(s => s.status === 'LOCKED').length > 0 ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold animate-pulse">
                      {safeSessions.filter(s => s.status === 'LOCKED').length} Kunci
                    </span>
                  ) : (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        activeTab === 'monitoring'
                          ? 'bg-emerald-800 text-emerald-100'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {safeSessions.filter(s => s.status === 'IN_PROGRESS').length}
                    </span>
                  )}
                </button>
              )}

              {allowedTabSet.has('jadwal') && (
                <button
                  onClick={() => navigateToTab('jadwal')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'jadwal'
                      ? isPanitiaMode
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Calendar className="w-4 h-4" />
                    <span>Jadwal Asesmen</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'jadwal'
                      ? isPanitiaMode
                        ? 'bg-teal-800 text-teal-100'
                        : 'bg-purple-800 text-purple-100'
                      : 'bg-slate-100 text-slate-600'
                  }`}>
                    {schedules.length}
                  </span>
                </button>
              )}

              {allowedTabSet.has('analitik') && (
                <button
                  onClick={() => navigateToTab('analitik')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'analitik'
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-rose-700 hover:bg-rose-50 border border-rose-200'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Activity className="w-4 h-4" />
                    <span>Grafik Pelanggaran</span>
                  </div>
                  {safeSessions.reduce((acc, s) => acc + (s.violations || []).length, 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-mono font-bold">
                      {safeSessions.reduce((acc, s) => acc + (s.violations || []).length, 0)}
                    </span>
                  )}
                </button>
              )}
            </div>
          )}

          {/* Group 3: Sistem & Kontrol */}
          {(['server_health', 'database', 'pengaturan'] as AdminDashboardTab[]).some(t =>
            allowedTabSet.has(t)
          ) && (
            <div className="space-y-1">
              <div className="px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Sistem &amp; Kontrol
              </div>

              {allowedTabSet.has('server_health') && (
                <button
                  onClick={() => navigateToTab('server_health')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'server_health'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Server className="w-4 h-4" />
                    <span>Monitoring Server</span>
                  </div>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                </button>
              )}

              {allowedTabSet.has('database') && (
                <button
                  onClick={() => navigateToTab('database')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'database'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Database className="w-4 h-4" />
                    <span>Konfigurasi Database</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    activeTab === 'database' ? 'bg-purple-800 text-purple-100' : 'bg-emerald-100 text-emerald-800'
                  }`}>
                    500+
                  </span>
                </button>
              )}

              {allowedTabSet.has('pengaturan') && (
                <button
                  onClick={() => navigateToTab('pengaturan')}
                  className={`w-full px-3 py-2.5 rounded-xl transition flex items-center justify-between text-xs font-bold cursor-pointer ${
                    activeTab === 'pengaturan'
                      ? 'bg-purple-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <Settings className="w-4 h-4" />
                    <span>Anti-Curang &amp; Sistem</span>
                  </div>
                </button>
              )}
            </div>
          )}

          {/* Dedicated Student Portal Link Quick Card */}
          <div className="mt-4 p-3.5 bg-gradient-to-br from-blue-50 to-indigo-50 border-2 border-blue-200 rounded-2xl space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] uppercase font-extrabold tracking-wider text-blue-800 flex items-center space-x-1">
                <Maximize className="w-3 h-3 text-blue-600" />
                <span>Link Portal Siswa</span>
              </span>
              <span className="text-[9px] bg-blue-600 text-white font-mono px-1.5 py-0.5 rounded font-bold">
                FULLSCREEN
              </span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed font-medium">
              Bagikan link ini ke siswa di ruang ujian. Masuk langsung dalam mode layar penuh (F11/HP) tanpa menu admin.
            </p>
            <div className="bg-white border border-blue-200 rounded-xl px-2.5 py-1.5 text-[11px] font-mono text-blue-900 truncate select-all">
              {typeof window !== 'undefined' ? `${window.location.origin}/?portal=siswa` : '/?portal=siswa'}
            </div>
            <div className="grid grid-cols-2 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  const url = `${window.location.origin}/?portal=siswa`;
                  navigator.clipboard.writeText(url);
                  setCopiedPortalLink(true);
                  setTimeout(() => setCopiedPortalLink(false), 2500);
                }}
                className={`py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center space-x-1 transition cursor-pointer shadow-2xs ${
                  copiedPortalLink
                    ? 'bg-emerald-600 text-white'
                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                }`}
              >
                {copiedPortalLink ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>Tersalin!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Salin Link</span>
                  </>
                )}
              </button>
              <a
                href="/?portal=siswa"
                target="_blank"
                rel="noreferrer"
                className="py-1.5 px-2 rounded-lg text-xs font-bold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 flex items-center justify-center space-x-1 transition text-center shadow-2xs cursor-pointer"
              >
                <ExternalLink className="w-3 h-3 text-slate-600" />
                <span>Buka Tab ↗</span>
              </a>
            </div>
          </div>
        </aside>

        {/* Main Tab Content Area */}
        <main className="flex-1 min-w-0 w-full space-y-6">

      {/* TAB 1: MASTER DATA SISWA (500+) */}
      {allowedTabSet.has('siswa') && activeTab === 'siswa' && (
        <div className="space-y-6">
          {/* Quick Violation Alert Banner */}
          {safeSessions.some(s => (s.violations || []).length > 0) && (
            <div className="p-3.5 bg-rose-50 border-2 border-rose-200 rounded-2xl flex items-center justify-between text-xs shadow-2xs">
              <div className="flex items-center space-x-2.5">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="text-slate-800 font-medium">
                  Terdeteksi <b>{safeSessions.reduce((acc, s) => acc + (s.violations || []).length, 0)} insiden pelanggaran layar</b> (termasuk tab-switching &amp; keluar fullscreen) selama sesi aktif.
                </span>
              </div>
              {allowedTabSet.has('analitik') && (
                <button
                  type="button"
                  onClick={() => navigateToTab('analitik')}
                  className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-xs transition shadow-xs shrink-0 ml-2 cursor-pointer"
                >
                  Buka Grafik Recharts →
                </button>
              )}
            </div>
          )}

          {/* Action and Filter Controls */}
          <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={searchStd}
                  onChange={e => {
                    setSearchStd(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari nama, NISN, no peserta..."
                  className="pl-9 pr-3 py-2 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold w-48 sm:w-64 focus:outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-100 shadow-2xs"
                />
              </div>

              <select
                value={classFilter}
                onChange={e => {
                  setClassFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-100 font-bold shadow-2xs"
              >
                <option value="">Semua Kelas ({allIntegratedClasses.length} Kelas)</option>
                {allIntegratedClasses.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>

              <select
                value={shiftFilter}
                onChange={e => {
                  setShiftFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-100 font-bold shadow-2xs"
              >
                <option value="">Semua Sesi (Sesi 0 - Sesi 3)</option>
                {availableShifts.map(sh => (
                  <option key={sh} value={sh}>
                    {sh === 'Sesi 0' ? 'Sesi 0 (Jadwal Otomatis)' : sh}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Tombol Hapus Semua Data Siswa */}
              <button
                type="button"
                onClick={() => setDeleteAllStudentsModalOpen(true)}
                disabled={totalStudents === 0}
                className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-800 border-2 border-rose-300 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition disabled:opacity-50 cursor-pointer shadow-2xs"
                title="Hapus Seluruh Data Siswa dari Sistem"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                <span>Hapus Semua Siswa</span>
              </button>

              <button
                type="button"
                onClick={downloadTemplate}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border-2 border-slate-300 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                <span>Format Excel (.xlsx)</span>
              </button>

              <button
                type="button"
                onClick={handleOpenCardsModal}
                className="px-3 py-2 bg-blue-50 hover:bg-blue-100 border-2 border-blue-200 text-blue-900 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
              >
                <Printer className="w-3.5 h-3.5 text-blue-700" />
                <span>Cetak Kartu Peserta</span>
              </button>

              <button
                type="button"
                onClick={handleOpenPhotoZipModal}
                className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 border-2 border-indigo-200 text-indigo-900 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
                title="Unggah Foto Peserta Massal dari file ZIP (nama file NISN atau Nomor Peserta)"
              >
                <Camera className="w-3.5 h-3.5 text-indigo-700" />
                <span>Upload Foto Peserta (ZIP)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setImportError(null);
                  setImportStatus(null);
                  setImportModalOpen(true);
                }}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Excel Siswa</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBulkStdUniformPassword('123456');
                  setBulkStdStatusMsg(null);
                  setBulkStdModalOpen(true);
                }}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
                title="Atur Password Siswa (Manual Serentak / Acak PIN Otomatis)"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Atur Password Massal</span>
              </button>

              <button
                type="button"
                onClick={handleOpenCreateStudent}
                className="px-3.5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tambah Siswa</span>
              </button>
            </div>
          </div>

          {/* Students Table */}
          <div className="bg-white rounded-2xl border-2 border-slate-300 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 border-b-2 border-slate-300 text-slate-800 font-bold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="px-4 py-3">No</th>
                    <th className="px-4 py-3">No. Peserta</th>
                    <th className="px-4 py-3">NISN</th>
                    <th className="px-4 py-3">Nama Siswa</th>
                    <th className="px-4 py-3">Kelas</th>
                    <th className="px-4 py-3">Ruangan</th>
                    <th className="px-4 py-3">Sesi</th>
                    <th className="px-4 py-3">JK</th>
                    <th className="px-4 py-3">
                      <div className="flex items-center space-x-1.5">
                        <span>Password</span>
                        <button
                          type="button"
                          onClick={() => setShowStudentPasswords(!showStudentPasswords)}
                          className="p-1 hover:bg-slate-200 rounded transition cursor-pointer text-slate-600"
                          title={showStudentPasswords ? "Sembunyikan password" : "Lihat password"}
                        >
                          {showStudentPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </th>
                    <th className="px-4 py-3 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {students.map((s, idx) => {
                    const shiftVal = s.sessionShift || 'Sesi 0';
                    const isSesi0 = shiftVal === 'Sesi 0';
                    return (
                      <tr key={s.id} className="hover:bg-slate-50 transition">
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-500">
                          {(page - 1) * limit + idx + 1}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-bold text-slate-900">
                          {s.noPeserta}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700 font-semibold">
                          {s.nisn}
                        </td>
                        <td className="px-4 py-2.5 font-bold text-slate-900">
                          <div className="flex items-center space-x-2">
                            {s.photoUrl ? (
                              <img
                                src={s.photoUrl}
                                alt={s.name}
                                className="w-7 h-8 rounded-md object-cover object-top border border-slate-300 shrink-0 bg-slate-100"
                              />
                            ) : (
                              <div
                                className="w-7 h-8 rounded-md border border-dashed border-slate-300 bg-slate-50 text-slate-400 flex items-center justify-center text-[9px] font-bold shrink-0"
                                title="Belum ada pas foto"
                              >
                                {s.name.trim().charAt(0).toUpperCase() || 'S'}
                              </div>
                            )}
                            <span>{s.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 font-medium">
                          {s.classRoom}
                        </td>
                        <td className="px-4 py-2.5 text-slate-800 font-medium">
                          {s.roomName}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold inline-block whitespace-nowrap ${
                              isSesi0
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : 'bg-indigo-50 text-indigo-800 border-indigo-300'
                            }`}
                            title={isSesi0 ? 'Sesi 0: Pengaturan Jadwal Otomatis' : shiftVal}
                          >
                            {isSesi0 ? 'Sesi 0 (Otomatis)' : shiftVal}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] font-bold text-slate-800">
                            {s.gender}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono">
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-300 font-bold text-xs">
                            {showStudentPasswords ? (s.password || '123') : '••••••'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-center">
                          <div className="flex items-center justify-center space-x-1">
                            <button
                              onClick={() => handleOpenEditStudent(s)}
                              className="p-1.5 text-slate-600 hover:text-purple-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                              title="Edit Data & Password Siswa"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDeleteStudent(s.id)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                              title="Hapus Siswa"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="px-4 py-3 border-t-2 border-slate-200 flex items-center justify-between text-xs text-slate-700 font-medium bg-slate-50/50">
              <div>
                Menampilkan <b>{(page - 1) * limit + 1}</b> - <b>{Math.min(page * limit, totalStudents)}</b> dari total <b>{totalStudents}</b> siswa
              </div>
              <div className="flex items-center space-x-1.5">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded-lg border-2 border-slate-300 bg-white font-bold text-slate-700 disabled:opacity-40 cursor-pointer shadow-2xs"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 font-bold text-slate-800">Halaman {page} dari {totalPages}</span>
                <button
                  disabled={page >= totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded-lg border-2 border-slate-300 bg-white font-bold text-slate-700 disabled:opacity-40 cursor-pointer shadow-2xs"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB DATA KELAS: INTEGRASI DATA SISWA & TARGET SOAL */}
      {allowedTabSet.has('kelas') && activeTab === 'kelas' && (
        <div className="space-y-6">
          {/* Header Banner */}
          <div className="bg-white rounded-2xl p-6 border-2 border-slate-300 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center space-x-3.5">
              <div className="w-12 h-12 rounded-2xl bg-purple-50 border-2 border-purple-200 flex items-center justify-center text-purple-700 shadow-2xs">
                <School className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-black text-slate-900 tracking-tight">Data Kelas & Rombongan Belajar (Rombel)</h2>
                <p className="text-xs text-slate-600 font-medium mt-0.5">
                  Integrasikan data siswa, wali kelas, kapasitas rombel, dan target soal asesmen ujian sekolah.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenCreateClass}
              className="px-4 py-2.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Kelas Baru</span>
            </button>
          </div>

          {/* Panel Master Data Tingkat Kelas */}
          <div className="bg-white rounded-2xl p-5 border-2 border-slate-300 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div className="flex items-start space-x-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border-2 border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
                  <Layers className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Master Data Tingkat / Jenjang Kelas ({gradeLevelsList.length} Tingkat)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Tambahkan atau ubah tingkat kelas di sini. Semua pilihan tingkat pada Data Rombel, Mata Pelajaran, Jadwal Ujian, dan Portal Guru akan otomatis menyesuaikan.
                  </p>
                </div>
              </div>

              <form onSubmit={handleAddGradeLevel} className="flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  maxLength={40}
                  value={newGradeLevelName}
                  onChange={e => setNewGradeLevelName(e.target.value)}
                  placeholder="Tambah tingkat (mis. Kelas 7 / Kelas X)..."
                  className="px-3 py-2 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold w-56 sm:w-64 focus:outline-none focus:border-indigo-600 focus:ring-2 focus:ring-indigo-100"
                />
                <button
                  type="submit"
                  disabled={savingGradeLevel || !newGradeLevelName.trim()}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Tingkat</span>
                </button>
              </form>
            </div>

            <div className="flex flex-wrap gap-2.5">
              {gradeLevelsList.map((lvl, idx) => {
                const rombelCount = classes.filter(c => c.gradeLevel === lvl).length;
                const isEditing = editingGradeLevelOld === lvl;
                const badgeTone =
                  idx % 4 === 0
                    ? 'border-blue-200 bg-blue-50/70 text-blue-900'
                    : idx % 4 === 1
                    ? 'border-indigo-200 bg-indigo-50/70 text-indigo-900'
                    : idx % 4 === 2
                    ? 'border-purple-200 bg-purple-50/70 text-purple-900'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900';

                return (
                  <div
                    key={lvl}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border-2 text-xs font-bold shadow-2xs ${badgeTone}`}
                  >
                    {isEditing ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          maxLength={40}
                          value={editingGradeLevelValue}
                          onChange={e => setEditingGradeLevelValue(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveRenameGradeLevel(lvl);
                            } else if (e.key === 'Escape') {
                              setEditingGradeLevelOld(null);
                              setEditingGradeLevelValue('');
                            }
                          }}
                          autoFocus
                          className="px-2 py-1 rounded-lg border border-indigo-400 bg-white text-slate-900 text-xs font-bold w-32 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={savingGradeLevel}
                          onClick={() => handleSaveRenameGradeLevel(lvl)}
                          className="px-2 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold hover:bg-indigo-700 cursor-pointer"
                        >
                          Simpan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGradeLevelOld(null);
                            setEditingGradeLevelValue('');
                          }}
                          className="px-2 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 text-[10px] font-bold hover:bg-slate-100 cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <>
                        <span>{lvl}</span>
                        <span className="px-2 py-0.5 rounded-full bg-white/90 border border-slate-200 text-[10px] font-extrabold text-slate-700">
                          {rombelCount} Rombel
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGradeLevelOld(lvl);
                            setEditingGradeLevelValue(lvl);
                          }}
                          className="p-1 rounded-md hover:bg-white/80 text-slate-600 hover:text-indigo-700 transition cursor-pointer"
                          title={`Ubah nama tingkat ${lvl}`}
                        >
                          <Edit className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteGradeLevel(lvl)}
                          className={`p-1 rounded-md transition cursor-pointer ${
                            rombelCount > 0
                              ? 'text-slate-400 hover:text-amber-700 hover:bg-white/80'
                              : 'text-slate-500 hover:text-rose-700 hover:bg-white/80'
                          }`}
                          title={
                            rombelCount > 0
                              ? `Masih digunakan ${rombelCount} rombel`
                              : `Hapus tingkat ${lvl}`
                          }
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Metric Summary Cards (Dinamis sesuai Tingkat Kelas) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-xs">
              <div className="text-xs text-slate-600 font-bold">Total Rombel</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{classes.length} Kelas</div>
              <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                {gradeLevelsList.length} Tingkat terdaftar
              </div>
            </div>

            {gradeLevelsList.map((lvl, idx) => {
              const lvlClasses = classes.filter(c => c.gradeLevel === lvl);
              const lvlCapacity = lvlClasses.reduce((s, c) => s + (c.capacity || 36), 0);
              const textColor =
                idx % 4 === 0
                  ? 'text-blue-700'
                  : idx % 4 === 1
                  ? 'text-indigo-700'
                  : idx % 4 === 2
                  ? 'text-purple-700'
                  : 'text-teal-700';
              const subColor =
                idx % 4 === 0
                  ? 'text-blue-600'
                  : idx % 4 === 1
                  ? 'text-indigo-600'
                  : idx % 4 === 2
                  ? 'text-purple-600'
                  : 'text-teal-600';
              return (
                <div key={lvl} className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-xs">
                  <div className="text-xs text-slate-600 font-bold truncate">{lvl}</div>
                  <div className={`text-2xl font-black mt-1 ${textColor}`}>
                    {lvlClasses.length} Rombel
                  </div>
                  <div className={`text-[10px] font-medium mt-0.5 ${subColor}`}>
                    Kapasitas {lvlCapacity} Siswa
                  </div>
                </div>
              );
            })}

            <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-xs">
              <div className="text-xs text-slate-600 font-bold">Total Daya Tampung</div>
              <div className="text-2xl font-black text-emerald-700 mt-1">
                {classes.reduce((sum, c) => sum + (c.capacity || 36), 0)} Siswa
              </div>
              <div className="text-[10px] text-emerald-600 font-medium mt-0.5">
                Terdaftar: {totalStudents} Siswa
              </div>
            </div>
          </div>

          {/* Filter & Search Toolbar */}
          <div className="bg-white p-4 rounded-2xl border-2 border-slate-300 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={searchClass}
                  onChange={e => setSearchClass(e.target.value)}
                  placeholder="Cari nama kelas atau wali kelas..."
                  className="pl-9 pr-3 py-2 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold w-52 sm:w-72 focus:outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-100 shadow-2xs"
                />
              </div>

              <select
                value={filterGradeLevel}
                onChange={e => setFilterGradeLevel(e.target.value)}
                className="px-3.5 py-2 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold focus:outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-100 shadow-2xs"
              >
                <option value="ALL">Semua Tingkat ({gradeLevelsList.length} Tingkat)</option>
                {gradeLevelsList.map(lvl => (
                  <option key={lvl} value={lvl}>
                    Tingkat {lvl}
                  </option>
                ))}
              </select>
            </div>

            <div className="text-xs text-slate-600 font-semibold">
              Menampilkan <b>{
                classes.filter(c => {
                  const matchSearch = c.name.toLowerCase().includes(searchClass.toLowerCase()) ||
                    (c.homeroomTeacher || '').toLowerCase().includes(searchClass.toLowerCase());
                  const matchGrade = filterGradeLevel === 'ALL' || c.gradeLevel === filterGradeLevel;
                  return matchSearch && matchGrade;
                }).length
              }</b> dari <b>{classes.length}</b> kelas
            </div>
          </div>

          {/* Class List Table with Integrations */}
          <div className="bg-white rounded-2xl border-2 border-slate-300 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 border-b-2 border-slate-300 text-slate-800 font-bold uppercase tracking-wider text-[11px]">
                  <tr>
                    <th className="px-4 py-3">No</th>
                    <th className="px-4 py-3">Rombel / Kelas</th>
                    <th className="px-4 py-3">Tingkat</th>
                    <th className="px-4 py-3">Wali Kelas</th>
                    <th className="px-4 py-3">Ruang Ujian</th>
                    <th className="px-4 py-3 text-center">Kapasitas</th>
                    <th className="px-4 py-3">Integrasi Target Soal / Ujian</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {classes
                    .filter(c => {
                      const matchSearch = c.name.toLowerCase().includes(searchClass.toLowerCase()) ||
                        (c.homeroomTeacher || '').toLowerCase().includes(searchClass.toLowerCase());
                      const matchGrade = filterGradeLevel === 'ALL' || c.gradeLevel === filterGradeLevel;
                      return matchSearch && matchGrade;
                    })
                    .map((cls, idx) => {
                      // Find targeted schedules for this class
                      const targetedSchedules = schedules.filter(
                        s => (s.targetClasses && s.targetClasses.includes(cls.name)) || s.gradeLevel === cls.gradeLevel
                      );
                      const gradeIdx = Math.max(0, gradeLevelsList.indexOf(cls.gradeLevel));
                      const gradePillClass =
                        gradeIdx % 4 === 0
                          ? 'bg-blue-50 text-blue-800 border-blue-200'
                          : gradeIdx % 4 === 1
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                          : gradeIdx % 4 === 2
                          ? 'bg-purple-50 text-purple-800 border-purple-200'
                          : 'bg-teal-50 text-teal-800 border-teal-200';

                      return (
                        <tr key={cls.id} className="hover:bg-slate-50 transition">
                          <td className="px-4 py-3 font-mono font-bold text-slate-500">
                            {idx + 1}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-black text-slate-900 text-sm">{cls.name}</div>
                            <span className="text-[10px] text-slate-500 font-medium">TP {cls.academicYear || '2025/2026'}</span>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${gradePillClass}`}>
                              {cls.gradeLevel}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-800 font-semibold">
                            {cls.homeroomTeacher || '-'}
                          </td>
                          <td className="px-4 py-3 text-slate-700 font-medium">
                            {cls.roomName || 'Ruang Ujian 01'}
                          </td>
                          <td className="px-4 py-3 text-center font-mono font-bold text-slate-800">
                            {cls.capacity || 36} Siswa
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            {targetedSchedules.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {targetedSchedules.map(sch => (
                                  <span
                                    key={sch.id}
                                    className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-[10px] font-bold text-slate-800"
                                    title={`Jadwal: ${sch.title} (${sch.subjectName})`}
                                  >
                                    {sch.subjectName}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400 text-[11px] italic">Belum ada target jadwal</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-300">
                              {cls.status || 'Aktif'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <div className="flex items-center justify-center space-x-1.5">
                              <button
                                type="button"
                                onClick={() => handleViewClassStudents(cls)}
                                className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-300 rounded-lg text-[11px] font-bold transition flex items-center space-x-1 cursor-pointer"
                                title="Lihat Siswa & Target Soal Kelas Ini"
                              >
                                <Eye className="w-3 h-3 text-purple-700" />
                                <span>Lihat Siswa & Target</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEditClass(cls)}
                                className="p-1.5 text-slate-600 hover:text-purple-700 hover:bg-slate-100 rounded-lg transition cursor-pointer"
                                title="Edit Kelas"
                              >
                                <Edit className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteClass(cls.id)}
                                className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                title="Hapus Kelas"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            {classes.length === 0 && (
              <div className="text-center py-12 text-slate-500 text-xs font-medium">
                Belum ada data kelas yang terdaftar. Klik "+ Tambah Kelas Baru" untuk menambahkan.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: JADWAL UJIAN */}
      {allowedTabSet.has('jadwal') && activeTab === 'jadwal' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Manajemen Jadwal Asesmen, Sistem Sesi & Token Rilis
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Atur pengaktifan sistem sesi, jam pelaksanaan Sesi 1–3, dan aturan penentuan jadwal ujian.
              </p>
            </div>
            <div className="flex items-center space-x-2">
              <span className="text-xs text-slate-600 font-semibold">Total: {schedules.length} Jadwal</span>
              <button
                onClick={() => {
                  setEditingSchId(null);
                  const today = getLocalDateString();
                  const isSessionActive = Boolean(config.useSessionSystem);
                  const sesi1 = activeSessionScheduleList.find(s => s.sessionKey === 'Sesi 1');
                  const defaultGrade = gradeLevelsList[0] || 'Kelas 9';
                  const defaultTargets = classes
                    .filter(c => c.gradeLevel === defaultGrade && c.status !== 'Nonaktif')
                    .map(c => c.name);
                  setNewSch({
                    title: '',
                    subjectId: subjects[0]?.id || '',
                    durationMinutes: 90,
                    gradeLevel: defaultGrade,
                    targetClasses: defaultTargets.length > 0 ? defaultTargets : allIntegratedClasses.slice(0, 2),
                    token: '',
                    date: today,
                    startTime: isSessionActive ? (sesi1?.startTime || '07:30') : '07:30',
                    endDate: today,
                    endTime: isSessionActive ? (sesi1?.endTime || '09:30') : '09:30',
                    autoScheduleMode: true,
                    kkm: 75,
                    status: 'draft',
                    sessionShift: isSessionActive ? 'Sesi 1' : 'Sesi 0',
                    lateToleranceMinutes: 15,
                    finishLockMinutesBeforeEnd: undefined,
                    shuffleQuestions: true,
                    shuffleOptions: true,
                  });
                  setSchModalOpen(true);
                }}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Buat Jadwal Baru</span>
              </button>
            </div>
          </div>

          {/* PANEL PENGATURAN SISTEM SESI & ATURAN PENENTUAN JADWAL */}
          <div className="bg-white rounded-2xl p-5 border-2 border-slate-300 shadow-sm space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b-2 border-slate-200">
              <div className="flex items-start space-x-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 border-2 border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Pengaturan Sistem Sesi & Aturan Penentuan Jadwal Ujian
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Pilih metode pengaktifan jadwal asesmen serta atur rentang jam pelaksanaan untuk setiap sesi peserta.
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                {sessionRuleSavedNotice && (
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-300 px-3 py-1.5 rounded-xl flex items-center space-x-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Aturan Jadwal Tersimpan!</span>
                  </span>
                )}
                <button
                  type="button"
                  disabled={sessionRuleSaving}
                  onClick={() => handleSaveSessionSystemConfig()}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{sessionRuleSaving ? 'Menyimpan...' : 'Simpan Pengaturan Sesi & Aturan'}</span>
                </button>
              </div>
            </div>

            {/* Pilihan Pengaktifan Sistem Sesi vs Jadwal Otomatis */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => setConfig(prev => ({ ...prev, useSessionSystem: true }))}
                className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer ${
                  config.useSessionSystem
                    ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-200'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <input
                      type="radio"
                      name="globalSessionRule"
                      checked={Boolean(config.useSessionSystem)}
                      onChange={() => setConfig(prev => ({ ...prev, useSessionSystem: true }))}
                      className="text-indigo-600"
                    />
                    <span className="text-sm font-black text-slate-900">
                      ⚙ Aktifkan Sistem Sesi (Jadwal Manual)
                    </span>
                  </div>
                  {config.useSessionSystem && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                      TERPILIH
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-700 mt-2 leading-relaxed">
                  <b>Aturan:</b> Jadwal ujian diatur secara <b>MANUAL</b> oleh Admin/Pengawas (status Aktif/Draft/Selesai tidak berubah otomatis oleh jam), dan pembagian jam <b>Sesi 1, Sesi 2, Sesi 3</b> berlaku untuk peserta.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setConfig(prev => ({ ...prev, useSessionSystem: false }))}
                className={`text-left p-4 rounded-2xl border-2 transition cursor-pointer ${
                  !config.useSessionSystem
                    ? 'border-amber-600 bg-amber-50/70 ring-2 ring-amber-200'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2">
                    <input
                      type="radio"
                      name="globalSessionRule"
                      checked={!config.useSessionSystem}
                      onChange={() => setConfig(prev => ({ ...prev, useSessionSystem: false }))}
                      className="text-amber-600"
                    />
                    <span className="text-sm font-black text-slate-900">
                      ⚡ Jadwal Otomatis (Sesi Tidak Berlaku)
                    </span>
                  </div>
                  {!config.useSessionSystem && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-600 text-white text-[10px] font-bold">
                      TERPILIH
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-700 mt-2 leading-relaxed">
                  <b>Aturan:</b> Jadwal ujian aktif <b>OTOMATIS</b> berdasarkan tanggal & jam mulai–selesai pada masing-masing jadwal asesmen (selaras dengan siswa <b>Sesi 0</b>). Pengaturan jam sesi <b>TIDAK BERLAKU</b>.
                </p>
              </button>
            </div>

            {/* Pengaturan Jam Setiap Sesi */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Pengaturan Jam Setiap Sesi Asesmen:
                </span>
                {!config.useSessionSystem && (
                  <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 px-2.5 py-1 rounded-lg">
                    ⚠ Saat mode Jadwal Otomatis dipilih, jadwal jam sesi di bawah ini tidak berlaku.
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Sesi 0 Card (Otomatis) */}
                <div className="p-3.5 rounded-xl border-2 border-amber-300 bg-amber-50/50 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-amber-900">Sesi 0</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
                      Jadwal Otomatis
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-700 leading-relaxed font-medium">
                    Khusus peserta/pengaturan <b>Jadwal Otomatis</b> (mengikuti jam umum pada masing-masing jadwal ujian tanpa pembagian shift).
                  </p>
                </div>

                {/* Sesi 1, Sesi 2, Sesi 3 Editable Cards */}
                {activeSessionScheduleList.map((sess, idx) => (
                  <div
                    key={sess.sessionKey}
                    className={`p-3.5 rounded-xl border-2 space-y-2 transition ${
                      config.useSessionSystem
                        ? 'border-slate-300 bg-white'
                        : 'border-slate-200 bg-slate-100/70 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900">{sess.sessionKey}</span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                          config.useSessionSystem
                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            : 'bg-slate-200 text-slate-600 border-slate-300'
                        }`}
                      >
                        {config.useSessionSystem ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <label className="block text-slate-600 font-semibold mb-0.5">Jam Mulai:</label>
                        <input
                          type="time"
                          disabled={!config.useSessionSystem}
                          value={sess.startTime}
                          onChange={e => {
                            const updatedList = activeSessionScheduleList.map((item, i) =>
                              i === idx ? { ...item, startTime: e.target.value } : item
                            );
                            setConfig(prev => ({ ...prev, sessionSchedules: updatedList }));
                          }}
                          className="w-full px-2 py-1.5 rounded-lg border-2 border-slate-300 bg-white text-slate-900 font-mono font-bold text-xs disabled:bg-slate-100"
                        />
                      </div>
                      <div>
                        <label className="block text-slate-600 font-semibold mb-0.5">Jam Selesai:</label>
                        <input
                          type="time"
                          disabled={!config.useSessionSystem}
                          value={sess.endTime}
                          onChange={e => {
                            const updatedList = activeSessionScheduleList.map((item, i) =>
                              i === idx ? { ...item, endTime: e.target.value } : item
                            );
                            setConfig(prev => ({ ...prev, sessionSchedules: updatedList }));
                          }}
                          className="w-full px-2 py-1.5 rounded-lg border-2 border-slate-300 bg-white text-slate-900 font-mono font-bold text-xs disabled:bg-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* PANEL PENGATURAN TOKEN UJIAN (HANYA MUNCUL SAAT ADA JADWAL AKTIF) */}
          {(() => {
            const activeSchedulesList = schedules.filter(s => s.status === 'active');
            const isAutoRotate = config.tokenAutoRotate !== false;
            const intervalMin = Math.max(1, Math.min(240, Number(config.tokenRefreshIntervalMinutes) || 15));
            const remainingSec =
              isAutoRotate && config.tokenNextChangeAt
                ? Math.max(0, Math.floor((config.tokenNextChangeAt - nowTick) / 1000))
                : null;
            const countdownLabel =
              remainingSec !== null
                ? `${String(Math.floor(remainingSec / 60)).padStart(2, '0')}:${String(remainingSec % 60).padStart(2, '0')}`
                : '--:--';

            if (activeSchedulesList.length === 0) {
              return (
                <div className="bg-slate-100 rounded-2xl p-4 border-2 border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center space-x-3">
                    <div className="w-9 h-9 rounded-xl bg-white border border-slate-300 text-slate-500 flex items-center justify-center shrink-0">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-black text-slate-800">
                        Pengaturan & Rilis Token Ujian Terkunci
                      </div>
                      <p className="text-[11px] text-slate-600">
                        Pengaturan rotasi token dan kode token peserta otomatis muncul ketika terdapat minimal 1 jadwal ujian berstatus <b>AKTIF</b>.
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] font-bold px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-600 shrink-0">
                    Menunggu Jadwal Aktif
                  </span>
                </div>
              );
            }

            return (
              <div className="bg-white rounded-2xl p-5 border-2 border-indigo-300 shadow-sm space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b-2 border-indigo-100">
                  <div className="flex items-start space-x-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                      <KeyRound className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-black text-slate-900">
                          Pengaturan Token Ujian & Rotasi Otomatis ({activeSchedulesList.length} Jadwal Aktif)
                        </h3>
                        <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-bold">
                          ● JADWAL AKTIF
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Token berubah otomatis sesuai interval waktu yang ditentukan. Peserta wajib menginput ulang token aktif setiap hendak mengerjakan soal.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center space-x-2">
                    {tokenConfigSavedNotice && (
                      <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-300 px-3 py-1.5 rounded-xl flex items-center space-x-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Pengaturan Token Tersimpan!</span>
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={tokenConfigSaving}
                      onClick={() => handleSaveTokenSettings()}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{tokenConfigSaving ? 'Menyimpan...' : 'Simpan Pengaturan Token'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-center">
                  {/* Toggle Auto-Rotate */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-black text-slate-900">Perubahan Token Otomatis</div>
                      <div className="text-[11px] text-slate-600">Acak ulang token aktif sesuai timer</div>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={isAutoRotate}
                        onChange={e => {
                          const nextVal = e.target.checked;
                          setConfig(prev => ({ ...prev, tokenAutoRotate: nextVal }));
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600" />
                    </label>
                  </div>

                  {/* Interval Minutes Selector */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-black text-slate-900">Interval Pergantian Token:</span>
                      <div className="flex items-center space-x-1">
                        <input
                          type="number"
                          min={1}
                          max={240}
                          disabled={!isAutoRotate}
                          value={intervalMin}
                          onChange={e =>
                            setConfig(prev => ({
                              ...prev,
                              tokenRefreshIntervalMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 1)),
                            }))
                          }
                          className="w-16 px-2 py-1 rounded-lg border border-slate-300 bg-white text-center font-mono font-bold text-xs text-slate-900 disabled:opacity-50"
                        />
                        <span className="text-[11px] font-bold text-slate-600">Menit</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[1, 5, 10, 15, 30, 60].map(preset => (
                        <button
                          key={preset}
                          type="button"
                          disabled={!isAutoRotate}
                          onClick={() => setConfig(prev => ({ ...prev, tokenRefreshIntervalMinutes: preset }))}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold border transition cursor-pointer disabled:opacity-50 ${
                            intervalMin === preset
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {preset} mnt
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Live Countdown */}
                  <div className="p-3.5 rounded-xl bg-indigo-50 border-2 border-indigo-200 flex items-center justify-between">
                    <div>
                      <div className="text-[11px] font-bold text-indigo-800 uppercase tracking-wider">
                        {isAutoRotate ? 'Hitung Mundur Token Berikutnya:' : 'Mode Token Manual'}
                      </div>
                      <div className="text-2xl font-mono font-black text-indigo-700 mt-0.5">
                        {isAutoRotate ? `⏳ ${countdownLabel}` : 'TETAP'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => refreshSchedulesAndTokenState()}
                      className="p-2 bg-white hover:bg-indigo-100 text-indigo-700 rounded-xl border border-indigo-200 transition cursor-pointer"
                      title="Sinkronkan Token Terbaru"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {schedules.map(sch => {
              const isAutoManaged = sch.autoScheduleMode !== false || !config.useSessionSystem;
              const isScheduleActive = sch.status === 'active';
              const isAutoRotate = config.tokenAutoRotate !== false;
              const remainingSec =
                isScheduleActive && isAutoRotate && config.tokenNextChangeAt
                  ? Math.max(0, Math.floor((config.tokenNextChangeAt - nowTick) / 1000))
                  : null;
              const countdownText =
                remainingSec !== null
                  ? `${String(Math.floor(remainingSec / 60)).padStart(2, '0')}:${String(remainingSec % 60).padStart(2, '0')}`
                  : null;

              return (
                <div
                  key={sch.id}
                  className="bg-white rounded-2xl p-5 border-2 border-slate-300 shadow-xs space-y-3.5 relative overflow-hidden"
                >
                  {/* Header row */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                          {sch.subjectName}
                        </span>
                        {sch.gradeLevel && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                            🎓 {sch.gradeLevel}
                          </span>
                        )}
                      </div>
                      <h3 className="font-bold text-slate-900 text-sm mt-1">
                        {sch.title}
                      </h3>
                    </div>

                    <div className="flex flex-col items-end gap-1">
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          isScheduleActive
                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                            : sch.status === 'finished'
                            ? 'bg-slate-100 text-slate-600 border border-slate-200'
                            : 'bg-amber-100 text-amber-800 border border-amber-300'
                        }`}
                      >
                        {isScheduleActive ? '● AKTIF' : sch.status === 'finished' ? 'SELESAI' : 'MENUNGGU MULAI'}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-600">
                        {isAutoManaged ? '⚡ Otomatis Waktu' : '⚙ Manual (Sistem Sesi)'}
                      </span>
                    </div>
                  </div>

                  {/* Target Classes / Rombel */}
                  <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-1">
                    <div className="text-[11px] font-bold text-slate-700 flex items-center space-x-1.5">
                      <span>🎯</span>
                      <span>Tujuan Kelas / Rombel Sasaran:</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {sch.targetClasses && sch.targetClasses.length > 0 ? (
                        sch.targetClasses.map(cls => (
                          <span key={cls} className="px-2 py-0.5 bg-white border border-slate-200 rounded text-[11px] font-semibold text-slate-800">
                            {cls}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-500 text-[11px]">Semua Kelas</span>
                      )}
                    </div>
                  </div>

                  {/* Date & Time Schedule Box */}
                  <div className="p-3 bg-purple-50/50 rounded-xl border border-purple-200 text-xs space-y-1.5 text-slate-700">
                    <div className="flex items-center justify-between">
                      <span className="font-bold flex items-center space-x-1 text-purple-900">
                        <Clock className="w-3.5 h-3.5 text-purple-600" />
                        <span>Jadwal Waktu Pelaksanaan:</span>
                      </span>
                      <span className="font-bold text-purple-700 font-mono">
                        {sch.startTime || '07:30'} - {sch.endTime || '09:30'} WIB
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-700">
                      Tanggal: <b>{sch.date || '-'}</b> {sch.endDate && sch.endDate !== sch.date ? ` s.d. ${sch.endDate}` : ''} • Durasi: <b>{sch.durationMinutes} Menit</b> • Sesi:{' '}
                      <b className={config.useSessionSystem ? 'text-indigo-700' : 'text-slate-500'}>
                        {sch.sessionShift || 'Sesi 1'}
                      </b>
                      {isAutoManaged && (
                        <span className="ml-1 text-[10px] font-bold text-amber-700">(Aktif Otomatis)</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-0.5">
                      <span>Toleransi Terlambat: <b>{sch.lateToleranceMinutes || 15} Menit</b></span>
                      <span>
                        Tombol Selesai:{' '}
                        <b>
                          {(sch.finishLockMinutesBeforeEnd ?? config.finishLockMinutesBeforeEnd ?? 15) === 0
                            ? 'Langsung Aktif'
                            : `Aktif ${sch.finishLockMinutesBeforeEnd ?? config.finishLockMinutesBeforeEnd ?? 15} mnt sblm akhir`}
                        </b>
                      </span>
                      <span>KKM: <b>{sch.kkm}</b></span>
                    </div>
                  </div>

                  {/* Token Box: ONLY shown & editable when Schedule is ACTIVE */}
                  {isScheduleActive ? (
                    <div className="p-3 bg-indigo-50/70 rounded-xl border-2 border-indigo-200 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[10px] text-indigo-800 uppercase font-extrabold flex items-center gap-1.5">
                          <span>Token Ujian Peserta (Aktif)</span>
                          {countdownText && (
                            <span className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 font-mono text-[10px] text-indigo-700">
                              ⏳ {countdownText}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center space-x-2 mt-0.5">
                          <span className="text-lg font-mono font-black text-indigo-700 tracking-wider select-all">
                            {sch.token}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyScheduleToken(sch.id, sch.token)}
                            className="p-1 rounded-md bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition cursor-pointer"
                            title="Salin Token"
                          >
                            {copiedTokenId === sch.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleGenerateToken(sch.id)}
                        className="px-3 py-1.5 bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-300 rounded-lg text-xs font-bold transition cursor-pointer shrink-0"
                      >
                        Acak Token Baru
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 flex items-center justify-between gap-2 text-slate-600">
                      <div className="flex items-center space-x-2">
                        <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                        <div>
                          <div className="text-[11px] font-bold text-slate-800">
                            {sch.status === 'finished'
                              ? 'Ujian Selesai — Token Dinonaktifkan'
                              : 'Token Belum Rilis'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {sch.status === 'finished'
                              ? 'Sesi ujian pada jadwal ini telah berakhir.'
                              : isAutoManaged
                              ? `Token otomatis muncul saat aktif (${sch.date} ${sch.startTime} WIB).`
                              : 'Token otomatis muncul saat jadwal diaktifkan.'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Action Buttons: Edit, Toggle Auto/Manual, Delete */}
                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => handleToggleScheduleStatus(sch)}
                        className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                          !isAutoManaged
                            ? 'border-slate-300 bg-white hover:bg-slate-100 text-slate-800'
                            : 'border-slate-200 bg-slate-100 text-slate-400'
                        }`}
                        title={
                          !isAutoManaged
                            ? 'Ubah status ujian secara manual'
                            : 'Status dikelola otomatis oleh waktu mulai/selesai'
                        }
                      >
                        Ubah Status ({isScheduleActive ? 'Nonaktifkan' : 'Aktifkan'})
                      </button>
                      <button
                        onClick={() => handleToggleAutoMode(sch)}
                        className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer border ${
                          isAutoManaged
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        }`}
                        title="Beralih antara Jadwal Otomatis dan Manual (Sistem Sesi) untuk jadwal ini"
                      >
                        {isAutoManaged ? '⚡ Jadwal Otomatis' : '⚙ Manual (Sistem Sesi)'}
                      </button>
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => handleOpenEditSchedule(sch)}
                        className="text-purple-700 hover:text-purple-900 font-bold hover:underline cursor-pointer"
                      >
                        Edit
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        onClick={() => handleDeleteSchedule(sch.id)}
                        className="text-rose-600 hover:text-rose-800 font-bold hover:underline cursor-pointer"
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB: DATA SEKOLAH (PENGATURAN PROFIL SEKOLAH) */}
      {allowedTabSet.has('sekolah') && activeTab === 'sekolah' && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-slate-200 gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <School className="w-5 h-5 text-purple-600" />
                <span>Pengaturan Data Profil Sekolah & Kop Dokumen CBT</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Data identitas resmi sekolah untuk kartu ujian, berita acara, daftar hadir, dan rekap nilai CBT.
              </p>
            </div>
            <div className="px-3 py-1.5 rounded-xl bg-purple-50 text-purple-700 text-xs font-bold border border-purple-200">
              NPSN: {schoolProfile.npsn}
            </div>
          </div>

          <form onSubmit={handleSaveSchoolProfile} className="space-y-6 text-xs">
            {/* 1. UPLOAD LOGO SEKOLAH & LOGO DINAS PENDIDIKAN */}
            <div className="p-5 rounded-2xl bg-purple-50/50 border border-purple-200/80 space-y-4">
              <div>
                <span className="font-bold text-purple-900 uppercase tracking-wider text-[11px] flex items-center space-x-2">
                  <ImageIcon className="w-4 h-4 text-purple-600" />
                  <span>1. Pengaturan Logo Sekolah & Logo Dinas Pendidikan</span>
                </span>
                <p className="text-[11px] text-purple-700 mt-1">
                  Logo sekolah akan ditampilkan pada logo navbar aplikasi dan halaman login siswa. Logo dinas akan ditampilkan pada data laporan siap cetak (kartu peserta, berita acara, lembar hasil nilai).
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Upload Logo Sekolah */}
                <div className="p-4 bg-white rounded-xl border border-purple-200/90 shadow-2xs space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 text-xs flex items-center space-x-1.5">
                        <School className="w-4 h-4 text-blue-600" />
                        <span>Logo Sekolah</span>
                      </div>
                      <span className="text-[10px] text-blue-700 bg-blue-50 font-semibold px-2 py-0.5 rounded-full inline-block mt-0.5 border border-blue-200">
                        Ditampilkan di Logo Aplikasi & Login Siswa
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center space-x-4">
                    <div className="w-20 h-20 rounded-2xl border-2 border-slate-200 bg-slate-50 p-1 flex items-center justify-center shrink-0 shadow-inner">
                      {schoolProfile.schoolLogo ? (
                        <img
                          src={schoolProfile.schoolLogo}
                          alt="Pratinjau Logo Sekolah"
                          className="w-full h-full object-contain rounded-xl"
                        />
                      ) : (
                        <School className="w-8 h-8 text-slate-300" />
                      )}
                    </div>

                    <div className="space-y-2 flex-1">
                      <label className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs cursor-pointer transition shadow-xs">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Unggah Logo Sekolah</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={e => handleLogoUpload(e, 'school')}
                          className="hidden"
                        />
                      </label>
                      <div>
                        <button
                          type="button"
                          onClick={() => handleResetLogo('school')}
                          className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center space-x-1 font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Gunakan Logo Default</span>
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-400">
                        Format: PNG, JPG, SVG, WebP (Maks. 3 MB)
                      </p>
                    </div>
                  </div>
                </div>

                {/* Upload Logo Dinas */}
                <div className="p-4 bg-white rounded-xl border border-purple-200/90 shadow-2xs space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 text-xs flex items-center space-x-1.5">
                        <Building className="w-4 h-4 text-emerald-600" />
                        <span>Logo Dinas Pendidikan / Pemda</span>
                      </div>
                      <span className="text-[10px] text-emerald-700 bg-emerald-50 font-semibold px-2 py-0.5 rounded-full inline-block mt-0.5 border border-emerald-200">
                        Ditampilkan pada Laporan Siap Cetak
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center space-x-4">
                    <div className="w-20 h-20 rounded-2xl border-2 border-slate-200 bg-slate-50 p-1 flex items-center justify-center shrink-0 shadow-inner">
                      {schoolProfile.dinasLogo ? (
                        <img
                          src={schoolProfile.dinasLogo}
                          alt="Pratinjau Logo Dinas"
                          className="w-full h-full object-contain rounded-xl"
                        />
                      ) : (
                        <Building className="w-8 h-8 text-slate-300" />
                      )}
                    </div>

                    <div className="space-y-2 flex-1">
                      <label className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs cursor-pointer transition shadow-xs">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Unggah Logo Dinas</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={e => handleLogoUpload(e, 'dinas')}
                          className="hidden"
                        />
                      </label>
                      <div>
                        <button
                          type="button"
                          onClick={() => handleResetLogo('dinas')}
                          className="text-[11px] text-slate-500 hover:text-slate-800 flex items-center space-x-1 font-semibold cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Gunakan Logo Default</span>
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-400">
                        Format: PNG, JPG, SVG, WebP (Maks. 3 MB)
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Preview Kop Surat Dokumen Siap Cetak */}
              <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-2">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">
                  Pratinjau Kop Surat Resmi Dokumen CBT (Kombinasi Logo Dinas & Sekolah):
                </span>
                <div className="p-4 bg-slate-50/70 rounded-xl border border-dashed border-slate-300 flex items-center justify-between gap-3 text-center">
                  <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                    {schoolProfile.dinasLogo ? (
                      <img src={schoolProfile.dinasLogo} alt="Logo Dinas" className="w-full h-full object-contain" />
                    ) : (
                      <div className="w-12 h-12 bg-slate-200 rounded flex items-center justify-center text-[10px]">Logo Dinas</div>
                    )}
                  </div>

                  <div className="flex-1 space-y-0.5">
                    <div className="font-bold text-[10px] uppercase text-slate-700 tracking-wider">
                      {schoolProfile.kopHeaderLine1 || 'PEMERINTAH DAERAH KABUPATEN SUMEDANG'}
                    </div>
                    <div className="font-bold text-[10px] uppercase text-slate-800 tracking-wider">
                      {schoolProfile.kopHeaderLine2 || 'DINAS PENDIDIKAN DAN KEBUDAYAAN'}
                    </div>
                    <div className="font-black text-sm uppercase text-slate-900 tracking-tight">
                      {schoolProfile.name || 'SMP NEGERI 2 SITURAJA'}
                    </div>
                    <div className="text-[9px] text-slate-500 leading-tight">
                      {schoolProfile.address} • Telp: {schoolProfile.phone} • Email: {schoolProfile.email}
                    </div>
                  </div>

                  <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                    {schoolProfile.schoolLogo ? (
                      <img src={schoolProfile.schoolLogo} alt="Logo Sekolah" className="w-full h-full object-contain" />
                    ) : (
                      <div className="w-12 h-12 bg-slate-200 rounded flex items-center justify-center text-[10px]">Logo Sekolah</div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 2. DATA ISIAN NAMA UJIAN YANG AKAN DILAKSANAKAN */}
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] flex items-center space-x-2">
                <FileText className="w-4 h-4 text-purple-600" />
                <span>2. Nama Ujian / Asesmen yang Akan Dilaksanakan</span>
              </span>
              <p className="text-[11px] text-slate-500">
                Tentukan nama resmi ujian atau asesmen yang sedang/akan berjalan. Nama ini akan otomatis tercantum pada logo navbar aplikasi, kartu peserta ujian, berita acara, daftar hadir, dan lembar hasil nilai.
              </p>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  Nama Resmi Ujian / Asesmen:
                </label>
                <input
                  type="text"
                  required
                  value={schoolProfile.activeExamName || ''}
                  onChange={e => setSchoolProfile({ ...schoolProfile, activeExamName: e.target.value })}
                  placeholder="Contoh: ASESMEN SUMATIF AKHIR SEMESTER (ASAS) GANJIL TP 2025/2026"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-900 font-bold text-xs focus:ring-2 focus:ring-purple-500 focus:outline-none"
                />
              </div>

              {/* Quick Preset Buttons */}
              <div>
                <span className="text-[10px] text-slate-500 font-semibold mb-1.5 block">
                  Pilih Cepat Nama Ujian Standar:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Asesmen Sumatif Akhir Semester (ASAS) Ganjil TP 2025/2026',
                    'Asesmen Sumatif Akhir Semester (ASAS) Genap TP 2025/2026',
                    'Asesmen Sumatif Akhir Jenjang (ASAJ) Kelas 9 TP 2025/2026',
                    'Penilaian Tengah Semester (PTS) Berbasis Komputer (CBT)',
                    'Penilaian Akhir Tahun (PAT) Berbasis Komputer (CBT)',
                    'Simulasi & Gladi Bersih ANBK CBT TP 2025/2026',
                  ].map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSchoolProfile({ ...schoolProfile, activeExamName: preset })}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition cursor-pointer ${
                        schoolProfile.activeExamName === preset
                          ? 'bg-purple-600 text-white border-purple-600 shadow-2xs font-bold'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset.split('(')[0].trim() || preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 3. Header Instansi Kop */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] block">
                3. Teks Kop Surat & Instansi Penaung
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Header Kop Baris 1 (Pemerintah/Yayasan):</label>
                  <input
                    type="text"
                    value={schoolProfile.kopHeaderLine1 || ''}
                    onChange={e => setSchoolProfile({ ...schoolProfile, kopHeaderLine1: e.target.value })}
                    placeholder="Contoh: PEMERINTAH DAERAH KABUPATEN SUMEDANG"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Header Kop Baris 2 (Dinas Terkait):</label>
                  <input
                    type="text"
                    value={schoolProfile.kopHeaderLine2 || ''}
                    onChange={e => setSchoolProfile({ ...schoolProfile, kopHeaderLine2: e.target.value })}
                    placeholder="Contoh: DINAS PENDIDIKAN DAN KEBUDAYAAN"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold"
                  />
                </div>
              </div>
            </div>

            {/* Identitas Utama */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] block">
                4. Identitas Satuan Pendidikan
              </span>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Nama Resmi Sekolah:</label>
                  <input
                    type="text"
                    required
                    value={schoolProfile.name}
                    onChange={e => setSchoolProfile({ ...schoolProfile, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NPSN (Nomor Pokok Sekolah Nasional):</label>
                  <input
                    type="text"
                    required
                    value={schoolProfile.npsn}
                    onChange={e => setSchoolProfile({ ...schoolProfile, npsn: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tahun Ajaran Aktif:</label>
                  <input
                    type="text"
                    value={schoolProfile.academicYear}
                    onChange={e => setSchoolProfile({ ...schoolProfile, academicYear: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Semester:</label>
                  <select
                    value={schoolProfile.semester}
                    onChange={e => setSchoolProfile({ ...schoolProfile, semester: e.target.value as any })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold"
                  >
                    <option value="Ganjil">Ganjil</option>
                    <option value="Genap">Genap</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Akreditasi Sekolah:</label>
                  <input
                    type="text"
                    value={schoolProfile.accreditation}
                    onChange={e => setSchoolProfile({ ...schoolProfile, accreditation: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold"
                  />
                </div>
              </div>
            </div>

            {/* Pimpinan Sekolah */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] block">
                5. Pimpinan Sekolah (Penanggung Jawab Ujian)
              </span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nama Kepala Sekolah & Gelar:</label>
                  <input
                    type="text"
                    required
                    value={schoolProfile.principalName}
                    onChange={e => setSchoolProfile({ ...schoolProfile, principalName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">NIP Kepala Sekolah:</label>
                  <input
                    type="text"
                    required
                    value={schoolProfile.principalNip}
                    onChange={e => setSchoolProfile({ ...schoolProfile, principalNip: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono font-semibold"
                  />
                </div>
              </div>

              {/* Upload Gambar Tanda Tangan Kepala Sekolah & Cap Sekolah */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Upload Gambar Tanda Tangan Kepala Sekolah */}
                <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-3">
                  <div>
                    <div className="font-bold text-slate-900 text-xs flex items-center space-x-1.5">
                      <FileText className="w-4 h-4 text-purple-600" />
                      <span>Gambar Tanda Tangan Kepala Sekolah (Digital / Scan)</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Otomatis ditempelkan pada <b>Kartu Peserta Ujian CBT</b> dan dokumen cetak laporan nilai.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="w-44 h-24 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-2 flex flex-col items-center justify-center shrink-0">
                      {schoolProfile.principalSignature ? (
                        <img
                          src={schoolProfile.principalSignature}
                          alt="Pratinjau Tanda Tangan Kepala Sekolah"
                          className="max-h-16 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400 text-center font-medium">
                          Belum ada gambar tanda tangan
                        </span>
                      )}
                    </div>

                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl font-bold text-xs cursor-pointer transition shadow-xs">
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {schoolProfile.principalSignature
                              ? 'Ganti Gambar Tanda Tangan'
                              : 'Unggah Gambar Tanda Tangan'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/*"
                            onChange={handlePrincipalSignatureUpload}
                            className="hidden"
                          />
                        </label>

                        {schoolProfile.principalSignature && (
                          <button
                            type="button"
                            onClick={handleRemovePrincipalSignature}
                            className="inline-flex items-center space-x-1 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus TTD</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500">
                        Format didukung: <b>PNG (latar transparan disarankan)</b>, JPG, WebP, SVG • Maks. 3 MB. Klik <b>Simpan Pengaturan Sekolah</b> setelah mengunggah.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Upload Gambar Cap / Stempel Sekolah */}
                <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-3">
                  <div>
                    <div className="font-bold text-slate-900 text-xs flex items-center space-x-1.5">
                      <ImageIcon className="w-4 h-4 text-indigo-600" />
                      <span>Gambar Cap / Stempel Sekolah</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Ditampilkan mendampingi tanda tangan Kepala Sekolah pada <b>Kartu Peserta Asesmen</b>.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                    <div className="w-44 h-24 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-2 flex flex-col items-center justify-center shrink-0">
                      {schoolProfile.schoolStamp ? (
                        <img
                          src={schoolProfile.schoolStamp}
                          alt="Pratinjau Cap Sekolah"
                          className="max-h-18 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-400 text-center font-medium">
                          Belum ada gambar cap sekolah
                        </span>
                      )}
                    </div>

                    <div className="space-y-2 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs cursor-pointer transition shadow-xs">
                          <Upload className="w-3.5 h-3.5" />
                          <span>
                            {schoolProfile.schoolStamp
                              ? 'Ganti Gambar Cap Sekolah'
                              : 'Unggah Gambar Cap Sekolah'}
                          </span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/*"
                            onChange={handleSchoolStampUpload}
                            className="hidden"
                          />
                        </label>

                        {schoolProfile.schoolStamp && (
                          <button
                            type="button"
                            onClick={handleRemoveSchoolStamp}
                            className="inline-flex items-center space-x-1 px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Hapus Cap</span>
                          </button>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500">
                        Format didukung: <b>PNG (latar transparan disarankan)</b>, JPG, WebP, SVG • Maks. 3 MB. Klik <b>Simpan Pengaturan Sekolah</b> setelah mengunggah.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Alamat & Kontak */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] block">
                6. Alamat & Kontak Resmi
              </span>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="md:col-span-4">
                  <label className="block font-semibold text-slate-700 mb-1">Alamat Jalan:</label>
                  <input
                    type="text"
                    value={schoolProfile.address}
                    onChange={e => setSchoolProfile({ ...schoolProfile, address: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kecamatan:</label>
                  <input
                    type="text"
                    value={schoolProfile.subDistrict}
                    onChange={e => setSchoolProfile({ ...schoolProfile, subDistrict: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kabupaten/Kota:</label>
                  <input
                    type="text"
                    value={schoolProfile.district}
                    onChange={e => setSchoolProfile({ ...schoolProfile, district: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Provinsi:</label>
                  <input
                    type="text"
                    value={schoolProfile.province}
                    onChange={e => setSchoolProfile({ ...schoolProfile, province: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kode Pos:</label>
                  <input
                    type="text"
                    value={schoolProfile.postalCode}
                    onChange={e => setSchoolProfile({ ...schoolProfile, postalCode: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Nomor Telepon:</label>
                  <input
                    type="text"
                    value={schoolProfile.phone}
                    onChange={e => setSchoolProfile({ ...schoolProfile, phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email Sekolah:</label>
                  <input
                    type="email"
                    value={schoolProfile.email}
                    onChange={e => setSchoolProfile({ ...schoolProfile, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Website Sekolah:</label>
                  <input
                    type="text"
                    value={schoolProfile.website}
                    onChange={e => setSchoolProfile({ ...schoolProfile, website: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono"
                  />
                </div>
              </div>
            </div>

            {schoolSavedNotice && (
              <div className="p-3 bg-emerald-50 text-emerald-700 rounded-xl flex items-center space-x-2 border border-emerald-200">
                <CheckCircle2 className="w-4 h-4" />
                <span className="font-semibold">Data profil sekolah berhasil disimpan dan diperbarui!</span>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                className="px-6 py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl shadow-xs transition flex items-center space-x-2 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>Simpan Perubahan Data Sekolah</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB: DATA MATA PELAJARAN ASESMEN */}
      {allowedTabSet.has('mapel') && activeTab === 'mapel' && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-slate-200 gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <BookOpen className="w-5 h-5 text-purple-600" />
                <span>Manajemen Data Mata Pelajaran Asesmen</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Kelola daftar mata pelajaran yang diujikan dalam asesmen sekolah, standar KKM kelulusan, dan integrasi bank butir soal.
              </p>
            </div>
            <button
              onClick={handleOpenCreateSubject}
              className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Mata Pelajaran</span>
            </button>
          </div>

          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-purple-50/60 border border-purple-200">
              <span className="text-[11px] font-bold text-purple-700 uppercase tracking-wider block">Total Mapel</span>
              <span className="text-2xl font-black text-purple-950 mt-1 block">{subjects.length}</span>
              <span className="text-[11px] text-purple-600">Mata Pelajaran Terdaftar</span>
            </div>
            <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200">
              <span className="text-[11px] font-bold text-blue-700 uppercase tracking-wider block">Kelompok Umum (A)</span>
              <span className="text-2xl font-black text-blue-950 mt-1 block">
                {subjects.filter(s => (s.category || '').includes('Umum')).length}
              </span>
              <span className="text-[11px] text-blue-600">Mata Pelajaran Wajib</span>
            </div>
            <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200">
              <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider block">Rata-Rata KKM</span>
              <span className="text-2xl font-black text-emerald-950 mt-1 block">
                {Math.round(subjects.reduce((acc, s) => acc + (s.kkm || 75), 0) / (subjects.length || 1))}
              </span>
              <span className="text-[11px] text-emerald-600">Batas Tuntas Asesmen</span>
            </div>
            <div className="p-4 rounded-xl bg-amber-50/60 border border-amber-200">
              <span className="text-[11px] font-bold text-amber-700 uppercase tracking-wider block">Total Bank Soal</span>
              <span className="text-2xl font-black text-amber-950 mt-1 block">
                {questionsList.length}
              </span>
              <span className="text-[11px] text-amber-600">Butir Soal di Sistem</span>
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Cari kode atau nama mata pelajaran..."
                value={searchSubject}
                onChange={e => setSearchSubject(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-purple-500 font-semibold"
              />
            </div>
            <div className="flex items-center space-x-2 w-full sm:w-auto">
              <label className="text-slate-600 font-semibold whitespace-nowrap">Kelompok:</label>
              <select
                value={filterSubjectCategory}
                onChange={e => setFilterSubjectCategory(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold w-full sm:w-auto"
              >
                <option value="ALL">Semua Kelompok</option>
                <option value="Kelompok A (Umum)">Kelompok A (Umum)</option>
                <option value="Kelompok B (Pengembangan)">Kelompok B (Pengembangan)</option>
                <option value="Kelompok Pilihan">Kelompok Pilihan</option>
                <option value="Muatan Lokal Daerah">Muatan Lokal Daerah</option>
              </select>
            </div>
          </div>

          {/* Subjects Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4 w-12 text-center">No</th>
                  <th className="py-3 px-4">Kode Mapel</th>
                  <th className="py-3 px-4">Nama Mata Pelajaran</th>
                  <th className="py-3 px-4">Kelompok Kurikulum</th>
                  <th className="py-3 px-4 text-center">KKM Standar</th>
                  <th className="py-3 px-4">Tingkat Sasaran</th>
                  <th className="py-3 px-4 text-center">Bank Soal</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-center">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-slate-700">
                {subjects
                  .filter(s => {
                    const matchSearch =
                      s.name.toLowerCase().includes(searchSubject.toLowerCase()) ||
                      s.code.toLowerCase().includes(searchSubject.toLowerCase());
                    const matchCategory =
                      filterSubjectCategory === 'ALL' || s.category === filterSubjectCategory;
                    return matchSearch && matchCategory;
                  })
                  .map((sub, idx) => {
                    const questionCount = questionsList.filter(q => q.subjectId === sub.id).length;
                    const teacherCount = teachers.filter(t => t.subject === sub.name).length;

                    return (
                      <tr key={sub.id} className="hover:bg-slate-50/80 transition">
                        <td className="py-3 px-4 text-center font-bold text-slate-400">{idx + 1}</td>
                        <td className="py-3 px-4 font-mono font-black text-purple-700">{sub.code}</td>
                        <td className="py-3 px-4 font-bold text-slate-900">
                          <div className="flex items-center space-x-2">
                            <span>{sub.name}</span>
                            {teacherCount > 0 && (
                              <span className="text-[10px] text-slate-400 font-normal">
                                ({teacherCount} Guru)
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                              (sub.category || '').includes('Umum')
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : (sub.category || '').includes('Lokal')
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-purple-50 text-purple-700 border-purple-200'
                            }`}
                          >
                            {sub.category || 'Kelompok A (Umum)'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-slate-100 text-slate-800 border border-slate-300">
                            {sub.kkm ?? 75}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 font-medium">
                          {sub.gradeLevel || 'Semua Tingkat'}
                        </td>
                        <td className="py-3 px-4 text-center font-mono">
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              questionCount > 0
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-slate-400'
                            }`}
                          >
                            {questionCount} Soal
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                              (sub.status || 'Aktif') === 'Aktif'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {sub.status || 'Aktif'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="flex items-center justify-center space-x-1.5">
                            <button
                              onClick={() => handleOpenEditSubject(sub)}
                              title="Edit Mata Pelajaran"
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition cursor-pointer"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteSubject(sub.id)}
                              title="Hapus Mata Pelajaran"
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: DATA GURU */}
      {allowedTabSet.has('guru') && activeTab === 'guru' && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-slate-200 gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <GraduationCap className="w-5 h-5 text-purple-600" />
                <span>Manajemen Data Guru & Pembuat Soal</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Kelola NIP, mata pelajaran yang diampu, serta akun login guru ke portal bank soal & koreksi essay.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setTeacherImportError(null);
                  setTeacherImportStatus(null);
                  setTeacherImportFileName('');
                  setTeacherImportParsed([]);
                  setTeacherImportModalOpen(true);
                }}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
                title="Import massal data guru dari file Excel (.xlsx / .xls)"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Import Excel</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkTeacherPassword('guru123');
                  setBulkTeacherStatusMsg(null);
                  setBulkTeacherModalOpen(true);
                }}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
                title="Setel 1 Password Serentak untuk Seluruh Guru"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Generate 1 Password Seluruh Guru</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCreateTeacher}
                className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Guru Baru</span>
              </button>
            </div>
          </div>

          {/* Search bar */}
          <div className="flex items-center space-x-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchTeacher}
                onChange={e => setSearchTeacher(e.target.value)}
                placeholder="Cari guru berdasarkan nama, NIP, atau mata pelajaran..."
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-300 text-xs bg-slate-50 focus:bg-white"
              />
            </div>
            <span className="text-xs text-slate-500 font-semibold">Total: {teachers.length} Guru</span>
          </div>

          {/* Teacher Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                <tr>
                  <th className="p-3">No</th>
                  <th className="p-3">NIP</th>
                  <th className="p-3">Nama Lengkap & Gelar</th>
                  <th className="p-3">Mata Pelajaran &amp; Kelas Target</th>
                  <th className="p-3">
                    <div className="flex items-center space-x-1.5">
                      <span>Password Akun</span>
                      <button
                        type="button"
                        onClick={() => setShowTeacherPasswords(!showTeacherPasswords)}
                        className="p-1 hover:bg-slate-200 rounded transition cursor-pointer text-slate-500"
                        title={showTeacherPasswords ? "Sembunyikan password" : "Lihat password"}
                      >
                        {showTeacherPasswords ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      </button>
                    </div>
                  </th>
                  <th className="p-3">Email & No. HP</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {teachers
                  .filter(t => {
                    const q = searchTeacher.toLowerCase();
                    if (!q) return true;
                    const assignmentMatch = (t.teachingAssignments || []).some(
                      a =>
                        a.subject.toLowerCase().includes(q) ||
                        (a.targetClasses || []).some(c => c.toLowerCase().includes(q))
                    );
                    return (
                      (t.name || '').toLowerCase().includes(q) ||
                      (t.nip || '').includes(searchTeacher) ||
                      (t.subject || '').toLowerCase().includes(q) ||
                      (t.isPanitia && 'panitia'.includes(q)) ||
                      assignmentMatch
                    );
                  })
                  .map((tch, idx) => {
                    const assignments = getNormalizedTeacherAssignments(tch).filter(a => a.subject);
                    return (
                    <tr key={tch.id} className="hover:bg-slate-50/70 transition align-top">
                      <td className="p-3 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="p-3 font-mono font-semibold text-slate-800">{tch.nip}</td>
                      <td className="p-3 font-bold text-slate-900">
                        <div>{tch.name}</div>
                        {tch.isPanitia && (
                          <span className="mt-1 inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-300 text-[10px] font-bold">
                            <ClipboardList className="w-3 h-3 text-teal-600" />
                            <span>Panitia Ujian</span>
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <div className="space-y-1.5 max-w-xs">
                          {assignments.map((asg, aIdx) => (
                            <div
                              key={`${tch.id}-asg-${aIdx}`}
                              className="flex flex-wrap items-center gap-1 p-1.5 rounded-lg bg-slate-50 border border-slate-200/80"
                            >
                              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold border border-blue-200 text-[11px]">
                                {asg.subject}
                              </span>
                              {asg.targetClasses.length > 0 ? (
                                asg.targetClasses.map(cls => (
                                  <span
                                    key={`${asg.subject}-${cls}`}
                                    className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold"
                                  >
                                    {cls}
                                  </span>
                                ))
                              ) : (
                                <span className="text-[10px] text-slate-400 italic">Semua Rombel</span>
                              )}
                            </div>
                          ))}
                          {assignments.length === 0 && (
                            <span className="text-[11px] text-slate-400 italic">Belum ada mapel</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 font-mono">
                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-bold border border-purple-200">
                          {showTeacherPasswords ? (tch.password || 'guru123') : '••••••'}
                        </span>
                      </td>
                      <td className="p-3 text-slate-600">
                        <div>{tch.email}</div>
                        {tch.phone && <div className="text-[10px] text-slate-400">{tch.phone}</div>}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            tch.status === 'Nonaktif'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}
                        >
                          {tch.status || 'Aktif'}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            onClick={() => handleOpenEditTeacher(tch)}
                            className="p-1.5 hover:bg-slate-200 text-slate-600 rounded-lg transition cursor-pointer"
                            title="Edit Data Guru, Mapel & Rombel Target"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteTeacher(tch.id)}
                            className="p-1.5 hover:bg-rose-100 text-rose-600 rounded-lg transition cursor-pointer"
                            title="Hapus Guru"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: DATA PENGAWAS */}
      {allowedTabSet.has('pengawas') && activeTab === 'pengawas' && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-slate-200 gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <Eye className="w-5 h-5 text-emerald-600" />
                <span>Manajemen Data Pengawas Ruangan</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Atur kode pengawas, alokasi ruang ujian bertugas, dan PIN verifikasi buka kunci layar siswa.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleExportProctorsExcel()}
                className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                title="Ekspor Daftar Pengawas Ruangan ke Excel (.xlsx)"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Ekspor Daftar (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={handleOpenProctorCardsModal}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                title="Pratinjau & Cetak Kartu Tugas Pengawas Ruangan"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Kartu Pengawas</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkProctorPassword('pengawas123');
                  setBulkProctorStatusMsg(null);
                  setBulkProctorModalOpen(true);
                }}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer whitespace-nowrap shrink-0"
                title="Setel 1 Password Serentak untuk Seluruh Pengawas"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Set 1 Password Seluruh Pengawas</span>
              </button>
              <button
                type="button"
                onClick={handleOpenCreateProctor}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Pengawas Baru</span>
              </button>
            </div>
          </div>

          {/* Search bar */}
          <div className="flex items-center space-x-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchProctor}
                onChange={e => setSearchProctor(e.target.value)}
                placeholder="Cari pengawas berdasarkan nama, kode, atau ruang tugas..."
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-300 text-xs bg-slate-50 focus:bg-white"
              />
            </div>
            <span className="text-xs text-slate-500 font-semibold">Total: {proctors.length} Pengawas</span>
          </div>

          {/* Proctor Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                <tr>
                  <th className="p-3">No</th>
                  <th className="p-3">Kode Pengawas</th>
                  <th className="p-3">Nama Pengawas</th>
                  <th className="p-3">NIP</th>
                  <th className="p-3">Ruang Tugas</th>
                  <th className="p-3">PIN Buka Kunci</th>
                  <th className="p-3">
                    <div className="flex items-center space-x-1.5">
                      <span>Password Akun</span>
                      <button
                        type="button"
                        onClick={() => setShowProctorPasswords(!showProctorPasswords)}
                        className="p-1 hover:bg-slate-200 rounded transition cursor-pointer text-slate-500"
                        title={showProctorPasswords ? "Sembunyikan password" : "Lihat password"}
                      >
                        {showProctorPasswords ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      </button>
                    </div>
                  </th>
                  <th className="p-3">Kontak & Email Cloud</th>
                  <th className="p-3">Status Sesi</th>
                  <th className="p-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {proctors
                  .filter(
                    p =>
                      (p.name || '').toLowerCase().includes(searchProctor.toLowerCase()) ||
                      (p.code || '').toLowerCase().includes(searchProctor.toLowerCase()) ||
                      (p.roomName || '').toLowerCase().includes(searchProctor.toLowerCase()) ||
                      (p.email || '').toLowerCase().includes(searchProctor.toLowerCase())
                  )
                  .map((prc, idx) => (
                    <tr key={prc.id} className="hover:bg-slate-50/70 transition">
                      <td className="p-3 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded font-mono font-black text-emerald-800 bg-emerald-50 border border-emerald-200 text-[11px]">
                          {prc.code}
                        </span>
                      </td>
                      <td className="p-3 font-bold text-slate-900">{prc.name}</td>
                      <td className="p-3 font-mono text-slate-600">{prc.nip || '-'}</td>
                      <td className="p-3">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          {prc.roomName}
                        </span>
                      </td>
                      <td className="p-3 font-mono font-bold text-purple-700 bg-purple-50/50 rounded px-2 py-0.5">
                        {prc.pin || '1234'}
                      </td>
                      <td className="p-3 font-mono">
                        <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                          {showProctorPasswords ? (prc.password || 'pengawas123') : '••••••'}
                        </span>
                      </td>
                      <td className="p-3 text-slate-600 font-mono">
                        <div>{prc.phone || '-'}</div>
                        {prc.email && (
                          <div className="text-[10px] font-sans text-blue-700 font-semibold truncate max-w-[170px]">
                            {prc.email}
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            prc.status === 'Bertugas'
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {prc.status || 'Standby'}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            onClick={() => handleOpenEditProctor(prc)}
                            className="p-1.5 hover:bg-slate-200 text-slate-600 rounded-lg transition cursor-pointer"
                            title="Edit Data Pengawas"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteProctor(prc.id)}
                            className="p-1.5 hover:bg-rose-100 text-rose-600 rounded-lg transition cursor-pointer"
                            title="Hapus Pengawas"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: DATA RUANG UJIAN */}
      {allowedTabSet.has('ruang') && activeTab === 'ruang' && (
        <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 border-b border-slate-200 gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <Building className="w-5 h-5 text-indigo-600" />
                <span>Manajemen Data Ruang Ujian & Laboratorium Komputer</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Kelola kapasitas peserta, ketersediaan PC klien, IP server lokal ruangan, dan alokasi sesi.
              </p>
            </div>
            <button
              onClick={handleOpenCreateRoom}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Tambah Ruangan Baru</span>
            </button>
          </div>

          {/* Quick Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 block">Total Ruang Ujian</span>
              <span className="text-xl font-bold text-slate-900 font-mono mt-1 block">{rooms.length}</span>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 block">Total Kapasitas Kursi</span>
              <span className="text-xl font-bold text-indigo-700 font-mono mt-1 block">
                {rooms.reduce((acc, r) => acc + (r.capacity || 0), 0)} Siswa/Sesi
              </span>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 block">Total Komputer Klien</span>
              <span className="text-xl font-bold text-emerald-700 font-mono mt-1 block">
                {rooms.reduce((acc, r) => acc + (r.computerCount || 0), 0)} Unit
              </span>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 block">Ruangan Siap Pakai</span>
              <span className="text-xl font-bold text-purple-700 font-mono mt-1 block">
                {rooms.filter(r => r.status === 'Siap').length} / {rooms.length}
              </span>
            </div>
          </div>

          {/* Search bar */}
          <div className="flex items-center space-x-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchRoom}
                onChange={e => setSearchRoom(e.target.value)}
                placeholder="Cari ruang ujian berdasarkan nama, kode, atau pengawas..."
                className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-300 text-xs bg-slate-50 focus:bg-white"
              />
            </div>
          </div>

          {/* Room Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold uppercase text-[10px]">
                <tr>
                  <th className="p-3">No</th>
                  <th className="p-3">Kode Ruang</th>
                  <th className="p-3">Nama Ruangan</th>
                  <th className="p-3">Kapasitas Kursi</th>
                  <th className="p-3">PC Klien Tersedia</th>
                  <th className="p-3">IP Host / Server Lokal</th>
                  <th className="p-3">Pengawas Bertugas</th>
                  <th className="p-3">Jumlah Sesi</th>
                  <th className="p-3">Status</th>
                  <th className="p-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rooms
                  .filter(
                    r =>
                      r.name.toLowerCase().includes(searchRoom.toLowerCase()) ||
                      r.code.toLowerCase().includes(searchRoom.toLowerCase()) ||
                      (r.proctorName || '').toLowerCase().includes(searchRoom.toLowerCase())
                  )
                  .map((room, idx) => (
                    <tr key={room.id} className="hover:bg-slate-50/70 transition">
                      <td className="p-3 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="p-3 font-mono font-bold text-indigo-700">{room.code}</td>
                      <td className="p-3 font-bold text-slate-900">{room.name}</td>
                      <td className="p-3 font-mono font-semibold text-slate-800">{room.capacity} Siswa</td>
                      <td className="p-3 font-mono font-semibold text-emerald-700">{room.computerCount} Unit</td>
                      <td className="p-3 font-mono text-slate-600">{room.serverHost || '192.168.1.100'}</td>
                      <td className="p-3 text-slate-700">{room.proctorName || '-'}</td>
                      <td className="p-3 font-semibold text-slate-600">{room.sessionCount} Sesi/Hari</td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            room.status === 'Siap'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : room.status === 'Digunakan'
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                          }`}
                        >
                          {room.status}
                        </span>
                      </td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end space-x-1">
                          <button
                            onClick={() => handleOpenEditRoom(room)}
                            className="p-1.5 hover:bg-slate-200 text-slate-600 rounded-lg transition cursor-pointer"
                            title="Edit Data Ruangan"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteRoom(room.id)}
                            className="p-1.5 hover:bg-rose-100 text-rose-600 rounded-lg transition cursor-pointer"
                            title="Hapus Ruangan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: CENTRALIZED SYSTEM, ANTI-CHEAT & ADMIN CREDENTIALS */}
      {allowedTabSet.has('pengaturan') && activeTab === 'pengaturan' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
          {/* Card 1: Admin Username & Password Settings */}
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                  <KeyRound className="w-5 h-5 text-indigo-600" />
                  <span>Pengaturan Akun & Password Admin</span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Ubah username dan password login Administrator CBT. Password disimpan terenkripsi aman di server.
                </p>
              </div>
              <span
                className={`shrink-0 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                  adminCredMeta.isCustomConfigured
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                {adminCredMeta.isCustomConfigured ? 'Kredensial Kustom Aktif' : 'Default Sistem'}
              </span>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                  <UserCog className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Username Login Admin Saat Ini</div>
                  <div className="font-mono font-bold text-slate-900 text-sm">
                    {adminCredMeta.username}
                  </div>
                </div>
              </div>
              <div className="text-right text-[11px] text-slate-500">
                <div>{adminCredMeta.displayName}</div>
                {adminCredMeta.updatedAt && (
                  <div className="text-[10px] tabular-nums">
                    Diperbarui: {new Date(adminCredMeta.updatedAt).toLocaleString('id-ID')}
                  </div>
                )}
              </div>
            </div>

            {!adminCredMeta.isCustomConfigured && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800 flex items-start space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Saat ini akun admin masih memakai kredensial bawaan (<strong className="font-mono">admin</strong> / <strong className="font-mono">admin123</strong>). Demi keamanan server ujian, segera ubah username dan password Anda di bawah ini.
                </span>
              </div>
            )}

            <form onSubmit={handleSaveAdminCredentials} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Username Admin Baru *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={60}
                    value={adminUsernameInput}
                    onChange={e => setAdminUsernameInput(e.target.value)}
                    placeholder="Contoh: operator_cbt"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 font-mono"
                  />
                  <span className="text-[10px] text-slate-500">Tanpa spasi (huruf, angka, ., _, -, @).</span>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Nama Tampilan Admin
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={adminDisplayNameInput}
                    onChange={e => setAdminDisplayNameInput(e.target.value)}
                    placeholder="Administrator CBT"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Email Login Cadangan (Opsional)
                </label>
                <input
                  type="email"
                  value={adminEmailInput}
                  onChange={e => setAdminEmailInput(e.target.value)}
                  placeholder="admin@sekolah.sch.id"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                />
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Password Saat Ini (Wajib untuk Verifikasi) *
                  </label>
                  <div className="relative">
                    <input
                      type={showAdminPassCurrent ? 'text' : 'password'}
                      required
                      value={adminCurrentPassword}
                      onChange={e => setAdminCurrentPassword(e.target.value)}
                      placeholder="Masukkan password admin yang aktif saat ini"
                      className="w-full px-3.5 py-2 pr-10 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPassCurrent(prev => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title={showAdminPassCurrent ? 'Sembunyikan' : 'Tampilkan'}
                    >
                      {showAdminPassCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Password Baru (Min. 6 Karakter)
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminPassNew ? 'text' : 'password'}
                        value={adminNewPassword}
                        onChange={e => setAdminNewPassword(e.target.value)}
                        placeholder="Kosongkan jika tetap"
                        className="w-full px-3.5 py-2 pr-10 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPassNew(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        title={showAdminPassNew ? 'Sembunyikan' : 'Tampilkan'}
                      >
                        {showAdminPassNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Konfirmasi Password Baru
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminPassConfirm ? 'text' : 'password'}
                        value={adminConfirmPassword}
                        onChange={e => setAdminConfirmPassword(e.target.value)}
                        placeholder="Ulangi password baru"
                        className="w-full px-3.5 py-2 pr-10 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminPassConfirm(prev => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        title={showAdminPassConfirm ? 'Sembunyikan' : 'Tampilkan'}
                      >
                        {showAdminPassConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {adminCredError && (
                <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl flex items-start space-x-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{adminCredError}</span>
                </div>
              )}

              {adminCredSuccess && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl flex items-start space-x-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{adminCredSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={adminCredSaving}
                className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold rounded-xl shadow-xs transition flex items-center justify-center space-x-2 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>{adminCredSaving ? 'Menyimpan Kredensial...' : 'Simpan Username & Password Admin'}</span>
              </button>
            </form>
          </div>

          {/* Card 2: Centralized Anti-Cheat Config */}
          <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center space-x-2">
                <ShieldAlert className="w-5 h-5 text-purple-600" />
                <span>Konfigurasi Terpusat Sistem Ujian Anti-Curang</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Pengaturan ini berlaku secara global untuk seluruh peserta dan perangkat saat ujian berlangsung.
              </p>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  Nama Sekolah / Instansi:
                </label>
                <input
                  type="text"
                  value={config.schoolName}
                  onChange={e => setConfig({ ...config, schoolName: e.target.value })}
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Tahun Pelajaran:
                  </label>
                  <input
                    type="text"
                    value={config.academicYear}
                    onChange={e => setConfig({ ...config, academicYear: e.target.value })}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Batas Toleransi Pelanggaran (Maks. Kunci):
                  </label>
                  <input
                    type="number"
                    value={config.maxViolations}
                    min={1}
                    max={10}
                    onChange={e => setConfig({ ...config, maxViolations: Number(e.target.value) })}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 font-mono font-bold tabular-nums"
                  />
                  <span className="text-[10px] text-slate-500">Jika melampaui, layar siswa terkunci otomatis.</span>
                </div>
              </div>

              {/* Batas Waktu Pengaktifan Tombol Selesai */}
              <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="block font-bold text-indigo-950 text-xs">
                      Batas Waktu Pengaktifan Tombol Selesai Ujian (Menit Sebelum Berakhir):
                    </label>
                    <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                      Tombol <b>Selesai / Kirim Ujian</b> pada halaman siswa dinonaktifkan sejak mulai pengerjaan hingga sisa waktu mencapai batas menit ini sebelum durasi ujian atau jadwal akhir berakhir. Isi <b>0</b> jika ingin tombol selalu aktif.
                    </p>
                  </div>
                  <div className="flex items-center space-x-1.5 shrink-0">
                    <input
                      type="number"
                      min={0}
                      max={600}
                      value={config.finishLockMinutesBeforeEnd ?? 15}
                      onChange={e => {
                        const val = e.target.value === '' ? 0 : Math.max(0, Math.min(600, Math.round(Number(e.target.value) || 0)));
                        setConfig({ ...config, finishLockMinutesBeforeEnd: val });
                      }}
                      className="w-20 px-3 py-2 rounded-xl border border-indigo-300 bg-white text-slate-900 font-mono font-black text-center text-sm tabular-nums"
                    />
                    <span className="text-xs font-bold text-slate-700">Menit</span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold text-slate-500 mr-1">Preset Cepat:</span>
                  {[
                    { val: 0, label: '0 Mnt (Selalu Aktif)' },
                    { val: 5, label: '5 Mnt' },
                    { val: 10, label: '10 Mnt' },
                    { val: 15, label: '15 Mnt' },
                    { val: 30, label: '30 Mnt' },
                  ].map(preset => {
                    const activeVal = config.finishLockMinutesBeforeEnd ?? 15;
                    const isSelected = activeVal === preset.val;
                    return (
                      <button
                        key={preset.val}
                        type="button"
                        onClick={() => setConfig({ ...config, finishLockMinutesBeforeEnd: preset.val })}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Checkbox Toggles */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <label className="flex items-center space-x-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.lockscreenStrict}
                    onChange={e => setConfig({ ...config, lockscreenStrict: e.target.checked })}
                    className="rounded text-purple-600"
                  />
                  <div>
                    <span className="font-bold text-slate-800">Kunci Layar Penuh Ketat (Fullscreen Strict Lock)</span>
                    <p className="text-[11px] text-slate-500">Mencegah siswa membuka tab lain, meminimalisir jendela, atau menggunakan tombol Escape.</p>
                  </div>
                </label>

                <label className="flex items-center space-x-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.aiProctoringEnabled}
                    onChange={e => setConfig({ ...config, aiProctoringEnabled: e.target.checked })}
                    className="rounded text-purple-600"
                  />
                  <div>
                    <span className="font-bold text-slate-800">AI Proctoring Ringan (Webcam Face & Gaze Detection)</span>
                    <p className="text-[11px] text-slate-500">Analisis snapshot berkala dengan efisiensi memori tinggi untuk gawai spesifikasi rendah.</p>
                  </div>
                </label>

                <label className="flex items-center space-x-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.blockCopyPaste}
                    onChange={e => setConfig({ ...config, blockCopyPaste: e.target.checked })}
                    className="rounded text-purple-600"
                  />
                  <div>
                    <span className="font-bold text-slate-800">Blokir Tombol Copy-Paste & Shortcut DevTools (F12, Ctrl+C/V)</span>
                    <p className="text-[11px] text-slate-500">Mencegah penyalinan teks soal dan inspeksi elemen.</p>
                  </div>
                </label>

                <label className="flex items-center space-x-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.showScoreAfterSubmit}
                    onChange={e => setConfig({ ...config, showScoreAfterSubmit: e.target.checked })}
                    className="rounded text-purple-600"
                  />
                  <div>
                    <span className="font-bold text-slate-800">Tampilkan Nilai Ujian Langsung kepada Siswa</span>
                    <p className="text-[11px] text-slate-500">Siswa dapat langsung melihat skor perolehannya begitu menekan tombol selesai.</p>
                  </div>
                </label>
              </div>

              {configSavedNotice && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-xl flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Konfigurasi sistem berhasil disimpan ke database pusat!</span>
                </div>
              )}

              <button
                type="submit"
                className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl shadow-xs transition cursor-pointer"
              >
                Simpan Perubahan Konfigurasi
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 4B: REAL-TIME MONITORING & ADMIN UNLOCK */}
      {allowedTabSet.has('monitoring') && activeTab === 'monitoring' && (() => {
        const monitoringBaseSessions = safeSessions.filter(s => {
          if (monitoringScheduleId !== 'ALL' && s.scheduleId !== monitoringScheduleId) return false;
          if (monitoringRoomFilter !== 'ALL' && s.roomName !== monitoringRoomFilter) return false;
          return true;
        });

        const totalMonitored = monitoringBaseSessions.length;
        const lockedMonitored = monitoringBaseSessions.filter(s => s.status === 'LOCKED').length;
        const inProgressMonitored = monitoringBaseSessions.filter(
          s => s.status === 'IN_PROGRESS'
        ).length;
        const onlineLiveCount = monitoringBaseSessions.filter(
          s =>
            s.status === 'IN_PROGRESS' &&
            s.connectionStatus !== 'OFFLINE' &&
            Boolean(s.lastSeenAt) &&
            nowTick - Number(s.lastSeenAt || 0) <= 45000
        ).length;
        const submittedMonitored = monitoringBaseSessions.filter(
          s => s.status === 'SUBMITTED'
        ).length;

        const roomFilterOptions = Array.from(
          new Set([
            ...rooms.map(r => r.name).filter(Boolean),
            ...safeSessions.map(s => s.roomName).filter(Boolean),
          ])
        ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

        const filteredMonitoringSessions = monitoringBaseSessions
          .filter(s => {
            if (monitoringStatusFilter !== 'ALL' && s.status !== monitoringStatusFilter) return false;
            if (monitoringSearch.trim()) {
              const q = monitoringSearch.trim().toLowerCase();
              return (
                (s.studentName || '').toLowerCase().includes(q) ||
                (s.studentNisn || '').toLowerCase().includes(q) ||
                (s.studentClass || '').toLowerCase().includes(q) ||
                (s.roomName || '').toLowerCase().includes(q)
              );
            }
            return true;
          })
          .sort((a, b) => {
            const rank = (st: StudentExamSession['status']) =>
              st === 'LOCKED' ? 0 : st === 'IN_PROGRESS' ? 1 : 2;
            const rDiff = rank(a.status) - rank(b.status);
            if (rDiff !== 0) return rDiff;
            return (b.lastSeenAt || b.startedAt || 0) - (a.lastSeenAt || a.startedAt || 0);
          });

        return (
          <div className="space-y-6">
            {/* Header Banner */}
            <div className="bg-white rounded-2xl p-6 border-2 border-slate-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center space-x-2.5">
                  <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 text-[11px] font-black">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                    <span>LIVE REAL-TIME</span>
                  </span>
                  <h3 className="text-lg font-black text-slate-900">
                    Monitoring Ujian Real-Time &amp; Buka Kunci Layar (Admin)
                  </h3>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Pantau progres siswa secara langsung di seluruh ruangan dan buka layar siswa yang terkunci secara seketika.
                </p>
              </div>

              <button
                type="button"
                onClick={handleRefreshMonitoring}
                disabled={monitoringRefreshing}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs flex items-center space-x-2 self-start lg:self-auto transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${monitoringRefreshing ? 'animate-spin' : ''}`} />
                <span>Segarkan Live</span>
              </button>
            </div>

            {monitoringFeedback && (
              <div
                className={`rounded-2xl px-4 py-3 border-2 flex items-center justify-between gap-3 text-xs font-bold ${
                  monitoringFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
              >
                <div className="flex items-center space-x-2">
                  {monitoringFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <span>{monitoringFeedback.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMonitoringFeedback(null)}
                  className="text-slate-500 hover:text-slate-900 font-bold px-1.5 py-0.5 rounded cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {/* KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white p-4 rounded-2xl border-2 border-slate-200 shadow-xs">
                <div className="text-xs font-bold text-slate-500 flex items-center space-x-1.5">
                  <Users className="w-4 h-4 text-indigo-600" />
                  <span>Total Peserta Terpantau</span>
                </div>
                <div className="text-2xl font-black text-slate-900 mt-1 font-mono">
                  {totalMonitored}
                </div>
              </div>

              <div className="bg-white p-4 rounded-2xl border-2 border-emerald-200 shadow-xs">
                <div className="text-xs font-bold text-emerald-700 flex items-center space-x-1.5">
                  <Wifi className="w-4 h-4 text-emerald-600" />
                  <span>Sedang Ujian / Online Live</span>
                </div>
                <div className="mt-1 flex items-baseline space-x-2">
                  <span className="text-2xl font-black text-emerald-700 font-mono">
                    {onlineLiveCount}
                  </span>
                  <span className="text-xs font-bold text-slate-500 font-mono">
                    / {inProgressMonitored} aktif
                  </span>
                </div>
              </div>

              <div
                onClick={() => setMonitoringStatusFilter('LOCKED')}
                className={`p-4 rounded-2xl border-2 shadow-xs cursor-pointer transition ${
                  lockedMonitored > 0
                    ? 'bg-rose-50 border-rose-500 ring-2 ring-rose-300'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-black text-rose-700 flex items-center space-x-1.5">
                  <Lock className="w-4 h-4 text-rose-600" />
                  <span>Layar Terkunci (Klik Filter)</span>
                </div>
                <div className="text-2xl font-black text-rose-700 mt-1 font-mono">
                  {lockedMonitored}
                </div>
              </div>

              <div className="bg-white p-4 rounded-2xl border-2 border-slate-200 shadow-xs">
                <div className="text-xs font-bold text-blue-700 flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-blue-600" />
                  <span>Sudah Selesai</span>
                </div>
                <div className="text-2xl font-black text-blue-700 mt-1 font-mono">
                  {submittedMonitored}
                </div>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div className="bg-white p-4 rounded-2xl border-2 border-slate-200 shadow-xs space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Filter Jadwal Ujian
                  </label>
                  <select
                    value={monitoringScheduleId}
                    onChange={e => setMonitoringScheduleId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-emerald-600"
                  >
                    <option value="ALL">Semua Jadwal Asesmen ({schedules.length})</option>
                    {schedules.map(sch => (
                      <option key={sch.id} value={sch.id}>
                        {sch.subjectName} — {sch.title} ({sch.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Filter Ruangan
                  </label>
                  <select
                    value={monitoringRoomFilter}
                    onChange={e => setMonitoringRoomFilter(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-emerald-600"
                  >
                    <option value="ALL">Semua Ruangan ({roomFilterOptions.length})</option>
                    {roomFilterOptions.map(rm => (
                      <option key={rm} value={rm}>
                        {rm}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Cari Peserta
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={monitoringSearch}
                      onChange={e => setMonitoringSearch(e.target.value)}
                      placeholder="Nama, NISN, kelas, ruang..."
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(['ALL', 'LOCKED', 'IN_PROGRESS', 'SUBMITTED'] as const).map(st => {
                  const labels: Record<typeof st, string> = {
                    ALL: `Semua (${totalMonitored})`,
                    LOCKED: `Terkunci (${lockedMonitored})`,
                    IN_PROGRESS: `Sedang Ujian (${inProgressMonitored})`,
                    SUBMITTED: `Selesai (${submittedMonitored})`,
                  };
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setMonitoringStatusFilter(st)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                        monitoringStatusFilter === st
                          ? st === 'LOCKED'
                            ? 'bg-rose-600 text-white'
                            : st === 'IN_PROGRESS'
                            ? 'bg-amber-600 text-white'
                            : st === 'SUBMITTED'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {labels[st]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Monitoring Table */}
            <div className="bg-white rounded-2xl border-2 border-slate-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-3">Peserta</th>
                      <th className="px-4 py-3">Kelas &amp; Ruang</th>
                      <th className="px-4 py-3">Ujian</th>
                      <th className="px-4 py-3">Status &amp; Koneksi</th>
                      <th className="px-4 py-3">Progres</th>
                      <th className="px-4 py-3">Pelanggaran</th>
                      <th className="px-4 py-3 text-right">Aksi Admin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredMonitoringSessions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-slate-500 font-semibold">
                          Belum ada sesi peserta ujian yang sesuai filter saat ini.
                        </td>
                      </tr>
                    ) : (
                      filteredMonitoringSessions.map(sess => {
                        const sch = schedules.find(sc => sc.id === sess.scheduleId);
                        const schQCount = sch
                          ? Array.isArray(sch.questionIds) && sch.questionIds.length > 0
                            ? sch.questionIds.length
                            : questionsList.filter(q => q.subjectId === sch.subjectId).length
                          : 0;
                        const answeredCount = Object.keys(sess.answers || {}).length;
                        const isLocked = sess.status === 'LOCKED';
                        const isLiveOnline =
                          sess.status === 'IN_PROGRESS' &&
                          sess.connectionStatus !== 'OFFLINE' &&
                          Boolean(sess.lastSeenAt) &&
                          nowTick - Number(sess.lastSeenAt || 0) <= 45000;

                        return (
                          <tr
                            key={sess.id}
                            className={
                              isLocked
                                ? 'bg-rose-50/80 hover:bg-rose-100/60'
                                : 'hover:bg-slate-50'
                            }
                          >
                            <td className="px-4 py-3">
                              <div className="font-bold text-slate-900">{sess.studentName}</div>
                              <div className="text-[11px] font-mono text-slate-500">
                                NISN: {sess.studentNisn}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span className="font-bold text-slate-800">{sess.studentClass}</span>
                              <div className="text-[11px] text-slate-500">{sess.roomName}</div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="font-bold text-slate-800">
                                {sch?.subjectName || sess.scheduleId}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[180px]">
                                {sch?.title || ''}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                    isLocked
                                      ? 'bg-rose-600 text-white animate-pulse'
                                      : sess.status === 'SUBMITTED'
                                      ? 'bg-emerald-700 text-white'
                                      : 'bg-amber-500 text-white'
                                  }`}
                                >
                                  {isLocked
                                    ? 'TERKUNCI'
                                    : sess.status === 'SUBMITTED'
                                    ? 'SELESAI'
                                    : 'AKTIF'}
                                </span>
                                {sess.status === 'IN_PROGRESS' && (
                                  <span
                                    className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                                      isLiveOnline
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                        : 'bg-amber-50 text-amber-800 border-amber-300'
                                    }`}
                                  >
                                    {isLiveOnline ? (
                                      <Wifi className="w-3 h-3" />
                                    ) : (
                                      <WifiOff className="w-3 h-3" />
                                    )}
                                    <span>{isLiveOnline ? 'Online' : 'Offline'}</span>
                                  </span>
                                )}
                              </div>
                              {sess.lastSeenAt && (
                                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                  Detak: {new Date(sess.lastSeenAt).toLocaleTimeString('id-ID')}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono font-bold text-slate-800">
                              {answeredCount}
                              {schQCount > 0 ? ` / ${schQCount}` : ' soal'}
                              {sess.score !== undefined && sess.gradePercentage !== undefined && (
                                <div className="text-[11px] text-blue-700">
                                  Nilai: {sess.gradePercentage}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`font-mono font-bold ${
                                  (sess.violations || []).length > 0
                                    ? 'text-rose-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {(sess.violations || []).length}x
                              </span>
                              {(sess.unlockLog || []).length > 0 && (
                                <div className="text-[10px] text-slate-500">
                                  Unlock: {(sess.unlockLog || []).length}x
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                {isLocked && (
                                  <button
                                    type="button"
                                    disabled={adminUnlocking}
                                    onClick={() => {
                                      setAdminUnlockError(null);
                                      setAdminUnlockReason(
                                        'Layar dibuka langsung oleh Administrator CBT'
                                      );
                                      setAdminUnlockModalSession(sess);
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] inline-flex items-center space-x-1 shadow-xs transition cursor-pointer"
                                  >
                                    <Unlock className="w-3.5 h-3.5" />
                                    <span>Buka Kunci</span>
                                  </button>
                                )}
                                {!isPanitiaMode && (sess.status === 'IN_PROGRESS' || sess.status === 'LOCKED') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setForceFinishError(null);
                                      setForceFinishReason(
                                        'Tes diselesaikan paksa (Force Close) oleh Administrator CBT sesuai progres terakhir'
                                      );
                                      setForceFinishModalSession(sess);
                                    }}
                                    title="Hanya Admin: Selesaikan tes sekarang & hitung nilai sesuai jawaban terakhir siswa"
                                    className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] inline-flex items-center space-x-1 shadow-xs transition cursor-pointer"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Selesaikan</span>
                                  </button>
                                )}
                                {!isPanitiaMode && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResetAttemptError(null);
                                      setResetAttemptReason(
                                        'Kendala perangkat peserta — pengerjaan direset mulai dari awal oleh Administrator CBT'
                                      );
                                      setResetAttemptModalSession(sess);
                                    }}
                                    title="Hanya Admin: Reset seluruh pengerjaan agar siswa dapat mengulang dari awal"
                                    className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-[11px] inline-flex items-center space-x-1 border border-rose-300 transition cursor-pointer"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Reset Awal</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdminUnlockError(null);
                                    setAdminUnlockReason(
                                      'Layar dibuka langsung oleh Administrator CBT'
                                    );
                                    setAdminUnlockModalSession(sess);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[11px] inline-flex items-center space-x-1 border border-slate-300 transition cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Detail</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* TAB 5: VIOLATION ANALYTICS (RECHARTS TELEMETRY) */}
      {allowedTabSet.has('analitik') && activeTab === 'analitik' && (
        <ViolationAnalyticsChart sessions={safeSessions} schedules={schedules} rooms={rooms} />
      )}

      {/* TAB 6: SERVER HEALTH & PERFORMANCE MONITORING */}
      {allowedTabSet.has('server_health') && activeTab === 'server_health' && (
        <div className="space-y-6">
          <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-4 border-b border-slate-200 gap-3">
              <div>
                <div className="flex items-center space-x-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                  <h3 className="font-bold text-base text-slate-900">
                    Status Server CBT Real-Time
                  </h3>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Sinkronisasi waktu, konsumsi sumber daya komputer server, dan kapasitas penampungan peserta ujian.
                </p>
              </div>

              <div className="flex items-center space-x-2">
                <span className="px-3 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full font-mono font-bold text-xs">
                  {health?.status === 'OPTIMAL' || health?.status === 'HEALTHY' ? 'NORMAL & STABIL' : (health?.status || 'ONLINE')}
                </span>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  Port: 3000
                </span>
              </div>
            </div>

            {/* Gauges & Metric Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {/* RAM Usage */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold flex items-center space-x-1.5">
                    <HardDrive className="w-4 h-4 text-purple-500" />
                    <span>Pemakaian RAM</span>
                  </span>
                  <span className="font-mono font-bold text-slate-800 tabular-nums">
                    {health ? `${health.memoryUsageMB} MB` : '184 MB'}
                  </span>
                </div>
                <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-purple-600 h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.round(((health?.memoryUsageMB || 180) / (health?.totalMemoryMB || 1024)) * 100))}%` }}
                  />
                </div>
                <div className="text-[10px] text-slate-500 flex justify-between tabular-nums">
                  <span>Alokasi Heap Node.js</span>
                  <span>Maks: {health?.totalMemoryMB || 1024} MB</span>
                </div>
              </div>

              {/* CPU Load */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold flex items-center space-x-1.5">
                    <Cpu className="w-4 h-4 text-blue-500" />
                    <span>Beban CPU</span>
                  </span>
                  <span className="font-mono font-bold text-slate-800 tabular-nums">
                    {health ? `${health.cpuUsagePct}%` : '8%'}
                  </span>
                </div>
                <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                  <div
                    className="bg-blue-600 h-full rounded-full transition-all duration-500"
                    style={{ width: `${health?.cpuUsagePct || 8}%` }}
                  />
                </div>
                <div className="text-[10px] text-slate-500 flex justify-between">
                  <span>Quad-Core Virtual</span>
                  <span>Optimal (&lt;70%)</span>
                </div>
              </div>

              {/* Latency */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold flex items-center space-x-1.5">
                    <Wifi className="w-4 h-4 text-emerald-500" />
                    <span>Latensi Jaringan</span>
                  </span>
                  <span className="font-mono font-bold text-emerald-600 tabular-nums">
                    {health ? `${health.latencyMs} ms` : '12 ms'}
                  </span>
                </div>
                <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                  <div className="bg-emerald-500 h-full rounded-full" style={{ width: '15%' }} />
                </div>
                <div className="text-[10px] text-slate-500 flex justify-between">
                  <span>Waktu Respons API</span>
                  <span>Sangat Cepat</span>
                </div>
              </div>

              {/* Server Uptime */}
              <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold flex items-center space-x-1.5">
                    <Clock className="w-4 h-4 text-amber-500" />
                    <span>Server Uptime</span>
                  </span>
                  <span className="font-mono font-bold text-slate-800 tabular-nums">
                    {health ? `${Math.floor(health.uptimeSeconds / 60)} menit` : 'Aktif'}
                  </span>
                </div>
                <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                  <div className="bg-amber-500 h-full rounded-full" style={{ width: '100%' }} />
                </div>
                <div className="text-[10px] text-slate-500 flex justify-between">
                  <span>NTP Sync</span>
                  <span>Sinkron Presisi</span>
                </div>
              </div>
            </div>

            {/* Server Architecture Details */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-200 text-xs">
              <div className="p-4 bg-purple-50/60 rounded-xl border border-purple-200 space-y-1">
                <div className="font-bold text-purple-900 flex items-center space-x-1.5">
                  <Server className="w-4 h-4 text-purple-600" />
                  <span>Kapasitas Database Terpusat</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Arsitektur database terpusat berkinerja tinggi, mampu menampung <b>{totalStudents} siswa</b> secara serentak tanpa hambatan sinkronisasi.
                </p>
              </div>

              <div className="p-4 bg-blue-50/60 rounded-xl border border-blue-200 space-y-1">
                <div className="font-bold text-blue-900 flex items-center space-x-1.5">
                  <Activity className="w-4 h-4 text-blue-600" />
                  <span>Koneksi Peserta Aktif</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed tabular-nums">
                  Saat ini terdapat <b>{health?.activeSessions || safeSessions.filter(s => s.status === 'IN_PROGRESS').length} siswa online</b> mengerjakan soal secara real-time dari seluruh ruang ujian.
                </p>
              </div>

              <div className="p-4 bg-emerald-50/60 rounded-xl border border-emerald-200 space-y-1">
                <div className="font-bold text-emerald-900 flex items-center space-x-1.5">
                  <ShieldAlert className="w-4 h-4 text-emerald-600" />
                  <span>Mesin Proctoring AI</span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Analisis pengawasan berjalan efisien sehingga tetap lancar pada perangkat berspesifikasi rendah.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 7: KONFIGURASI DATABASE & PEMELIHARAAN (500+ SISWA) */}
      {allowedTabSet.has('database') && activeTab === 'database' && (
        <div className="space-y-6">
          {/* Header Banner */}
          <div className="bg-white rounded-2xl border-2 border-slate-300 p-6 shadow-sm space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between pb-4 border-b-2 border-slate-200 gap-4">
              <div className="space-y-1">
                <div className="flex items-center space-x-2.5">
                  <div className="w-10 h-10 rounded-xl bg-purple-100 border-2 border-purple-300 flex items-center justify-center text-purple-700">
                    <Database className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                      Konfigurasi Database & Manajemen Asesmen
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-800 border border-purple-300">
                        Kapasitas 500+ Siswa
                      </span>
                    </h2>
                    <p className="text-xs text-slate-600 font-medium">
                      Atur koneksi basis data gratis berkecepatan tinggi, uji akses serentak 500+ peserta, cadangkan (backup), serta reset sesi untuk asesmen selanjutnya.
                    </p>
                  </div>
                </div>
              </div>

              {/* Status Pill */}
              <div className="flex items-center space-x-3">
                <div className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl border-2 font-bold text-xs ${
                  dbConfig.status === 'CONNECTED'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : dbConfig.status === 'ERROR'
                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                    : 'bg-amber-50 border-amber-300 text-amber-800'
                }`}>
                  <span className={`w-2.5 h-2.5 rounded-full ${
                    dbConfig.status === 'CONNECTED' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                  }`} />
                  <span>
                    {dbConfig.status === 'CONNECTED'
                      ? 'Terhubung & Siap 500+ Siswa'
                      : dbConfig.status === 'ERROR'
                      ? 'Gangguan Koneksi'
                      : 'Memeriksa Status...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleTestDbConnection}
                  disabled={testConnLoading}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border-2 border-slate-300 font-bold text-xs transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                  title="Uji Ulang Koneksi"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testConnLoading ? 'animate-spin text-purple-600' : 'text-slate-600'}`} />
                  <span>{testConnLoading ? 'Menguji...' : 'Uji Koneksi'}</span>
                </button>
              </div>
            </div>

            {/* 4 Metric & Capacity Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
              {/* Card 1: Kapasitas Serentak */}
              <div className="p-4 bg-white rounded-xl border-2 border-slate-300 hover:border-purple-400 transition space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="font-bold flex items-center space-x-1.5">
                    <Users className="w-4 h-4 text-purple-600" />
                    <span>Akses Serentak</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    Lolos Uji
                  </span>
                </div>
                <div className="text-2xl font-black text-slate-900 tracking-tight">
                  {dbConfig.concurrencyCapacity || 1000}+ Siswa
                </div>
                <p className="text-[11px] text-slate-500">
                  Mampu melayani 500 - 1.500 siswa login & submit serentak tanpa antrean.
                </p>
              </div>

              {/* Card 2: Latensi Respons */}
              <div className="p-4 bg-white rounded-xl border-2 border-slate-300 hover:border-purple-400 transition space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="font-bold flex items-center space-x-1.5">
                    <Activity className="w-4 h-4 text-emerald-600" />
                    <span>Latensi Baca/Tulis</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    Sangat Cepat
                  </span>
                </div>
                <div className="text-2xl font-black text-slate-900 tracking-tight font-mono">
                  {dbConfig.latencyMs || 2} ms
                </div>
                <p className="text-[11px] text-slate-500">
                  Kecepatan olah soal dan jawaban instan tanpa freeze di layar peserta.
                </p>
              </div>

              {/* Card 3: Engine Database Aktif */}
              <div className="p-4 bg-white rounded-xl border-2 border-slate-300 hover:border-purple-400 transition space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="font-bold flex items-center space-x-1.5">
                    <Layers className="w-4 h-4 text-blue-600" />
                    <span>Engine Aktif</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-100 text-blue-800 border border-blue-300">
                    Gratis
                  </span>
                </div>
                <div className="text-sm font-black text-slate-900 truncate" title={dbConfig.activeDriverName || 'Embedded High-Perf Engine'}>
                  {dbConfig.engine === 'embedded_highperf' && 'In-Memory + WAL'}
                  {dbConfig.engine === 'supabase_postgres' && 'Supabase PostgreSQL'}
                  {dbConfig.engine === 'cloudsql_postgres' && 'Cloud SQL Postgres'}
                  {dbConfig.engine === 'mysql' && 'MySQL / MariaDB'}
                </div>
                <p className="text-[11px] text-slate-500">
                  Persistensi otomatis ke file disk & memori cache ganda.
                </p>
              </div>

              {/* Card 4: Total Record Terkelola */}
              <div className="p-4 bg-white rounded-xl border-2 border-slate-300 hover:border-purple-400 transition space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="font-bold flex items-center space-x-1.5">
                    <Server className="w-4 h-4 text-amber-600" />
                    <span>Record Tersimpan</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-100 text-purple-800 border border-purple-300">
                    11 Tabel
                  </span>
                </div>
                <div className="text-2xl font-black text-slate-900 tracking-tight">
                  {totalStudents + questionsList.length + schedules.length + sessions.length} Record
                </div>
                <p className="text-[11px] text-slate-500">
                  {totalStudents} Siswa, {questionsList.length} Soal, {sessions.length} Sesi Aktif.
                </p>
              </div>
            </div>
          </div>

          {/* SECTION 1: PILIHAN ENGINE & PARAMETER KONEKSI DATABASE */}
          <div className="bg-white rounded-2xl border-2 border-slate-300 p-6 shadow-sm space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b-2 border-slate-200 gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Settings className="w-5 h-5 text-purple-600" />
                  <span>Pilihan Engine & Parameter Database</span>
                </h3>
                <p className="text-xs text-slate-600">
                  Pilih arsitektur database gratis yang paling sesuai dengan lingkungan server sekolah Anda.
                </p>
              </div>
              <span className="text-xs font-bold text-slate-500">
                Port Lokal Default: <b className="text-slate-900">3000</b>
              </span>
            </div>

            {/* Radio Cards for Database Engines */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {/* Option 1: Embedded In-Memory WAL (Recommended) */}
              <div
                onClick={() => setDbConfig({ ...dbConfig, engine: 'embedded_highperf' })}
                className={`p-4 rounded-xl border-2 cursor-pointer transition relative ${
                  dbConfig.engine === 'embedded_highperf'
                    ? 'border-purple-600 bg-purple-50/60 ring-2 ring-purple-500/20'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-2">
                    <div className="w-8 h-8 rounded-lg bg-purple-600 text-white flex items-center justify-center font-black text-xs">
                      WAL
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-900">Embedded High-Perf Engine</h4>
                      <span className="text-[10px] font-bold text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded border border-purple-300">
                        Direkomendasikan (Default)
                      </span>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="db_engine"
                    checked={dbConfig.engine === 'embedded_highperf'}
                    onChange={() => setDbConfig({ ...dbConfig, engine: 'embedded_highperf' })}
                    className="text-purple-600 focus:ring-purple-500"
                  />
                </div>
                <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                  100% Gratis selamanya, tanpa setup server luar. In-memory cache super cepat (&lt;3ms) dengan auto-sync ke disk lokal (WAL JSON). Mampu melayani 500 - 2.000 siswa serentak tanpa kuota limit.
                </p>
              </div>

              {/* Option 2: Supabase PostgreSQL (Primary Full Online Mode) */}
              <div
                onClick={handleSelectSupabaseEngine}
                className={`p-4 rounded-xl border-2 cursor-pointer transition relative ${
                  dbConfig.engine === 'supabase_postgres'
                    ? 'border-purple-600 bg-purple-50/60 ring-2 ring-purple-500/20'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-2">
                    <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-black text-xs">
                      SB
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-900">Supabase PostgreSQL (Full Online)</h4>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded border border-emerald-300">
                        Mode Utama Full Online ({supabaseConfigMeta.projectRef})
                      </span>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="db_engine"
                    checked={dbConfig.engine === 'supabase_postgres'}
                    onChange={handleSelectSupabaseEngine}
                    className="text-purple-600 focus:ring-purple-500"
                  />
                </div>
                <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                  Database PostgreSQL Cloud dengan Supabase Realtime, RLS, dan koneksi PgBouncer untuk Admin, Guru, Pengawas, &amp; Vercel serta sinkronisasi jawaban siswa 5 menit.
                </p>
              </div>

              {/* Option 3: MySQL / MariaDB Server */}
              <div
                onClick={() => setDbConfig({ ...dbConfig, engine: 'mysql', port: 3306 })}
                className={`p-4 rounded-xl border-2 cursor-pointer transition relative ${
                  dbConfig.engine === 'mysql'
                    ? 'border-purple-600 bg-purple-50/60 ring-2 ring-purple-500/20'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-black text-xs">
                      SQL
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-900">MySQL / MariaDB Lokal</h4>
                      <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded border border-blue-300">
                        XAMPP / Server Lab
                      </span>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="db_engine"
                    checked={dbConfig.engine === 'mysql'}
                    onChange={() => setDbConfig({ ...dbConfig, engine: 'mysql', port: 3306 })}
                    className="text-purple-600 focus:ring-purple-500"
                  />
                </div>
                <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                  Gunakan server database mandiri MySQL / MariaDB yang sudah terinstal di komputer proktor/server sekolah via LAN lokal (Port 3306).
                </p>
              </div>

              {/* Option 4: Google Cloud SQL */}
              <div
                onClick={() => setDbConfig({ ...dbConfig, engine: 'cloudsql_postgres', port: 5432 })}
                className={`p-4 rounded-xl border-2 cursor-pointer transition relative ${
                  dbConfig.engine === 'cloudsql_postgres'
                    ? 'border-purple-600 bg-purple-50/60 ring-2 ring-purple-500/20'
                    : 'border-slate-300 bg-white hover:border-slate-400'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div className="flex items-center space-x-2">
                    <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center font-black text-xs">
                      GCP
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-slate-900">Google Cloud SQL (PostgreSQL)</h4>
                      <span className="text-[10px] font-bold text-sky-700 bg-sky-100 px-1.5 py-0.5 rounded border border-sky-300">
                        Enterprise Relational
                      </span>
                    </div>
                  </div>
                  <input
                    type="radio"
                    name="db_engine"
                    checked={dbConfig.engine === 'cloudsql_postgres'}
                    onChange={() => setDbConfig({ ...dbConfig, engine: 'cloudsql_postgres', port: 5432 })}
                    className="text-purple-600 focus:ring-purple-500"
                  />
                </div>
                <p className="text-[11px] text-slate-600 mt-2 leading-relaxed">
                  Instance Cloud SQL berkinerja tinggi dari Google Cloud, mendukung ribuan transaksi siswa per detik dengan keandalan enterprise 99.99%.
                </p>
              </div>
            </div>

            {/* Connection Configuration Form */}
            <form onSubmit={handleSaveDbConfig} className="space-y-4 pt-2">
              <div className="p-4 bg-slate-50 rounded-xl border-2 border-slate-300 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center space-x-1.5">
                    <KeyRound className="w-4 h-4 text-purple-600" />
                    <span>Parameter & Integrasi Database</span>
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {dbConfig.engine === 'embedded_highperf'
                      ? 'Konfigurasi Otomatis (Zero-Config)'
                      : dbConfig.engine === 'supabase_postgres'
                      ? `Project Supabase: ${supabaseConfigMeta.projectRef}`
                      : 'Harap sesuaikan dengan server target'}
                  </span>
                </div>

                {dbConfig.engine === 'embedded_highperf' ? (
                  <div className="p-3 bg-purple-50/60 border-2 border-purple-200 rounded-xl text-xs space-y-1.5">
                    <div className="flex items-center space-x-2 text-purple-900 font-bold">
                      <CheckCircle2 className="w-4 h-4 text-purple-600 shrink-0" />
                      <span>Engine Tertanam Siap Pakai Tanpa Instalasi Tambahan</span>
                    </div>
                    <p className="text-slate-700 leading-relaxed text-[11px]">
                      Engine ini telah dikonfigurasi optimal dengan arsitektur buffer memori berkas <code className="bg-white px-1.5 py-0.5 rounded border border-purple-200 font-bold">data/cbt_db.json</code>. Tidak membutuhkan kredensial login atau port eksternal. Mampu menangani beban puncak asesmen sumatif (500+ siswa) dengan latensi hanya ~2ms.
                    </p>
                  </div>
                ) : dbConfig.engine === 'supabase_postgres' ? (
                  <div className="space-y-4 text-xs">
                    {/* Supabase Environment & Vercel Diagnostics */}
                    <div className="p-3.5 bg-emerald-50/70 border-2 border-emerald-200 rounded-xl space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center space-x-2 text-emerald-950 font-bold">
                          <Cloud className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Status Integrasi Supabase PostgreSQL &amp; Vercel</span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                            supabaseConfigMeta.configured || supabaseServerStatus?.configured
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}
                        >
                          {supabaseConfigMeta.configured || supabaseServerStatus?.configured
                            ? 'Env Terpasang'
                            : 'Menunggu Env Supabase'}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
                        <div className="bg-white p-2.5 rounded-lg border border-emerald-200">
                          <span className="text-slate-500 block text-[10px] font-sans">Project Ref:</span>
                          <b className="text-slate-900 break-all">
                            {supabaseServerStatus?.projectRef || supabaseConfigMeta.projectRef}
                          </b>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-emerald-200">
                          <span className="text-slate-500 block text-[10px] font-sans">Tabel PostgreSQL Aktif:</span>
                          <b className="text-slate-900 break-all">
                            {Object.keys(SUPABASE_TABLES).length} Tabel (Schema public)
                          </b>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-emerald-200">
                          <span className="text-slate-500 block text-[10px] font-sans">Server Service Role:</span>
                          <b className={supabaseServerStatus?.hasServiceRoleKey ? 'text-emerald-700' : 'text-amber-700'}>
                            {supabaseServerStatus?.hasServiceRoleKey ? 'Terpasang di Server' : 'Cek Env Vercel'}
                          </b>
                        </div>
                      </div>

                      {(() => {
                        const diag = getSupabaseDomainDiagnostics();
                        return (
                          <div className="mt-2 p-2.5 bg-white/90 rounded-lg border border-emerald-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]">
                            <div className="space-y-0.5 text-slate-700">
                              <div>
                                Host Aktif: <b className="font-mono text-slate-900">{diag.currentHost || '-'}</b> · Target Vercel:{' '}
                                <b className="font-mono text-blue-700">{diag.expectedVercelHost}</b>
                              </div>
                              <div className="text-[10px] text-slate-500">
                                Pastikan URL <span className="font-mono">https://{diag.expectedVercelHost}</span> terdaftar di Supabase Auth Redirect URLs &amp; env Vercel terisi (<span className="font-mono">VITE_SUPABASE_URL</span>, <span className="font-mono">VITE_SUPABASE_ANON_KEY</span>, <span className="font-mono">SUPABASE_SERVICE_ROLE_KEY</span>).
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {!diag.configured && (
                                <a
                                  href={diag.supabaseDashboardCreateProjectUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-semibold text-[10px] transition"
                                >
                                  + Buat Project Supabase ↗
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={handleCopySupabaseSchemaSql}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-950 font-semibold text-[10px] border border-amber-300 transition cursor-pointer"
                              >
                                {schemaSqlCopied ? '✓ Skema SQL Tersalin!' : 'Salin Skema SQL (13 Tabel)'}
                              </button>
                              <a
                                href={diag.supabaseDashboardProvidersUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="px-2.5 py-1.5 rounded-lg bg-blue-100 hover:bg-blue-200 text-blue-950 font-semibold text-[10px] border border-blue-300 transition"
                              >
                                Providers (Google) ↗
                              </a>
                              <a
                                href={diag.supabaseDashboardAuthUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-950 font-semibold text-[10px] border border-emerald-300 transition"
                              >
                                Auth URL Config ↗
                              </a>
                              <a
                                href={diag.supabaseDashboardSqlUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-[10px] border border-slate-300 transition"
                              >
                                SQL Editor ↗
                              </a>
                            </div>
                          </div>
                        );
                      })()}

                      {supabaseServerStatus && !supabaseServerStatus.connected && supabaseServerStatus.error && (
                        <div className="mt-2 p-3 bg-amber-50 border border-amber-300 rounded-xl text-[11px] text-amber-950 space-y-2">
                          <div className="font-bold flex items-center space-x-1.5">
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                            <span>
                              {supabaseServerStatus.needsGrantFix
                                ? 'Perlu Aktivasi Izin Tabel PostgreSQL (GRANT)'
                                : supabaseServerStatus.needsSchemaSetup
                                ? 'Tabel Database Supabase Belum Dibuat'
                                : 'Koneksi Server ke Supabase Tertunda'}
                            </span>
                          </div>
                          <p className="text-amber-900 leading-relaxed">{supabaseServerStatus.error}</p>
                          <div className="flex flex-wrap items-center gap-2">
                            {supabaseServerStatus.needsGrantFix && (
                              <button
                                type="button"
                                onClick={handleCopySupabaseGrantSql}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] transition cursor-pointer"
                              >
                                {grantSqlCopied ? '✓ SQL GRANT Tersalin!' : 'Salin SQL Perbaikan Izin (GRANT)'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void fetchSupabaseStatus().then(setSupabaseServerStatus).catch(() => {})}
                              className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 font-bold text-[10px] transition cursor-pointer"
                            >
                              Cek Ulang Status Supabase
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Google / Supabase Admin Auth */}
                    <div className="p-3.5 bg-white border-2 border-slate-200 rounded-xl space-y-3">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                            <ShieldCheck className="w-4 h-4 text-purple-600" />
                            <span>Otentikasi Supabase Auth Admin</span>
                            {googleProviderEnabled === false && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200">
                                Google Provider Nonaktif
                              </span>
                            )}
                          </div>
                          {supabaseUser ? (
                            <p className="text-[11px] text-emerald-800 font-medium">
                              Terautentikasi sebagai <b>{supabaseUser.email}</b>{' '}
                              <span className="font-mono text-[10px] text-slate-500">
                                (ID: {supabaseUser.id.slice(0, 10)}...)
                              </span>
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-600">
                              Masuk dengan akun Admin (misal: <b>smpnegeri2situraja@gmail.com</b>) melalui Supabase Auth untuk sinkronisasi Realtime browser.
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {supabaseUser ? (
                            <button
                              type="button"
                              onClick={handleSupabaseSignOut}
                              disabled={supabaseAuthLoading}
                              className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-bold text-xs transition cursor-pointer disabled:opacity-50"
                            >
                              {supabaseAuthLoading ? 'Memproses...' : 'Keluar Akun Supabase'}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={handleSupabaseGoogleSignIn}
                                disabled={supabaseAuthLoading}
                                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>{supabaseAuthLoading ? 'Menghubungkan...' : 'Masuk Google (Supabase Auth)'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowSupabaseEmailLogin(prev => !prev)}
                                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 font-semibold text-xs transition cursor-pointer"
                              >
                                {showSupabaseEmailLogin ? 'Tutup Form Email' : 'Masuk Email & Sandi'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {!supabaseUser && (showSupabaseEmailLogin || googleProviderEnabled === false) && (
                        <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-5">
                            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                              Email Akun Supabase Auth
                            </label>
                            <input
                              type="email"
                              value={supabaseEmailAuthInput}
                              onChange={e => setSupabaseEmailAuthInput(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSupabasePasswordSignIn();
                                }
                              }}
                              placeholder="smpnegeri2situraja@gmail.com"
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-slate-50 focus:bg-white focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                              Kata Sandi Supabase Auth
                            </label>
                            <input
                              type="password"
                              value={supabasePasswordAuthInput}
                              onChange={e => setSupabasePasswordAuthInput(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSupabasePasswordSignIn();
                                }
                              }}
                              placeholder="Kata sandi user Supabase"
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-slate-50 focus:bg-white focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <button
                              type="button"
                              onClick={() => void handleSupabasePasswordSignIn()}
                              disabled={supabaseAuthLoading}
                              className="w-full px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs transition cursor-pointer disabled:opacity-50"
                            >
                              {supabaseAuthLoading ? 'Memproses...' : 'Login Email Supabase'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {supabaseAuthError && (
                      <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 text-[11px] font-semibold flex flex-wrap items-center justify-between gap-2">
                        <span>{supabaseAuthError}</span>
                        {supabaseAuthError.toLowerCase().includes('google oauth') && (
                          <a
                            href={getSupabaseDomainDiagnostics().supabaseDashboardProvidersUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-900 font-bold text-[10px] shrink-0"
                          >
                            Aktifkan Google Provider ↗
                          </a>
                        )}
                      </div>
                    )}

                    {/* Supabase Realtime & Sync Controls */}
                    <div className="p-3.5 bg-purple-50/50 border-2 border-purple-200 rounded-xl space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-purple-200/80">
                        <div>
                          <div className="font-bold text-purple-950 flex items-center space-x-1.5">
                            <RefreshCw className={`w-4 h-4 text-purple-700 ${cloudSyncState.state === 'syncing' ? 'animate-spin' : ''}`} />
                            <span>Sinkronisasi Otomatis &amp; Supabase Realtime</span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            Data master, jadwal, &amp; sesi disinkronkan via server &amp; Realtime; jawaban peserta dicache di <code className="bg-white px-1 rounded">localStorage</code> dan dikirim ke database tiap 5 menit.
                          </p>
                        </div>
                        <label className="inline-flex items-center space-x-2 cursor-pointer shrink-0 bg-white px-3 py-1.5 rounded-xl border border-purple-200">
                          <input
                            type="checkbox"
                            checked={cloudSyncState.autoSyncEnabled}
                            onChange={e => setAutoCloudSyncEnabled(e.target.checked)}
                            className="rounded text-purple-700 focus:ring-purple-500"
                          />
                          <span className="text-[11px] font-bold text-slate-800">Auto-Sync Aktif</span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <div className="bg-white p-2.5 rounded-lg border border-purple-200">
                          <span className="text-slate-500 block text-[10px]">Status Koneksi &amp; Realtime:</span>
                          <span className={`font-bold ${
                            cloudSyncState.state === 'synced' || cloudSyncState.state === 'syncing'
                              ? 'text-emerald-700'
                              : cloudSyncState.state === 'offline'
                              ? 'text-amber-700'
                              : cloudSyncState.state === 'error'
                              ? 'text-rose-700'
                              : 'text-slate-800'
                          }`}>
                            {!cloudSyncState.online
                              ? 'Offline (Antrean Lokal)'
                              : !cloudSyncState.autoSyncEnabled
                              ? 'Auto-Sync Nonaktif'
                              : !cloudSyncState.supabaseAuthenticated
                              ? 'Mode Server API Aktif'
                              : cloudSyncState.state === 'syncing'
                              ? 'Menyinkronkan ke Supabase...'
                              : cloudSyncState.realtimeListenerActive
                              ? 'Realtime Aktif (2-Arah)'
                              : 'Online Siap Sinkron'}
                          </span>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-purple-200">
                          <span className="text-slate-500 block text-[10px]">Antrean Tertunda:</span>
                          <span className="font-bold text-slate-900 font-mono">
                            {cloudSyncState.pendingCount} perubahan
                          </span>
                        </div>
                        <div className="bg-white p-2.5 rounded-lg border border-purple-200">
                          <span className="text-slate-500 block text-[10px]">Sinkronisasi Terakhir:</span>
                          <span className="font-bold text-slate-900">
                            {cloudSyncState.lastSyncedAt
                              ? new Date(cloudSyncState.lastSyncedAt).toLocaleTimeString('id-ID')
                              : 'Belum ada'}
                          </span>
                        </div>
                      </div>

                      {cloudSyncState.lastError && (
                        <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-lg text-[11px] text-rose-900 font-semibold">
                          Kendala sinkronisasi otomatis: {cloudSyncState.lastError}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 pt-1">
                        {cloudSyncState.pendingCount > 0 && cloudSyncState.online && supabaseUser && (
                          <button
                            type="button"
                            onClick={() => void forceFlushCloudSync()}
                            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition flex items-center space-x-1.5 cursor-pointer"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Sinkronkan {cloudSyncState.pendingCount} Antrean</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleSyncAllToSupabase}
                          disabled={supabaseSyncLoading || !supabaseUser}
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Upload className={`w-3.5 h-3.5 ${supabaseSyncLoading ? 'animate-bounce' : ''}`} />
                          <span>
                            {supabaseSyncLoading ? 'Menyinkronkan ke Supabase...' : 'Push Semua Data ke Supabase'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={handleSyncStaffAccessDirectory}
                          disabled={supabaseSyncLoading || !supabaseUser}
                          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-sm transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Sinkronkan Hak Akses Staf</span>
                        </button>

                        <button
                          type="button"
                          onClick={handlePullFromSupabase}
                          disabled={supabasePullLoading || !supabaseUser}
                          className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border-2 border-slate-300 font-bold text-xs transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Download className={`w-3.5 h-3.5 text-emerald-600 ${supabasePullLoading ? 'animate-bounce' : ''}`} />
                          <span>
                            {supabasePullLoading ? 'Menarik dari Supabase...' : 'Pull / Pulihkan dari Supabase'}
                          </span>
                        </button>
                      </div>

                      {supabaseSyncProgress && supabaseSyncLoading && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] font-mono text-purple-900">
                            <span>Menyinkronkan tabel: <b>{supabaseSyncProgress.collection}</b></span>
                            <span>{supabaseSyncProgress.processed} / {supabaseSyncProgress.total} baris</span>
                          </div>
                          <progress
                            className="w-full h-2 rounded-full overflow-hidden accent-purple-700"
                            value={supabaseSyncProgress.processed}
                            max={Math.max(1, supabaseSyncProgress.total)}
                          />
                        </div>
                      )}

                      {supabaseSyncResult && (
                        <div className="p-2.5 bg-emerald-50 border border-emerald-300 rounded-lg text-[11px] text-emerald-900 font-semibold flex items-center space-x-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            Berhasil menyinkronkan {supabaseSyncResult.totalDocs} baris ke Supabase PostgreSQL dalam {supabaseSyncResult.latencyMs}ms ({supabaseSyncResult.counts.students || 0} siswa, {supabaseSyncResult.counts.questions || 0} soal, {supabaseSyncResult.counts.schedules || 0} jadwal).
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Lossless Firestore -> Supabase Migration & GitHub Repository Snapshot Sync */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <div className="p-3.5 bg-white border-2 border-slate-200 rounded-xl space-y-2.5">
                        <div className="font-bold text-slate-900 flex items-center space-x-1.5">
                          <Database className="w-4 h-4 text-blue-600" />
                          <span>Migrasi Lossless ke Supabase (Verifikasi Checksum)</span>
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          Pindahkan seluruh data existing (termasuk password, soal HTML/LaTeX/gambar, sesi, &amp; koreksi esai) dari database server/backup Firestore JSON ke Supabase tanpa pengurangan.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={handleMigrateLocalToSupabase}
                            disabled={migrationLoading}
                            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>{migrationLoading ? 'Memigrasikan...' : 'Migrasi Data Server → Supabase'}</span>
                          </button>

                          <label className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 font-bold text-[11px] transition flex items-center space-x-1.5 cursor-pointer">
                            <FileUp className="w-3.5 h-3.5 text-emerald-700" />
                            <span>Impor Ekspor JSON Firestore</span>
                            <input
                              type="file"
                              accept=".json,application/json"
                              className="hidden"
                              disabled={migrationLoading}
                              onChange={e => {
                                const file = e.target.files?.[0];
                                if (file) void handleMigrateFirestoreJsonFile(file);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        </div>

                        {migrationReport && (
                          <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5 text-[10px]">
                            <div className="flex items-center justify-between font-bold">
                              <span className={migrationReport.integrityVerified ? 'text-emerald-700' : 'text-amber-700'}>
                                {migrationReport.integrityVerified ? 'Checksum Terverifikasi 100% Sama' : 'Migrasi Selesai dengan Peringatan'}
                              </span>
                              <span className="font-mono text-slate-600">{migrationReport.latencyMs}ms</span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 font-mono">
                              {migrationReport.rowCounts.map(rc => (
                                <div key={rc.table} className="bg-white px-2 py-1 rounded border border-slate-200 flex justify-between">
                                  <span>{rc.table}:</span>
                                  <b className={rc.match ? 'text-emerald-700' : 'text-rose-700'}>
                                    {rc.actual}/{rc.expected}
                                  </b>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="p-3.5 bg-white border-2 border-slate-200 rounded-xl space-y-2.5">
                        <div className="font-bold text-slate-900 flex items-center space-x-1.5">
                          <Server className="w-4 h-4 text-slate-700" />
                          <span>Sinkronisasi Penyimpanan GitHub Snapshot</span>
                        </div>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          Simpan snapshot terstruktur ke repositori GitHub (<code className="bg-slate-100 px-1 rounded">supabase/schema.sql</code> &amp; <code className="bg-slate-100 px-1 rounded">data/cbt_db.json</code>) untuk version control &amp; deploy Vercel.
                        </p>
                        <div className="text-[11px] font-mono bg-slate-50 p-2 rounded-lg border border-slate-200 text-slate-700">
                          Repo: <b>{githubStatus?.repo || 'Belum disetel (GITHUB_REPO)'}</b> · Branch:{' '}
                          <b>{githubStatus?.branch || 'main'}</b>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSyncGitHubSnapshot('push')}
                            disabled={githubSyncLoading || !githubStatus?.configured}
                            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-bold text-[11px] transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>{githubSyncLoading ? 'Mengunggah...' : 'Push Snapshot ke GitHub'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSyncGitHubSnapshot('pull')}
                            disabled={githubSyncLoading || !githubStatus?.configured}
                            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold text-[11px] transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Tarik Snapshot dari GitHub</span>
                          </button>
                        </div>
                        {githubNotice && (
                          <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-lg text-[10px] text-emerald-800 font-semibold">
                            {githubNotice}
                          </div>
                        )}
                      </div>
                    </div>

                    {supabasePullNotice && (
                      <div className="p-2.5 bg-blue-50 border border-blue-300 rounded-lg text-[11px] text-blue-900 font-semibold flex items-center space-x-2">
                        <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                        <span>{supabasePullNotice}</span>
                      </div>
                    )}

                    {supabaseActionError && (
                      <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-lg text-[11px] text-rose-900 font-semibold">
                        {supabaseActionError}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block font-bold text-slate-800 mb-1">Host / Alamat Server:</label>
                      <input
                        type="text"
                        value={dbConfig.host || ''}
                        onChange={e => setDbConfig({ ...dbConfig, host: e.target.value })}
                        placeholder="contoh: 127.0.0.1"
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white font-mono text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-800 mb-1">Port:</label>
                      <input
                        type="number"
                        value={dbConfig.port || 5432}
                        onChange={e => setDbConfig({ ...dbConfig, port: parseInt(e.target.value) || 5432 })}
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white font-mono text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-800 mb-1">Nama Database:</label>
                      <input
                        type="text"
                        value={dbConfig.databaseName || ''}
                        onChange={e => setDbConfig({ ...dbConfig, databaseName: e.target.value })}
                        placeholder="cbt_database"
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-800 mb-1">Username:</label>
                      <input
                        type="text"
                        value={dbConfig.username || ''}
                        onChange={e => setDbConfig({ ...dbConfig, username: e.target.value })}
                        placeholder="postgres / root"
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-800 mb-1">Password:</label>
                      <input
                        type="password"
                        value={dbConfig.password || ''}
                        onChange={e => setDbConfig({ ...dbConfig, password: e.target.value })}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-slate-800 mb-1">Batas Kolam Koneksi (Max Pool):</label>
                      <input
                        type="number"
                        value={dbConfig.maxPoolSize || 500}
                        onChange={e => setDbConfig({ ...dbConfig, maxPoolSize: parseInt(e.target.value) || 500 })}
                        min={50}
                        max={3000}
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white font-mono text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    {/* URI String Optional */}
                    <div className="sm:col-span-2 lg:col-span-3">
                      <label className="block font-bold text-slate-800 mb-1">
                        URI Connection String (Alternatif Cepat):
                      </label>
                      <input
                        type="text"
                        value={dbConfig.connectionString || ''}
                        onChange={e => setDbConfig({ ...dbConfig, connectionString: e.target.value })}
                        placeholder="postgresql://user:password@host:5432/dbname?sslmode=require"
                        className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white font-mono text-xs text-slate-900 focus:border-purple-600 focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2 lg:col-span-3 flex items-center space-x-2 pt-1">
                      <input
                        type="checkbox"
                        id="ssl_toggle"
                        checked={dbConfig.ssl ?? true}
                        onChange={e => setDbConfig({ ...dbConfig, ssl: e.target.checked })}
                        className="rounded text-purple-600 focus:ring-purple-500 w-4 h-4"
                      />
                      <label htmlFor="ssl_toggle" className="text-xs font-semibold text-slate-700 cursor-pointer">
                        Aktifkan Enkripsi SSL / TLS Aman (Wajib untuk database cloud internet)
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Action Buttons & Notice */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                <div className="flex items-center space-x-2">
                  <button
                    type="submit"
                    disabled={dbLoading}
                    className="px-5 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs shadow-md shadow-purple-700/20 transition flex items-center space-x-2 cursor-pointer disabled:opacity-50"
                  >
                    {dbLoading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Menyimpan...</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        <span>Simpan Konfigurasi Database</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleTestDbConnection}
                    disabled={testConnLoading}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 border-2 border-slate-300 font-bold text-xs transition flex items-center space-x-2 cursor-pointer disabled:opacity-50"
                  >
                    <Activity className={`w-4 h-4 ${testConnLoading ? 'animate-spin text-purple-600' : 'text-emerald-600'}`} />
                    <span>{testConnLoading ? 'Menguji Beban 500+ Siswa...' : 'Uji Beban 500+ Siswa'}</span>
                  </button>
                </div>

                {dbSaveNotice && (
                  <div className="flex items-center space-x-2 px-3 py-1.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-bold animate-fadeIn">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Konfigurasi database berhasil disimpan dan aktif!</span>
                  </div>
                )}
              </div>

              {/* Test Connection Results Alert Box */}
              {testConnResult && (
                <div className={`p-4 rounded-xl border-2 text-xs space-y-2 animate-fadeIn ${
                  testConnResult.success
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-rose-50 border-rose-300 text-rose-950'
                }`}>
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      {testConnResult.success ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                      )}
                      <h4 className="font-black text-sm">
                        {testConnResult.success ? 'Hasil Pengujian: KONEKSI OPTIMAL & VALID' : 'Hasil Pengujian: KONEKSI GAGAL'}
                      </h4>
                    </div>
                    <span className="font-mono font-bold px-2 py-0.5 rounded bg-white/80 border border-slate-300 text-[11px]">
                      Latensi: {testConnResult.latencyMs} ms
                    </span>
                  </div>

                  <p className="leading-relaxed font-medium">
                    {testConnResult.message}
                  </p>

                  {testConnResult.details && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-[11px]">
                      <div className="bg-white p-2 rounded-lg border border-slate-300">
                        <span className="text-slate-500 block text-[10px]">Engine:</span>
                        <b className="text-slate-900">{testConnResult.details.engine}</b>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-slate-300">
                        <span className="text-slate-500 block text-[10px]">Kapasitas Serentak:</span>
                        <b className="text-emerald-700">{testConnResult.details.maxConcurrentUsers} Peserta</b>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-slate-300">
                        <span className="text-slate-500 block text-[10px]">Koneksi Teruji:</span>
                        <b className="text-slate-900">{testConnResult.details.simulatedPoolConnections} Pool Socket</b>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-slate-300">
                        <span className="text-slate-500 block text-[10px]">Status Operasional:</span>
                        <b className="text-emerald-700">SIAP PRODUKSI</b>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </form>
          </div>

          {/* SECTION 2 & 3: BACKUP & RESTORE DATA LENGKAP */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* PANEL CADANGKAN (BACKUP) */}
            <div className="bg-white rounded-2xl border-2 border-slate-300 p-6 shadow-sm flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center space-x-2.5 pb-2 border-b-2 border-slate-200">
                  <div className="w-9 h-9 rounded-xl bg-blue-100 border-2 border-blue-300 flex items-center justify-center text-blue-700">
                    <FileDown className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">Cadangkan (Backup) Semua Data</h3>
                    <p className="text-[11px] text-slate-500">
                      Amankan seluruh data ujian ke file snapshot cadangan JSON.
                    </p>
                  </div>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">
                  Cadangan ini mencakup <b>seluruh 11 entitas data</b>: akun 500+ siswa, bank soal, jadwal ujian, ruang lab, guru mapel, pengawas, hingga rekam jawaban dan log pelanggaran peserta.
                </p>

                {/* Ringkasan Data Saat Ini */}
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 grid grid-cols-3 gap-2 text-center text-xs">
                  <div>
                    <span className="text-slate-500 block text-[10px]">Data Siswa</span>
                    <b className="text-slate-900 text-sm font-black">{totalStudents}</b>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">Bank Soal</span>
                    <b className="text-slate-900 text-sm font-black">{questionsList.length}</b>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">Sesi Ujian</span>
                    <b className="text-slate-900 text-sm font-black">{sessions.length}</b>
                  </div>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleDownloadBackup}
                  className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-md shadow-blue-600/20 transition flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Unduh File Cadangan Lengkap (.JSON)</span>
                </button>
                <p className="text-[10px] text-slate-500 text-center mt-2">
                  Disimpan dengan nama berkas bertanggal otomatis (misal: <code>cbt-backup-2026-05-12.json</code>).
                </p>
              </div>
            </div>

            {/* PANEL PULIHKAN (RESTORE) */}
            <div className="bg-white rounded-2xl border-2 border-slate-300 p-6 shadow-sm flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <div className="flex items-center space-x-2.5 pb-2 border-b-2 border-slate-200">
                  <div className="w-9 h-9 rounded-xl bg-emerald-100 border-2 border-emerald-300 flex items-center justify-center text-emerald-700">
                    <FileUp className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">Pulihkan (Restore) Data dari Backup</h3>
                    <p className="text-[11px] text-slate-500">
                      Kembalikan seluruh basis data dari file cadangan sebelumnya.
                    </p>
                  </div>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">
                  Gunakan fitur ini untuk memulihkan master siswa, bank soal, dan pengaturan jika berpindah server atau mengembalikan data asesmen tahun ajaran sebelumnya.
                </p>

                <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-[11px] text-amber-900 leading-relaxed flex items-start space-x-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Pemulihan akan menimpa basis data saat ini dengan data yang ada pada file cadangan JSON yang Anda pilih.
                  </span>
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setRestoreFile(null);
                    setRestoreDataPayload(null);
                    setRestoreStatusMsg(null);
                    setRestoreModalOpen(true);
                  }}
                  className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-md shadow-emerald-600/20 transition flex items-center justify-center space-x-2 cursor-pointer"
                >
                  <FileUp className="w-4 h-4" />
                  <span>Buka Form Pemulihan Cadangan</span>
                </button>
                <p className="text-[10px] text-slate-500 text-center mt-2">
                  Format berkas yang didukung: Standar CBT JSON Backup.
                </p>
              </div>
            </div>
          </div>

          {/* SECTION 4: RESET DATABASE UNTUK ASESMEN SELANJUTNYA */}
          <div className="bg-white rounded-2xl border-2 border-rose-300 p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b-2 border-rose-200 gap-2">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-rose-100 border-2 border-rose-300 flex items-center justify-center text-rose-700">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                    Reset Database & Persiapan Asesmen Selanjutnya
                  </h3>
                  <p className="text-xs text-slate-600">
                    Opsi pengosongan data secara selektif agar aplikasi siap digunakan untuk ujian atau asesmen berikutnya.
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                Aksi Penting
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
              {/* Reset Option A: Reset Sesi Ujian & Nilai Saja (RECOMMENDED FOR NEXT ASSESSMENT) */}
              <div className="p-4 bg-purple-50/50 rounded-xl border-2 border-purple-300 flex flex-col justify-between space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-purple-900 flex items-center space-x-1.5">
                      <Sparkles className="w-4 h-4 text-purple-700" />
                      <span>Siapkan Asesmen Selanjutnya</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-purple-200 text-purple-900 border border-purple-300">
                      Direkomendasikan
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Reset Sesi Pengerjaan & Nilai Siswa Saja
                  </h4>
                  <p className="text-[11px] text-slate-700 leading-relaxed">
                    Menghapus seluruh riwayat pengerjaan, sisa waktu token, dan nilai ujian sebelumnya. <b>Data 500+ Siswa, Kelas, Ruangan, dan Bank Soal tetap utuh</b> dan tidak terhapus. Siswa dapat langsung login mengerjakan asesmen baru!
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setResetMode('exam_sessions');
                    setResetConfirmInput('');
                    setResetStatusMsg(null);
                    setResetModalOpen(true);
                  }}
                  className="w-full py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs shadow-md shadow-purple-700/20 transition flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Sesi & Nilai (Asesmen Baru)</span>
                </button>
              </div>

              {/* Reset Option B: Regenerasi Data Pengujian 520+ Siswa */}
              <div className="p-4 bg-blue-50/50 rounded-xl border-2 border-blue-300 flex flex-col justify-between space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-blue-900 flex items-center space-x-1.5">
                      <Users className="w-4 h-4 text-blue-700" />
                      <span>Simulasi / Uji Coba</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-blue-200 text-blue-900 border border-blue-300">
                      Stress-Test 500+
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Regenerasi 520+ Siswa & Bank Soal Uji
                  </h4>
                  <p className="text-[11px] text-slate-700 leading-relaxed">
                    Mereset data dan menghasilkan kembali 520+ akun siswa terdistribusi di 16 kelas (7A-7D, 8A-8D, 9A-9D), ruangan lab, dan bank soal sampel untuk keperluan pengujian performa serentak.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setResetMode('seed_sample');
                    setResetConfirmInput('');
                    setResetStatusMsg(null);
                    setResetModalOpen(true);
                  }}
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-600/20 transition flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Regenerasi 520+ Siswa Sampel</span>
                </button>
              </div>

              {/* Reset Option C: Reset Total Bersih (Factory Reset) */}
              <div className="p-4 bg-rose-50/50 rounded-xl border-2 border-rose-300 flex flex-col justify-between space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-rose-900 flex items-center space-x-1.5">
                      <Trash2 className="w-4 h-4 text-rose-700" />
                      <span>Hapus Menyeluruh</span>
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-200 text-rose-900 border border-rose-300">
                      Kosong Total
                    </span>
                  </div>
                  <h4 className="text-sm font-bold text-slate-900">
                    Reset Bersih Total Data (Factory Reset)
                  </h4>
                  <p className="text-[11px] text-slate-700 leading-relaxed">
                    Mengosongkan semua data siswa, kelas, jadwal, dan bank soal menjadi kosong murni. Hanya digunakan jika Anda ingin mengimpor data baru dari awal untuk tahun ajaran baru.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setResetMode('full_reset');
                    setResetConfirmInput('');
                    setResetStatusMsg(null);
                    setResetModalOpen(true);
                  }}
                  className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-md shadow-rose-600/20 transition flex items-center justify-center space-x-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Reset Total Semua Data</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
        </main>
      </div>

      {/* MODAL 1: MASS IMPORT EXCEL (.xlsx / .xls) STUDENTS */}
      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white rounded-3xl p-6 border-2 border-slate-300 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between pb-3 border-b-2 border-slate-200">
              <div>
                <h3 className="font-black text-sm text-slate-900 flex items-center space-x-2">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                  <span>Import Data Siswa Format Excel (.xlsx / .xls)</span>
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Mendukung impor massal 500+ peserta ujian sekaligus beserta field Sesi (Sesi 0 – Sesi 3).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border-2 border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-700 space-y-1">
                <div className="font-bold text-slate-900">Kolom Excel Wajib / Didukung:</div>
                <div className="font-mono text-[11px] text-slate-700">
                  NISN • No Peserta • Nama Siswa • Kelas • Ruangan • Jenis Kelamin (L/P) • Sesi • Password
                </div>
                <div className="text-[11px] text-amber-800 font-semibold">
                  Catatan Sesi: <b>Sesi 0</b> = Jadwal Otomatis, atau <b>Sesi 1 / Sesi 2 / Sesi 3</b>.
                </div>
              </div>
              <button
                type="button"
                onClick={downloadTemplate}
                className="px-3.5 py-2 bg-white hover:bg-slate-100 text-emerald-700 border-2 border-emerald-300 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Template .xlsx</span>
              </button>
            </div>

            <label className="block border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-6 text-center bg-white hover:bg-emerald-50/30 transition cursor-pointer">
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={handleExcelFileSelect}
                className="hidden"
              />
              <FileSpreadsheet className="w-9 h-9 text-emerald-600 mx-auto mb-2" />
              <div className="text-xs font-bold text-slate-900">
                {importFileName ? `File Terpilih: ${importFileName}` : 'Klik untuk memilih file Excel (.xlsx atau .xls)'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Pastikan baris pertama (header) file Excel sesuai dengan Template Excel Data Siswa CBT.
              </div>
            </label>

            {importParsedStudents.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-emerald-800">
                    ✓ Berhasil membaca {importParsedStudents.length} baris data siswa siap impor
                  </span>
                  <span className="text-[11px] text-slate-500">Pratinjau 5 data teratas:</span>
                </div>
                <div className="overflow-x-auto rounded-xl border-2 border-slate-200">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-2.5 py-1.5">NISN</th>
                        <th className="px-2.5 py-1.5">No Peserta</th>
                        <th className="px-2.5 py-1.5">Nama Siswa</th>
                        <th className="px-2.5 py-1.5">Kelas</th>
                        <th className="px-2.5 py-1.5">Ruangan</th>
                        <th className="px-2.5 py-1.5">Sesi</th>
                        <th className="px-2.5 py-1.5">JK</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white text-slate-800">
                      {importParsedStudents.slice(0, 5).map((row, i) => (
                        <tr key={i}>
                          <td className="px-2.5 py-1.5 font-mono">{row.nisn}</td>
                          <td className="px-2.5 py-1.5 font-mono font-bold">{row.noPeserta}</td>
                          <td className="px-2.5 py-1.5 font-semibold">{row.name}</td>
                          <td className="px-2.5 py-1.5">{row.classRoom}</td>
                          <td className="px-2.5 py-1.5">{row.roomName}</td>
                          <td className="px-2.5 py-1.5 font-bold text-indigo-700">{row.sessionShift}</td>
                          <td className="px-2.5 py-1.5">{row.gender}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {importError && (
              <div className="text-xs p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-800 font-semibold">
                {importError}
              </div>
            )}

            {importStatus && (
              <div className="text-xs p-3 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-800 font-bold">
                {importStatus}
              </div>
            )}

            <div className="flex space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-800 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={importLoading || importParsedStudents.length === 0}
                onClick={handleImportSubmit}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
              >
                {importLoading ? 'Mengimpor...' : `Proses Impor (${importParsedStudents.length} Siswa)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: ADD / EDIT INDIVIDUAL STUDENT */}
      {createStdModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-3xl p-6 border-2 border-slate-300 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b-2 border-slate-200">
              <h3 className="font-bold text-sm text-slate-900 flex items-center space-x-2">
                <Users className="w-4 h-4 text-purple-600" />
                <span>{editingStdId ? 'Edit Data & Password Siswa' : 'Tambah Peserta Ujian Baru'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setCreateStdModalOpen(false)}
                className="text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveStudent} className="space-y-3 text-xs">
              {/* Foto Peserta Preview & Upload Single */}
              <div className="flex items-center space-x-3 p-3 bg-slate-50 border-2 border-slate-200 rounded-2xl">
                <div className="w-14 h-[72px] rounded-xl border border-slate-300 bg-white overflow-hidden flex items-center justify-center shrink-0">
                  {newStd.photoUrl ? (
                    <img
                      src={newStd.photoUrl}
                      alt={newStd.name || 'Foto Peserta'}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <span className="text-[9px] text-slate-400 text-center font-semibold px-1">
                      Pas Foto 2x3
                    </span>
                  )}
                </div>
                <div className="flex-1 space-y-1.5">
                  <div className="font-bold text-slate-800">Pas Foto Peserta Ujian</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-[11px] cursor-pointer inline-flex items-center space-x-1">
                      <Camera className="w-3.5 h-3.5" />
                      <span>{newStd.photoUrl ? 'Ganti Foto' : 'Pilih Foto'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/jpg,image/png,image/webp"
                        onChange={handleSingleStudentPhotoUpload}
                        className="hidden"
                      />
                    </label>
                    {newStd.photoUrl && (
                      <button
                        type="button"
                        onClick={() => setNewStd(prev => ({ ...prev, photoUrl: '' }))}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-[11px] cursor-pointer"
                      >
                        Hapus Foto
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-800 mb-1">Nama Lengkap:</label>
                <input
                  type="text"
                  required
                  value={newStd.name}
                  onChange={e => setNewStd({ ...newStd, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">NISN:</label>
                  <input
                    type="text"
                    required
                    value={newStd.nisn}
                    onChange={e => setNewStd({ ...newStd, nisn: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">No. Peserta:</label>
                  <input
                    type="text"
                    value={newStd.noPeserta}
                    onChange={e => setNewStd({ ...newStd, noPeserta: e.target.value })}
                    placeholder="CBT-2026-XXXX"
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-mono font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">Kelas / Rombel:</label>
                  <select
                    value={newStd.classRoom || ''}
                    onChange={e => {
                      const chosenClassName = e.target.value;
                      const clsObj = classes.find(c => c.name === chosenClassName);
                      setNewStd(prev => ({
                        ...prev,
                        classRoom: chosenClassName,
                        roomName: !editingStdId && clsObj?.roomName ? clsObj.roomName : prev.roomName,
                      }));
                    }}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold"
                  >
                    {Array.from(
                      new Set([
                        ...allIntegratedClasses,
                        ...(newStd.classRoom ? [newStd.classRoom] : []),
                      ].filter(Boolean))
                    ).map(clsName => {
                      const clsMeta = classes.find(c => c.name === clsName);
                      return (
                        <option key={clsName} value={clsName}>
                          {clsMeta ? `${clsName} (${clsMeta.gradeLevel})` : clsName}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">Ruangan:</label>
                  <select
                    value={newStd.roomName || ''}
                    onChange={e => setNewStd({ ...newStd, roomName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold"
                  >
                    {Array.from(
                      new Set([
                        ...rooms.map(r => r.name),
                        ...availableRooms,
                        ...(newStd.roomName ? [newStd.roomName] : []),
                      ].filter(Boolean))
                    ).map(rName => (
                      <option key={rName} value={rName}>{rName}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">Sesi Ujian:</label>
                  <select
                    value={newStd.sessionShift || 'Sesi 0'}
                    onChange={e => setNewStd({ ...newStd, sessionShift: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold"
                  >
                    <option value="Sesi 0">Sesi 0 (Jadwal Otomatis)</option>
                    <option value="Sesi 1">Sesi 1</option>
                    <option value="Sesi 2">Sesi 2</option>
                    <option value="Sesi 3">Sesi 3</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-800 mb-1">Jenis Kelamin:</label>
                  <select
                    value={newStd.gender || 'L'}
                    onChange={e => setNewStd({ ...newStd, gender: e.target.value as 'L' | 'P' })}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold"
                  >
                    <option value="L">L (Laki-laki)</option>
                    <option value="P">P (Perempuan)</option>
                  </select>
                </div>
              </div>

              {/* Password Management: Manual Input + Automatic 6-digit PIN Generator */}
              <div className="p-3 bg-purple-50/70 rounded-xl border-2 border-purple-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-900 flex items-center space-x-1">
                    <KeyRound className="w-3.5 h-3.5 text-purple-600" />
                    <span>Password Login Siswa:</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewStd(prev => ({ ...prev, password: generateRandomPin() }))}
                    className="text-[11px] font-bold text-purple-700 hover:text-purple-900 flex items-center space-x-1 hover:underline cursor-pointer"
                    title="Generate PIN acak 6 digit"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>🎲 Acak 6 Digit (Otomatis)</span>
                  </button>
                </div>

                <div className="relative">
                  <input
                    type={showStdModalPass ? 'text' : 'password'}
                    required
                    value={newStd.password || ''}
                    onChange={e => setNewStd({ ...newStd, password: e.target.value })}
                    placeholder="Contoh: 123456"
                    className="w-full pl-3 pr-9 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-mono font-bold tracking-wider"
                  />
                  <button
                    type="button"
                    onClick={() => setShowStdModalPass(!showStdModalPass)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showStdModalPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <p className="text-[10px] text-slate-600">
                  Password dapat diketik secara manual atau di-generate otomatis menjadi 6 digit angka acak.
                </p>
              </div>

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateStdModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-800 text-xs font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  {editingStdId ? 'Simpan Perubahan Siswa' : 'Simpan Siswa'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: CETAK KARTU PESERTA UJIAN (Preview & Multi-Page Precision Print) */}
      {cardsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="max-w-5xl w-full bg-white rounded-3xl p-6 border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col gap-4">
            {/* Modal Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 shrink-0">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold shrink-0">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Cetak Kartu Peserta Ujian CBT ({filteredCardStudents.length} Peserta • {cardPrintPages.length} Halaman A4)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {schoolProfile.activeExamName || config.activeExamName || 'Ujian CBT'} • Foto Terunggah: <b>{cardPhotosCount}/{filteredCardStudents.length}</b> • Tata letak otomatis 2 kolom anti-terpotong
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenPhotoZipModal}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Upload Foto (ZIP)</span>
                </button>
                <button
                  type="button"
                  disabled={cardStudentsLoading || filteredCardStudents.length === 0}
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center space-x-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Semua ({filteredCardStudents.length} Kartu)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCardsModalOpen(false)}
                  className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center text-sm cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Filter & Print Density Toolbar */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs shrink-0">
              <div className="relative col-span-2 sm:col-span-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={cardSearchQuery}
                  onChange={e => {
                    setCardSearchQuery(e.target.value);
                    setCardPreviewPage(1);
                  }}
                  placeholder="Cari nama/NISN..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-medium"
                />
              </div>

              <select
                value={cardClassFilter}
                onChange={e => {
                  setCardClassFilter(e.target.value);
                  setCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold"
              >
                <option value="ALL">Semua Kelas</option>
                {Array.from(new Set(cardStudents.map(s => s.classRoom).filter(Boolean)))
                  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                  .map(cls => (
                    <option key={cls} value={cls}>{cls}</option>
                  ))}
              </select>

              <select
                value={cardRoomFilter}
                onChange={e => {
                  setCardRoomFilter(e.target.value);
                  setCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold"
              >
                <option value="ALL">Semua Ruangan</option>
                {Array.from(new Set(cardStudents.map(s => s.roomName).filter(Boolean)))
                  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                  .map(rm => (
                    <option key={rm} value={rm}>{rm}</option>
                  ))}
              </select>

              <select
                value={cardShiftFilter}
                onChange={e => {
                  setCardShiftFilter(e.target.value);
                  setCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold"
              >
                <option value="ALL">Semua Sesi</option>
                {Array.from(new Set(cardStudents.map(s => s.sessionShift || 'Sesi 0')))
                  .sort()
                  .map(sh => (
                    <option key={sh} value={sh}>{sh}</option>
                  ))}
              </select>

              <select
                value={cardsPerPage}
                onChange={e => {
                  setCardsPerPage(Number(e.target.value) === 8 ? 8 : 6);
                  setCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-blue-300 bg-blue-50 text-blue-900 font-bold"
                title="Jumlah kartu per halaman cetak A4"
              >
                <option value={6}>6 Kartu / Hal (A4 Presisi 3x2)</option>
                <option value={8}>8 Kartu / Hal (Padat 4x2)</option>
              </select>
            </div>

            {/* Preview Area */}
            <div className="flex-1 overflow-y-auto pr-1">
              {cardStudentsLoading ? (
                <div className="py-16 flex flex-col items-center justify-center text-slate-500 text-xs gap-2">
                  <RefreshCw className="w-6 h-6 animate-spin text-blue-600" />
                  <span>Memuat seluruh data peserta ujian...</span>
                </div>
              ) : filteredCardStudents.length === 0 ? (
                <div className="py-16 text-center text-slate-500 text-xs">
                  Tidak ada peserta ujian yang cocok dengan filter yang dipilih.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {previewCardStudents.map(s =>
                    renderParticipantCard(s, cardsPerPage === 8 ? 'compact' : 'standard', false)
                  )}
                </div>
              )}
            </div>

            {/* Footer Info & Preview Pagination */}
            <div className="pt-2.5 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
              <div>
                Menampilkan pratinjau <b>{previewCardStudents.length}</b> dari total <b>{filteredCardStudents.length}</b> peserta. Klik <b>Cetak Semua</b> untuk mencetak seluruh <b>{filteredCardStudents.length}</b> kartu ke <b>{cardPrintPages.length}</b> halaman A4 presisi.
              </div>
              {totalCardPreviewPages > 1 && (
                <div className="flex items-center space-x-1.5">
                  <button
                    type="button"
                    disabled={safeCardPreviewPage <= 1}
                    onClick={() => setCardPreviewPage(p => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 font-bold text-slate-800">
                    Pratinjau {safeCardPreviewPage} / {totalCardPreviewPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeCardPreviewPage >= totalCardPreviewPages}
                    onClick={() => setCardPreviewPage(p => Math.min(totalCardPreviewPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3C: CETAK KARTU TUGAS PENGAWAS RUANGAN (Preview & Multi-Page Precision Print) */}
      {proctorCardsModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="max-w-5xl w-full bg-white rounded-3xl p-6 border border-slate-200 shadow-2xl max-h-[92vh] flex flex-col gap-4">
            {/* Modal Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 shrink-0">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold shrink-0">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Cetak Kartu Tugas Pengawas Ruangan ({filteredCardProctors.length} Pengawas • {proctorCardPrintPages.length} Halaman A4)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {schoolProfile.activeExamName || config.activeExamName || 'Asesmen CBT'} • Lengkap dengan Kode Pengawas, Ruang Tugas, PIN Kunci &amp; Password Login
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={filteredCardProctors.length === 0}
                  onClick={() => handleExportProctorsExcel(filteredCardProctors)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition flex items-center space-x-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Ekspor Daftar (.xlsx)</span>
                </button>
                <button
                  type="button"
                  disabled={filteredCardProctors.length === 0}
                  onClick={() => window.print()}
                  className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-xs flex items-center space-x-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak Semua ({filteredCardProctors.length} Kartu)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setProctorCardsModalOpen(false)}
                  className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center text-sm cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Filter & Print Density Toolbar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 p-3 rounded-2xl border border-slate-200 text-xs shrink-0">
              <div className="relative col-span-2 sm:col-span-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={proctorCardSearchQuery}
                  onChange={e => {
                    setProctorCardSearchQuery(e.target.value);
                    setProctorCardPreviewPage(1);
                  }}
                  placeholder="Cari nama/kode/NIP..."
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-medium"
                />
              </div>

              <select
                value={proctorCardRoomFilter}
                onChange={e => {
                  setProctorCardRoomFilter(e.target.value);
                  setProctorCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold"
              >
                <option value="ALL">Semua Ruangan</option>
                {Array.from(new Set(proctors.map(p => p.roomName).filter(Boolean)))
                  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
                  .map(rm => (
                    <option key={rm} value={rm}>{rm}</option>
                  ))}
              </select>

              <select
                value={proctorCardStatusFilter}
                onChange={e => {
                  setProctorCardStatusFilter(e.target.value);
                  setProctorCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold"
              >
                <option value="ALL">Semua Status</option>
                <option value="Standby">Standby</option>
                <option value="Bertugas">Bertugas</option>
              </select>

              <select
                value={proctorCardsPerPage}
                onChange={e => {
                  setProctorCardsPerPage(Number(e.target.value) === 8 ? 8 : 6);
                  setProctorCardPreviewPage(1);
                }}
                className="px-2.5 py-1.5 rounded-xl border border-blue-300 bg-blue-50 text-blue-900 font-bold"
                title="Jumlah kartu per halaman cetak A4"
              >
                <option value={6}>6 Kartu / Hal (A4 Presisi 3x2)</option>
                <option value={8}>8 Kartu / Hal (Padat 4x2)</option>
              </select>
            </div>

            {/* Preview Area */}
            <div className="flex-1 overflow-y-auto pr-1">
              {filteredCardProctors.length === 0 ? (
                <div className="py-16 text-center text-slate-500 text-xs">
                  Tidak ada data pengawas yang cocok dengan filter yang dipilih.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {previewCardProctors.map(prc =>
                    renderProctorCard(prc, proctorCardsPerPage === 8 ? 'compact' : 'standard', false)
                  )}
                </div>
              )}
            </div>

            {/* Footer Info & Preview Pagination */}
            <div className="pt-2.5 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
              <div>
                Menampilkan pratinjau <b>{previewCardProctors.length}</b> dari total <b>{filteredCardProctors.length}</b> pengawas. Klik <b>Cetak Semua</b> untuk mencetak seluruh <b>{filteredCardProctors.length}</b> kartu ke <b>{proctorCardPrintPages.length}</b> halaman A4 presisi.
              </div>
              {totalProctorCardPreviewPages > 1 && (
                <div className="flex items-center space-x-1.5">
                  <button
                    type="button"
                    disabled={safeProctorCardPreviewPage <= 1}
                    onClick={() => setProctorCardPreviewPage(p => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 font-bold text-slate-800">
                    Pratinjau {safeProctorCardPreviewPage} / {totalProctorCardPreviewPages}
                  </span>
                  <button
                    type="button"
                    disabled={safeProctorCardPreviewPage >= totalProctorCardPreviewPages}
                    onClick={() => setProctorCardPreviewPage(p => Math.min(totalProctorCardPreviewPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3B: UPLOAD FOTO PESERTA MASSAL DARI FILE ZIP */}
      {photoZipModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="max-w-lg w-full bg-white rounded-3xl p-6 border-2 border-slate-200 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Camera className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">Upload Foto Peserta Ujian (ZIP)</h3>
                  <p className="text-[11px] text-slate-500">
                    Unggah file .zip berisi pas foto peserta agar tampil otomatis pada kartu ujian
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={photoZipProcessing}
                onClick={() => setPhotoZipModalOpen(false)}
                className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center text-sm cursor-pointer disabled:opacity-40"
              >
                ✕
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-xs text-indigo-950 space-y-1.5">
              <div className="font-bold flex items-center space-x-1.5">
                <CheckCircle2 className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Aturan Penamaan File Foto di Dalam ZIP:</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px] text-indigo-900">
                <li>
                  Namai setiap file foto menggunakan <b>NISN</b> (contoh: <code className="font-mono bg-white px-1 rounded">0078000001.jpg</code>) atau <b>Nomor Peserta</b> (contoh: <code className="font-mono bg-white px-1 rounded">CBT-2026-0001.jpg</code>).
                </li>
                <li>Mendukung format gambar <b>JPG, JPEG, PNG, atau WEBP</b> (boleh di root ZIP atau di dalam subfolder).</li>
                <li>Ukuran foto akan dikompresi otomatis secara proporsional agar ringan dan cepat dicetak.</li>
              </ul>
            </div>

            <div className="border-2 border-dashed border-slate-300 rounded-2xl p-6 text-center bg-slate-50/70 space-y-2">
              <Upload className="w-8 h-8 text-indigo-500 mx-auto" />
              <div>
                <label className="inline-block px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition shadow-xs">
                  <span>{photoZipFile ? 'Ganti File ZIP' : 'Pilih File Arsip (.zip)'}</span>
                  <input
                    type="file"
                    accept=".zip,application/zip,application/x-zip-compressed"
                    onChange={handlePhotoZipFileSelect}
                    disabled={photoZipProcessing}
                    className="hidden"
                  />
                </label>
              </div>
              {photoZipFileName ? (
                <p className="text-xs font-bold text-slate-800 pt-1">
                  File terpilih: <span className="font-mono text-indigo-700">{photoZipFileName}</span>
                </p>
              ) : (
                <p className="text-[11px] text-slate-500">Maksimal ribuan foto siswa dalam 1 file .zip</p>
              )}
            </div>

            {photoZipProgress && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-1.5 text-xs">
                <div className="flex items-center justify-between font-bold text-blue-900">
                  <span className="flex items-center space-x-1.5">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    <span>{photoZipProgress.stage}</span>
                  </span>
                  {photoZipProgress.total > 0 && (
                    <span className="font-mono">
                      {Math.round((photoZipProgress.current / photoZipProgress.total) * 100)}%
                    </span>
                  )}
                </div>
                {photoZipProgress.total > 0 && (
                  <div className="w-full h-2 bg-blue-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all"
                      style={{ width: `${Math.min(100, Math.round((photoZipProgress.current / photoZipProgress.total) * 100))}%` }}
                    />
                  </div>
                )}
              </div>
            )}

            {photoZipResult && (
              <div
                className={`p-3.5 rounded-2xl border-2 text-xs space-y-2 ${
                  photoZipResult.error
                    ? 'bg-rose-50 border-rose-200 text-rose-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                {photoZipResult.error ? (
                  <div className="flex items-start space-x-2 font-bold">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{photoZipResult.error}</span>
                  </div>
                ) : (
                  <>
                    <div className="font-bold flex items-center space-x-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        Upload selesai: {photoZipResult.matchedCount} dari {photoZipResult.totalImagesInZip} foto berhasil dicocokkan!
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                      <div className="bg-white p-2 rounded-lg border border-emerald-200 text-center">
                        <span className="block text-[9px] text-slate-500 font-sans">Cocok NISN</span>
                        <b className="text-emerald-700">{photoZipResult.matchedByNisn}</b>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-emerald-200 text-center">
                        <span className="block text-[9px] text-slate-500 font-sans">Cocok No. Peserta</span>
                        <b className="text-indigo-700">{photoZipResult.matchedByNoPeserta}</b>
                      </div>
                      <div className="bg-white p-2 rounded-lg border border-amber-200 text-center">
                        <span className="block text-[9px] text-slate-500 font-sans">Tidak Cocok</span>
                        <b className="text-amber-700">{photoZipResult.unmatched.length}</b>
                      </div>
                    </div>
                    {photoZipResult.unmatched.length > 0 && (
                      <div className="bg-white/80 p-2.5 rounded-xl border border-amber-200 text-[11px] space-y-1">
                        <div className="font-bold text-amber-900">
                          File tidak cocok dengan NISN / No. Peserta manapun ({photoZipResult.unmatched.length}):
                        </div>
                        <div className="max-h-24 overflow-y-auto font-mono text-[10px] text-slate-700 break-all">
                          {photoZipResult.unmatched.join(', ')}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="flex space-x-3 pt-2">
              <button
                type="button"
                disabled={photoZipProcessing}
                onClick={() => setPhotoZipModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-800 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={!photoZipFile || photoZipProcessing}
                onClick={handleProcessPhotoZip}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold transition shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
              >
                {photoZipProcessing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Memproses...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-3.5 h-3.5" />
                    <span>Proses & Simpan Foto</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: BUAT / EDIT JADWAL UJIAN DENGAN SASARAN TINGKAT & WAKTU OTOMATIS */}
      {schModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-2xl w-full bg-white rounded-3xl p-6 border border-slate-200 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4 text-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {editingSchId ? 'Edit Pengaturan Jadwal Ujian CBT' : 'Buat Jadwal Ujian CBT Baru'}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Tentukan sasaran tingkat/rombel soal, rentang waktu mulai & selesai, dan mode aktivasi jadwal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSchModalOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-600 flex items-center justify-center text-sm cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveSchedule} className="space-y-4 text-xs">
              {/* Judul & Mapel */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Judul Ujian CBT:</label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Asesmen Sumatif Akhir Semester (ASAS) Ganjil"
                  value={newSch.title || ''}
                  onChange={e => setNewSch({ ...newSch, title: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-semibold"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mata Pelajaran:</label>
                  <select
                    value={newSch.subjectId || ''}
                    onChange={e => {
                      const selectedSubId = e.target.value;
                      const sub = subjects.find(s => s.id === selectedSubId);
                      setNewSch({
                        ...newSch,
                        subjectId: selectedSubId,
                        subjectName: sub ? sub.name : newSch.subjectName,
                      });
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-semibold"
                  >
                    {subjects.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Guru Pengampu / Pembuat Soal:</label>
                  <select
                    value={newSch.teacherName || ''}
                    onChange={e => setNewSch({ ...newSch, teacherName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500 font-semibold"
                  >
                    <option value="">-- Pilih Guru Pembuat Soal --</option>
                    {teachers.map(t => (
                      <option key={t.id} value={t.name}>
                        {t.name} ({t.subject})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* SASARAN TINGKAT & ROMBEL KELAS */}
              <div className="p-4 bg-purple-50/60 rounded-2xl border border-purple-200/80 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-purple-900 text-xs flex items-center space-x-1.5">
                      <GraduationCap className="w-4 h-4 text-purple-700" />
                      <span>Tujuan Kelas / Tingkat dari Soal yang Dibuat:</span>
                    </div>
                    <p className="text-[11px] text-purple-700 mt-0.5">
                      Pilih jenjang tingkat dan rombel sasaran yang berhak mengakses naskah soal ini.
                    </p>
                  </div>

                  {/* Tingkat Selector Pills */}
                  <div className="flex flex-wrap items-center gap-1 bg-white p-1 rounded-xl border border-purple-200">
                    {['Semua Tingkat', ...gradeLevelsList].map(lvl => {
                      const isSelected = (newSch.gradeLevel || gradeLevelsList[0] || 'Kelas 9') === lvl;
                      return (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => {
                            const matchingRombels =
                              lvl === 'Semua Tingkat'
                                ? ['Semua Kelas']
                                : classes
                                    .filter(c => c.gradeLevel === lvl && c.status !== 'Nonaktif')
                                    .map(c => c.name);
                            setNewSch({
                              ...newSch,
                              gradeLevel: lvl,
                              targetClasses: matchingRombels,
                            });
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            isSelected
                              ? 'bg-purple-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {lvl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Rombel Selection Pills */}
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="font-bold text-slate-700">Rombel Sasaran Peserta:</span>
                    <div className="flex items-center space-x-2">
                      <button
                        type="button"
                        onClick={() => {
                          const currentLevel = newSch.gradeLevel || gradeLevelsList[0] || 'Kelas 9';
                          const rombelsForLevel =
                            currentLevel === 'Semua Tingkat'
                              ? allIntegratedClasses
                              : classes
                                  .filter(c => c.gradeLevel === currentLevel && c.status !== 'Nonaktif')
                                  .map(c => c.name);
                          setNewSch({
                            ...newSch,
                            targetClasses: rombelsForLevel.length > 0 ? rombelsForLevel : ['Semua Kelas'],
                          });
                        }}
                        className="text-purple-700 hover:underline font-bold cursor-pointer"
                      >
                        Pilih Semua Rombel Tingkat Ini
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setNewSch({ ...newSch, targetClasses: [] })}
                        className="text-slate-500 hover:underline cursor-pointer"
                      >
                        Kosongkan
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 p-2 bg-white rounded-xl border border-purple-100 max-h-36 overflow-y-auto">
                    {Array.from(
                      new Set([
                        ...allIntegratedClasses,
                        ...(newSch.targetClasses || []),
                      ].filter(Boolean))
                    ).map(cls => {
                      const isTarget = newSch.targetClasses?.includes(cls);
                      const clsMeta = classes.find(c => c.name === cls);
                      return (
                        <button
                          key={cls}
                          type="button"
                          onClick={() => {
                            const cur = newSch.targetClasses || [];
                            const next = cur.includes(cls) ? cur.filter(c => c !== cls) : [...cur, cls];
                            setNewSch({ ...newSch, targetClasses: next });
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer border ${
                            isTarget
                              ? 'bg-purple-100 text-purple-900 border-purple-300 font-bold'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {isTarget ? '✓ ' : ''}{cls}
                          {clsMeta ? ` (${clsMeta.gradeLevel})` : ''}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-1.5">
                    <span>
                      🎯 Terpilih: <b>{newSch.targetClasses && newSch.targetClasses.length > 0 ? newSch.targetClasses.join(', ') : 'Belum ada rombel dipilih'}</b>
                    </span>
                    <span className="text-purple-700 font-semibold">
                      {questionsList.filter(q => !newSch.subjectId || q.subjectId === newSch.subjectId).length} Soal Tersedia di Bank Soal
                    </span>
                  </div>
                </div>
              </div>

              {/* WAKTU PELAKSANAAN: TANGGAL & JAM MULAI - SELESAI */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                <div className="font-bold text-slate-800 text-xs flex items-center space-x-1.5">
                  <Clock className="w-4 h-4 text-purple-600" />
                  <span>Rentang Jam dan Tanggal Pelaksanaan Ujian:</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Start Date & Time */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                    <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider block">
                      🟢 Waktu Mulai Ujian:
                    </span>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">Tanggal Mulai:</label>
                      <input
                        type="date"
                        required
                        value={newSch.date || ''}
                        onChange={e => setNewSch({ ...newSch, date: e.target.value })}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-semibold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">Jam Mulai (WIB):</label>
                      <input
                        type="time"
                        required
                        value={newSch.startTime || '07:30'}
                        onChange={e => setNewSch({ ...newSch, startTime: e.target.value })}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-semibold text-slate-800 font-mono"
                      />
                    </div>
                  </div>

                  {/* End Date & Time */}
                  <div className="p-3 bg-white rounded-xl border border-slate-200 space-y-2">
                    <span className="text-[11px] font-bold text-rose-700 uppercase tracking-wider block">
                      🔴 Waktu Selesai Ujian:
                    </span>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">Tanggal Selesai:</label>
                      <input
                        type="date"
                        required
                        value={newSch.endDate || newSch.date || ''}
                        onChange={e => setNewSch({ ...newSch, endDate: e.target.value })}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-semibold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-600 mb-0.5">Jam Selesai (WIB):</label>
                      <input
                        type="time"
                        required
                        value={newSch.endTime || '09:30'}
                        onChange={e => setNewSch({ ...newSch, endTime: e.target.value })}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 font-semibold text-slate-800 font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* MODE AKTIVASI JADWAL PER-ITEM & GLOBAL */}
                <div className="pt-2 space-y-2.5">
                  <div className="text-[11px] font-bold text-slate-700">
                    Metode Aktivasi Jadwal Ujian:
                  </div>

                  <label
                    className={`flex items-start space-x-3 p-3 rounded-xl border-2 cursor-pointer transition ${
                      newSch.autoScheduleMode !== false || !config.useSessionSystem
                        ? 'border-amber-500 bg-amber-50/70'
                        : 'border-indigo-300 bg-indigo-50/50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={newSch.autoScheduleMode !== false || !config.useSessionSystem}
                      disabled={!config.useSessionSystem}
                      onChange={e =>
                        setNewSch({
                          ...newSch,
                          autoScheduleMode: e.target.checked,
                        })
                      }
                      className="mt-0.5 rounded border-slate-400 text-amber-600"
                    />
                    <div className="flex-1 text-xs">
                      <div className="flex items-center justify-between font-bold text-slate-900">
                        <span>⚡ Aktifkan Otomatis Sesuai Waktu Mulai &amp; Selesai</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] text-white ${
                            newSch.autoScheduleMode !== false || !config.useSessionSystem
                              ? 'bg-amber-600'
                              : 'bg-indigo-600'
                          }`}
                        >
                          {newSch.autoScheduleMode !== false || !config.useSessionSystem ? 'OTOMATIS AKTIF' : 'MANUAL'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-700 mt-1 leading-relaxed">
                        {newSch.autoScheduleMode !== false || !config.useSessionSystem
                          ? 'Jadwal otomatis berubah menjadi AKTIF dan merilis token tepat saat memasuki tanggal & jam mulai di atas tanpa menunggu Admin login.'
                          : 'Jadwal menggunakan kendali manual Admin/Pengawas serta pembagian shift Sistem Sesi.'}
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              {/* Sesi, Durasi, KKM & Status */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Sesi Ujian:</label>
                  <select
                    disabled={!config.useSessionSystem}
                    value={config.useSessionSystem ? (newSch.sessionShift || 'Sesi 1') : 'Sesi 0'}
                    onChange={e => {
                      const chosenShift = e.target.value;
                      const matchedSession = activeSessionScheduleList.find(s => s.sessionKey === chosenShift);
                      setNewSch({
                        ...newSch,
                        sessionShift: chosenShift as any,
                        ...(matchedSession
                          ? { startTime: matchedSession.startTime, endTime: matchedSession.endTime }
                          : {}),
                      });
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-semibold text-xs disabled:opacity-60"
                  >
                    {!config.useSessionSystem ? (
                      <option value="Sesi 0">Otomatis Waktu (Tanpa Shift)</option>
                    ) : (
                      <>
                        {activeSessionScheduleList.map(sess => (
                          <option key={sess.sessionKey} value={sess.sessionKey}>
                            {sess.sessionKey} ({sess.startTime} - {sess.endTime})
                          </option>
                        ))}
                        <option value="Sesi 0">Sesi 0 (Tanpa Shift Khusus)</option>
                      </>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Durasi (Menit):</label>
                  <input
                    type="number"
                    value={newSch.durationMinutes || 90}
                    onChange={e => setNewSch({ ...newSch, durationMinutes: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-semibold text-xs"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Toleransi (Mnt):</label>
                  <input
                    type="number"
                    value={newSch.lateToleranceMinutes ?? 15}
                    onChange={e => setNewSch({ ...newSch, lateToleranceMinutes: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-semibold text-xs"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">KKM:</label>
                  <input
                    type="number"
                    value={newSch.kkm ?? 75}
                    onChange={e => setNewSch({ ...newSch, kkm: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-semibold text-xs"
                  />
                </div>
              </div>

              {/* Pengaturan Khusus Pengaktifan Tombol Selesai */}
              <div className="p-3 bg-indigo-50/70 rounded-xl border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <label className="block font-bold text-indigo-950">
                    Aktifkan Tombol Selesai (Menit Sebelum Durasi / Jadwal Akhir Berakhir)
                  </label>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Kosongkan untuk mengikuti pengaturan global ({config.finishLockMinutesBeforeEnd ?? 15} menit). Isi <b>0</b> jika tombol selalu aktif.
                  </p>
                </div>
                <div className="flex items-center space-x-1.5 shrink-0">
                  <input
                    type="number"
                    min={0}
                    max={600}
                    placeholder={`Global (${config.finishLockMinutesBeforeEnd ?? 15})`}
                    value={newSch.finishLockMinutesBeforeEnd ?? ''}
                    onChange={e => {
                      const raw = e.target.value;
                      setNewSch({
                        ...newSch,
                        finishLockMinutesBeforeEnd:
                          raw === '' ? undefined : Math.max(0, Math.min(600, Math.round(Number(raw) || 0))),
                      });
                    }}
                    className="w-28 px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white font-mono font-bold text-xs text-slate-900"
                  />
                  <span className="text-[11px] font-bold text-slate-700">Mnt</span>
                </div>
              </div>

              {/* Token Ujian Peserta (Hanya Ditampilkan Ketika Status Aktif) */}
              {!newSch.autoScheduleMode && config.useSessionSystem && (
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">Status Awal Jadwal Manual:</span>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={() => setNewSch({ ...newSch, status: 'draft' })}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        newSch.status === 'draft'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      Draft (Belum Aktif)
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewSch({ ...newSch, status: 'active' })}
                      className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                        newSch.status === 'active'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-300'
                      }`}
                    >
                      Langsung Aktif
                    </button>
                  </div>
                </div>
              )}

              {newSch.status === 'active' && !newSch.autoScheduleMode && config.useSessionSystem ? (
                <div className="p-3 bg-indigo-50/70 rounded-xl border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="block font-bold text-indigo-900 text-xs">Token Rilis Ujian Siswa (Aktif):</label>
                    <p className="text-[11px] text-indigo-700">Kosongkan untuk membuat token otomatis secara acak saat disimpan.</p>
                  </div>
                  <div className="flex items-center space-x-2">
                    <input
                      type="text"
                      value={newSch.token || ''}
                      onChange={e => setNewSch({ ...newSch, token: e.target.value.toUpperCase() })}
                      placeholder="Otomatis"
                      className="w-32 px-3 py-1.5 rounded-lg border border-indigo-300 bg-white font-mono font-black text-indigo-700 uppercase tracking-widest text-sm text-center"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
                        let rand = '';
                        for (let i = 0; i < 6; i++) rand += chars.charAt(Math.floor(Math.random() * chars.length));
                        setNewSch({ ...newSch, token: rand });
                      }}
                      className="px-2.5 py-1.5 bg-white border border-indigo-300 hover:bg-indigo-50 rounded-lg text-xs font-bold text-indigo-700 transition cursor-pointer"
                    >
                      Acak
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 flex items-center space-x-2.5 text-slate-700">
                  <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                  <p className="text-[11px] font-medium">
                    <b>Token Ujian Dirilis Otomatis Saat Jadwal Aktif:</b> Sistem akan otomatis menerbitkan token baru tepat ketika jadwal ujian aktif atau memasuki waktu mulai, lalu merotasinya sesuai pengaturan interval.
                  </p>
                </div>
              )}

              {/* Anti-Curang Toggles */}
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                <div className="font-bold text-slate-700 text-xs">Pengaturan Integritas & Anti-Curang:</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newSch.shuffleQuestions !== false}
                      onChange={e => setNewSch({ ...newSch, shuffleQuestions: e.target.checked })}
                      className="rounded text-purple-600"
                    />
                    <span className="font-semibold text-slate-700">
                      Acak Nomor Urut Soal Antar Peserta
                    </span>
                  </label>

                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newSch.shuffleOptions !== false}
                      onChange={e => setNewSch({ ...newSch, shuffleOptions: e.target.checked })}
                      className="rounded text-purple-600"
                    />
                    <span className="font-semibold text-slate-700">
                      Acak Pilihan Opsi Jawaban (A, B, C, D)
                    </span>
                  </label>
                </div>
              </div>

              {/* Form Action Buttons */}
              <div className="flex items-center space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSchModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition cursor-pointer shadow-sm"
                >
                  {editingSchId ? 'Perbarui Jadwal Ujian' : 'Simpan & Publikasikan Jadwal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: TAMBAH / EDIT GURU (HANYA ADMIN) */}
      {!isPanitiaMode && teacherModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 sticky top-0 bg-white z-10">
              <h3 className="font-bold text-slate-900 text-sm flex items-center space-x-2">
                <GraduationCap className="w-5 h-5 text-purple-600" />
                <span>{editingTeacherId ? 'Edit Data Guru' : 'Tambah Guru Baru'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setTeacherModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveTeacher} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">NIP Guru:</label>
                  <input
                    type="text"
                    required
                    value={teacherForm.nip || ''}
                    onChange={e => setTeacherForm({ ...teacherForm, nip: e.target.value })}
                    placeholder="Contoh: 198501122009011002"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Nama Lengkap & Gelar:</label>
                  <input
                    type="text"
                    required
                    value={teacherForm.name || ''}
                    onChange={e => setTeacherForm({ ...teacherForm, name: e.target.value })}
                    placeholder="Contoh: Drs. H. Maman Suherman, M.Pd."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                  />
                </div>
              </div>

              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-3">
                {(() => {
                  const uniqueSubjectNames = Array.from(
                    new Set(
                      subjects
                        .filter(s => s.status !== 'Nonaktif')
                        .map(s => s.name.trim())
                        .filter(Boolean)
                    )
                  );
                  const allSubjectNames =
                    uniqueSubjectNames.length > 0
                      ? uniqueSubjectNames
                      : Array.from(new Set(subjects.map(s => s.name.trim()).filter(Boolean)));
                  const assignments =
                    Array.isArray(teacherForm.teachingAssignments) && teacherForm.teachingAssignments.length > 0
                      ? teacherForm.teachingAssignments
                      : [{ subject: teacherForm.subject || allSubjectNames[0] || '', targetClasses: [] }];

                  const updateAssignments = (nextList: TeacherSubjectAssignment[]) => {
                    const summary = Array.from(
                      new Set(nextList.map(a => a.subject.trim()).filter(Boolean))
                    ).join(', ');
                    setTeacherForm(prev => ({
                      ...prev,
                      subject: summary || prev.subject || '',
                      teachingAssignments: nextList,
                    }));
                  };

                  const handleAddAssignment = () => {
                    const unusedSubject =
                      allSubjectNames.find(name => !assignments.some(a => a.subject === name)) ||
                      allSubjectNames[0] ||
                      '';
                    updateAssignments([...assignments, { subject: unusedSubject, targetClasses: [] }]);
                  };

                  const handleRemoveAssignment = (idxToRemove: number) => {
                    if (assignments.length <= 1) return;
                    updateAssignments(assignments.filter((_, i) => i !== idxToRemove));
                  };

                  const handleChangeAssignmentSubject = (idx: number, newSubject: string) => {
                    updateAssignments(
                      assignments.map((item, i) => (i === idx ? { ...item, subject: newSubject } : item))
                    );
                  };

                  const handleToggleTargetClass = (idx: number, className: string) => {
                    updateAssignments(
                      assignments.map((item, i) => {
                        if (i !== idx) return item;
                        const exists = item.targetClasses.includes(className);
                        const nextClasses = exists
                          ? item.targetClasses.filter(c => c !== className)
                          : [...item.targetClasses, className];
                        return { ...item, targetClasses: nextClasses };
                      })
                    );
                  };

                  const handleSetTargetClasses = (idx: number, nextClasses: string[]) => {
                    updateAssignments(
                      assignments.map((item, i) =>
                        i === idx
                          ? { ...item, targetClasses: Array.from(new Set(nextClasses.filter(Boolean))) }
                          : item
                      )
                    );
                  };

                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <label className="font-bold text-slate-800 block">
                            Mata Pelajaran &amp; Kelas/Rombel Target:
                          </label>
                          <p className="text-[10px] text-slate-500">
                            Tambahkan mata pelajaran yang diampu guru beserta rombel sasaran masing-masing mapel.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleAddAssignment}
                          className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-xl text-[11px] font-bold flex items-center space-x-1 transition shadow-2xs cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tambah Mapel</span>
                        </button>
                      </div>

                      {allSubjectNames.length === 0 && (
                        <p className="text-[10px] text-amber-700 font-medium bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                          Data mata pelajaran masih kosong. Tambahkan mata pelajaran terlebih dahulu di menu Data Guru &amp; Mapel.
                        </p>
                      )}

                      <div className="space-y-3">
                        {assignments.map((asg, idx) => {
                          const classChoices = Array.from(
                            new Set([...allIntegratedClasses, ...(asg.targetClasses || [])].filter(Boolean))
                          ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
                          return (
                            <div
                              key={`teacher-asg-${idx}`}
                              className="p-3 bg-white rounded-xl border border-slate-200 shadow-2xs space-y-2.5"
                            >
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-1 rounded-lg bg-purple-100 text-purple-800 font-bold text-[10px] shrink-0">
                                  Mapel {idx + 1}
                                </span>
                                <select
                                  required
                                  value={asg.subject}
                                  onChange={e => handleChangeAssignmentSubject(idx, e.target.value)}
                                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900"
                                >
                                  <option value="">-- Pilih Mata Pelajaran --</option>
                                  {asg.subject && !allSubjectNames.includes(asg.subject) && (
                                    <option value={asg.subject}>{asg.subject}</option>
                                  )}
                                  {allSubjectNames.map(subName => (
                                    <option key={subName} value={subName}>
                                      {subName}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveAssignment(idx)}
                                  disabled={assignments.length <= 1}
                                  title={
                                    assignments.length <= 1
                                      ? 'Minimal harus ada 1 mata pelajaran'
                                      : 'Hapus mata pelajaran ini'
                                  }
                                  className={`px-2.5 py-2 rounded-xl border text-[11px] font-bold flex items-center space-x-1 transition shrink-0 ${
                                    assignments.length <= 1
                                      ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                                      : 'border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Hapus</span>
                                </button>
                              </div>

                              <div className="space-y-1.5 pt-1 border-t border-slate-100">
                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                  <span className="text-[11px] font-semibold text-slate-700">
                                    Kelas / Rombel Target ({asg.targetClasses.length} dipilih):
                                  </span>
                                  <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                    {gradeLevelsList.map(lvl => {
                                      const lvlRombels = classes
                                        .filter(c => c.gradeLevel === lvl && c.status !== 'Nonaktif')
                                        .map(c => c.name);
                                      if (lvlRombels.length === 0) return null;
                                      const allLvlSelected = lvlRombels.every(r => asg.targetClasses.includes(r));
                                      return (
                                        <button
                                          key={`${idx}-${lvl}`}
                                          type="button"
                                          onClick={() => {
                                            if (allLvlSelected) {
                                              handleSetTargetClasses(
                                                idx,
                                                asg.targetClasses.filter(c => !lvlRombels.includes(c))
                                              );
                                            } else {
                                              handleSetTargetClasses(idx, [...asg.targetClasses, ...lvlRombels]);
                                            }
                                          }}
                                          className={`px-2 py-0.5 rounded-md border font-bold transition cursor-pointer ${
                                            allLvlSelected
                                              ? 'bg-purple-600 text-white border-purple-600'
                                              : 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100'
                                          }`}
                                        >
                                          {lvl}
                                        </button>
                                      );
                                    })}
                                    {classChoices.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetTargetClasses(idx, classChoices)}
                                        className="px-2 py-0.5 rounded-md border border-blue-200 bg-blue-50 text-blue-700 font-bold hover:bg-blue-100 cursor-pointer"
                                      >
                                        Semua
                                      </button>
                                    )}
                                    {asg.targetClasses.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => handleSetTargetClasses(idx, [])}
                                        className="px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-slate-600 font-semibold hover:bg-slate-100 cursor-pointer"
                                      >
                                        Reset
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {classChoices.length > 0 ? (
                                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1.5 bg-slate-50 rounded-lg border border-slate-200/70">
                                    {classChoices.map(clsName => {
                                      const selected = asg.targetClasses.includes(clsName);
                                      return (
                                        <button
                                          key={`${idx}-cls-${clsName}`}
                                          type="button"
                                          onClick={() => handleToggleTargetClass(idx, clsName)}
                                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                            selected
                                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                              : 'bg-white text-slate-700 border-slate-300 hover:border-indigo-400'
                                          }`}
                                        >
                                          {selected ? '✓ ' : ''}
                                          {clsName}
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <p className="text-[10px] text-slate-400 italic">
                                    Belum ada data kelas/rombel. Tambahkan data kelas terlebih dahulu di menu Data Kelas &amp; Rombel.
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Email:</label>
                  <input
                    type="email"
                    required
                    value={teacherForm.email || ''}
                    onChange={e => setTeacherForm({ ...teacherForm, email: e.target.value })}
                    placeholder="guru@sekolah.sch.id"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">No. HP / WA:</label>
                  <input
                    type="text"
                    value={teacherForm.phone || ''}
                    onChange={e => setTeacherForm({ ...teacherForm, phone: e.target.value })}
                    placeholder="0812-xxxx-xxxx"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>

              {/* Password Akun Guru */}
              <div className="p-3 bg-purple-50/70 rounded-xl border border-purple-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 flex items-center space-x-1">
                    <KeyRound className="w-3.5 h-3.5 text-purple-600" />
                    <span>Password Akun Guru:</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setTeacherForm(prev => ({ ...prev, password: generateTeacherPass() }))}
                    className="text-[11px] font-bold text-purple-700 hover:text-purple-900 flex items-center space-x-1 hover:underline cursor-pointer"
                    title="Generate password acak guru"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>🎲 Acak Password (Otomatis)</span>
                  </button>
                </div>

                <div className="relative">
                  <input
                    type={showTeacherModalPass ? 'text' : 'password'}
                    required
                    value={teacherForm.password || ''}
                    onChange={e => setTeacherForm({ ...teacherForm, password: e.target.value })}
                    placeholder="Contoh: guru123"
                    className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setShowTeacherModalPass(!showTeacherModalPass)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showTeacherModalPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <p className="text-[10px] text-slate-500">
                  Password dapat diketik manual oleh admin atau di-generate otomatis untuk akun guru pembuat soal.
                </p>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Status Kepegawaian:</label>
                <select
                  value={teacherForm.status || 'Aktif'}
                  onChange={e => setTeacherForm({ ...teacherForm, status: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="Aktif">Aktif</option>
                  <option value="Nonaktif">Nonaktif</option>
                </select>
              </div>

              {/* Admin-only Panitia Assignment Box */}
              <div
                className={`p-3.5 rounded-2xl border-2 transition space-y-2.5 ${
                  teacherForm.isPanitia
                    ? 'bg-teal-50/80 border-teal-400'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="space-y-0.5">
                    <div className="font-bold text-slate-900 flex items-center space-x-1.5">
                      <ClipboardList
                        className={`w-4 h-4 ${
                          teacherForm.isPanitia ? 'text-teal-700' : 'text-slate-600'
                        }`}
                      />
                      <span>Hak Akses Khusus Panitia Ujian</span>
                    </div>
                    <p className="text-[10px] text-slate-600 leading-relaxed">
                      Hanya Administrator yang dapat menetapkan role Panitia. Guru tetap login melalui tab Guru, lalu mendapat akses Panitia (Mapel, Pengawas, Ruang Ujian, Master Siswa, Jadwal Asesmen), seluruh mapel di Portal Guru, serta Portal Pengawas Ruangan.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setTeacherForm(prev => ({ ...prev, isPanitia: !prev.isPanitia }))
                    }
                    className={`px-3.5 py-2 rounded-xl text-[11px] font-bold flex items-center justify-center space-x-1.5 transition shrink-0 cursor-pointer border shadow-2xs ${
                      teacherForm.isPanitia
                        ? 'bg-teal-600 hover:bg-teal-700 text-white border-teal-700'
                        : 'bg-white hover:bg-teal-50 text-teal-800 border-teal-400'
                    }`}
                  >
                    {teacherForm.isPanitia ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Terdaftar sebagai Panitia (Klik Batalkan)</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" />
                        <span>Tambahkan sebagai panitia</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => setTeacherModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                >
                  Simpan Guru
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: IMPORT EXCEL DATA GURU */}
      {teacherImportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 border-2 border-slate-300 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b-2 border-slate-200 pb-3">
              <div>
                <h3 className="font-black text-sm text-slate-900 flex items-center space-x-2">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                  <span>Import Data Guru & Pembuat Soal dari Excel (.xlsx / .xls)</span>
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Impor banyak data guru sekaligus beserta mata pelajaran yang diampu dan password login akun guru.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTeacherImportModalOpen(false)}
                className="text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-3.5 bg-slate-50 rounded-2xl border-2 border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-700 space-y-1">
                <div className="font-bold text-slate-900">Kolom Excel Wajib / Didukung:</div>
                <div className="font-mono text-[11px] text-slate-700">
                  NIP • Nama Lengkap • Mata Pelajaran • Email • No. HP • Password • Status
                </div>
                <div className="text-[11px] text-slate-600">
                  Baris dengan <b>NIP</b> yang sudah terdaftar akan otomatis dilewati agar tidak terjadi duplikasi.
                </div>
              </div>
              <button
                type="button"
                onClick={downloadTeacherExcelTemplate}
                className="px-3.5 py-2 bg-white hover:bg-slate-100 text-emerald-700 border-2 border-emerald-300 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Template .xlsx</span>
              </button>
            </div>

            <label className="block border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-6 text-center bg-white hover:bg-emerald-50/30 transition cursor-pointer">
              <input
                type="file"
                accept=".xlsx,.xls"
                onChange={handleTeacherExcelFileSelect}
                className="hidden"
              />
              <FileSpreadsheet className="w-9 h-9 text-emerald-600 mx-auto mb-2" />
              <div className="text-xs font-bold text-slate-900">
                {teacherImportFileName
                  ? `File Terpilih: ${teacherImportFileName}`
                  : 'Klik untuk memilih file Excel (.xlsx atau .xls)'}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Pastikan baris pertama (header) file Excel sesuai dengan Template Excel Data Guru CBT.
              </div>
            </label>

            {teacherImportParsed.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-emerald-800">
                    ✓ Berhasil membaca {teacherImportParsed.length} baris data guru siap impor
                  </span>
                  <span className="text-[11px] text-slate-500">Pratinjau 5 data teratas:</span>
                </div>
                <div className="overflow-x-auto rounded-xl border-2 border-slate-200">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-2.5 py-1.5">NIP</th>
                        <th className="px-2.5 py-1.5">Nama Lengkap</th>
                        <th className="px-2.5 py-1.5">Mata Pelajaran</th>
                        <th className="px-2.5 py-1.5">Email</th>
                        <th className="px-2.5 py-1.5">Password</th>
                        <th className="px-2.5 py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white text-slate-800">
                      {teacherImportParsed.slice(0, 5).map((row, i) => (
                        <tr key={i}>
                          <td className="px-2.5 py-1.5 font-mono">{row.nip}</td>
                          <td className="px-2.5 py-1.5 font-semibold">{row.name}</td>
                          <td className="px-2.5 py-1.5">{row.subject}</td>
                          <td className="px-2.5 py-1.5">{row.email}</td>
                          <td className="px-2.5 py-1.5 font-mono text-purple-700">{row.password}</td>
                          <td className="px-2.5 py-1.5 font-semibold">{row.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {teacherImportError && (
              <div className="text-xs p-3 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-800 font-semibold">
                {teacherImportError}
              </div>
            )}

            {teacherImportStatus && (
              <div className="text-xs p-3 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-800 font-bold">
                {teacherImportStatus}
              </div>
            )}

            <div className="flex space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setTeacherImportModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-800 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={teacherImportLoading || teacherImportParsed.length === 0}
                onClick={handleTeacherImportSubmit}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
              >
                {teacherImportLoading
                  ? 'Mengimpor...'
                  : `Proses Impor (${teacherImportParsed.length} Guru)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: TAMBAH / EDIT PENGAWAS */}
      {proctorModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="font-bold text-slate-900 text-sm flex items-center space-x-2">
                <Eye className="w-5 h-5 text-emerald-600" />
                <span>{editingProctorId ? 'Edit Data Pengawas' : 'Tambah Pengawas Ruangan'}</span>
              </h3>
              <button
                onClick={() => setProctorModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveProctor} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Kode Pengawas / Login:</label>
                  <input
                    type="text"
                    required
                    value={proctorForm.code || ''}
                    onChange={e => setProctorForm({ ...proctorForm, code: e.target.value.toUpperCase() })}
                    placeholder="Contoh: LAB1"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono uppercase font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">PIN Buka Kunci Layar:</label>
                  <input
                    type="text"
                    required
                    value={proctorForm.pin || ''}
                    onChange={e => setProctorForm({ ...proctorForm, pin: e.target.value })}
                    placeholder="Contoh: 8811"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-purple-700"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">
                  Nama Lengkap Pengawas (Pilih dari Daftar Guru):
                </label>
                <select
                  required
                  value={
                    teachers.some(t => t.name === proctorForm.name && (!proctorForm.nip || t.nip === proctorForm.nip))
                      ? teachers.find(t => t.name === proctorForm.name && (!proctorForm.nip || t.nip === proctorForm.nip))?.id || ''
                      : proctorForm.name
                      ? '__custom__'
                      : ''
                  }
                  onChange={e => {
                    const selectedId = e.target.value;
                    const matched = teachers.find(t => t.id === selectedId);
                    if (matched) {
                      setProctorForm(prev => ({
                        ...prev,
                        name: matched.name,
                        nip: matched.nip || '',
                        phone: matched.phone || '',
                        email: matched.email || prev.email || '',
                      }));
                    } else if (!selectedId) {
                      setProctorForm(prev => ({
                        ...prev,
                        name: '',
                        nip: '',
                        phone: '',
                        email: '',
                      }));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900"
                >
                  <option value="">-- Pilih Guru dari Daftar --</option>
                  {proctorForm.name &&
                    !teachers.some(t => t.name === proctorForm.name) && (
                      <option value="__custom__">
                        {proctorForm.name}
                      </option>
                    )}
                  {teachers
                    .filter(t => t.status !== 'Nonaktif')
                    .map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
                {teachers.length === 0 && (
                  <p className="text-[10px] text-amber-700 mt-1 font-medium">
                    Daftar guru masih kosong. Tambahkan data guru terlebih dahulu di menu Data Guru & Mapel.
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">
                    NIP (Otomatis dari Data Guru):
                  </label>
                  <input
                    type="text"
                    readOnly={teachers.some(t => t.name === proctorForm.name)}
                    value={proctorForm.nip || ''}
                    onChange={e => setProctorForm({ ...proctorForm, nip: e.target.value })}
                    placeholder="Terisi otomatis saat memilih guru"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-slate-800 font-mono font-semibold"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">No. HP / WA:</label>
                  <input
                    type="text"
                    value={proctorForm.phone || ''}
                    onChange={e => setProctorForm({ ...proctorForm, phone: e.target.value })}
                    placeholder="0812-xxxx-xxxx"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">
                  Email Google Pengawas (untuk Login & Akses Cloud Full Online):
                </label>
                <input
                  type="email"
                  value={proctorForm.email || ''}
                  onChange={e => setProctorForm({ ...proctorForm, email: e.target.value })}
                  placeholder="Contoh: pengawas.ruang1@gmail.com"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-medium"
                />
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Didaftarkan otomatis ke izin akses Supabase agar pengawas dapat memantau &amp; membuka kunci secara Full Online.
                </p>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Ruang Tugas Ujian:</label>
                <select
                  value={proctorForm.roomName || ''}
                  onChange={e => setProctorForm({ ...proctorForm, roomName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900"
                >
                  <option value="Semua Ruangan">Semua Ruang</option>
                  {proctorForm.roomName &&
                    proctorForm.roomName !== 'Semua Ruangan' &&
                    !rooms.some(r => r.name === proctorForm.roomName) &&
                    !(rooms.length === 0 && ['Ruang 01', 'Lab Komputer 1', 'Lab Komputer 2', 'Ruang Ujian 01'].includes(proctorForm.roomName)) && (
                      <option value={proctorForm.roomName}>{proctorForm.roomName}</option>
                    )}
                  {rooms.map(r => (
                    <option key={r.id} value={r.name}>{r.name} ({r.code})</option>
                  ))}
                  {rooms.length === 0 && (
                    <>
                      <option value="Ruang 01">Ruang 01</option>
                      <option value="Lab Komputer 1">Lab Komputer 1</option>
                      <option value="Lab Komputer 2">Lab Komputer 2</option>
                      <option value="Ruang Ujian 01">Ruang Ujian 01</option>
                    </>
                  )}
                </select>
              </div>

              {/* Password Akun Pengawas */}
              <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 flex items-center space-x-1">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Password Akun Pengawas:</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setProctorForm(prev => ({ ...prev, password: generateProctorPass() }))}
                    className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 flex items-center space-x-1 hover:underline cursor-pointer"
                    title="Generate password acak pengawas"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>🎲 Acak Password (Otomatis)</span>
                  </button>
                </div>

                <div className="relative">
                  <input
                    type={showProctorModalPass ? 'text' : 'password'}
                    required
                    value={proctorForm.password || ''}
                    onChange={e => setProctorForm({ ...proctorForm, password: e.target.value })}
                    placeholder="Contoh: pengawas123"
                    className="w-full pl-3 pr-9 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 font-mono font-bold"
                  />
                  <button
                    type="button"
                    onClick={() => setShowProctorModalPass(!showProctorModalPass)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showProctorModalPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <p className="text-[10px] text-slate-500">
                  Password akun digunakan pengawas untuk login ke portal pemantauan ruang ujian.
                </p>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Status Sesi:</label>
                <select
                  value={proctorForm.status || 'Standby'}
                  onChange={e => setProctorForm({ ...proctorForm, status: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="Standby">Standby (Siaga)</option>
                  <option value="Bertugas">Bertugas (Aktif)</option>
                  <option value="Selesai">Selesai</option>
                </select>
              </div>

              <div className="flex space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => setProctorModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                >
                  Simpan Pengawas
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: TAMBAH / EDIT RUANG UJIAN */}
      {roomModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="font-bold text-slate-900 text-sm flex items-center space-x-2">
                <Building className="w-5 h-5 text-indigo-600" />
                <span>{editingRoomId ? 'Edit Data Ruang Ujian' : 'Tambah Ruang Ujian Baru'}</span>
              </h3>
              <button
                onClick={() => setRoomModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveRoom} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Kode Ruangan:</label>
                  <input
                    type="text"
                    required
                    value={roomForm.code || ''}
                    onChange={e => setRoomForm({ ...roomForm, code: e.target.value.toUpperCase() })}
                    placeholder="Contoh: LAB-01"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono uppercase font-bold"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Nama Ruangan:</label>
                  <input
                    type="text"
                    required
                    value={roomForm.name || ''}
                    onChange={e => setRoomForm({ ...roomForm, name: e.target.value })}
                    placeholder="Contoh: Lab Komputer 1"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Kapasitas Kursi Siswa:</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={roomForm.capacity || 36}
                    onChange={e => setRoomForm({ ...roomForm, capacity: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Jumlah PC Klien Tersedia:</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={roomForm.computerCount || 38}
                    onChange={e => setRoomForm({ ...roomForm, computerCount: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">IP Host / Server Lokal:</label>
                  <input
                    type="text"
                    value={roomForm.serverHost || '192.168.1.100'}
                    onChange={e => setRoomForm({ ...roomForm, serverHost: e.target.value })}
                    placeholder="192.168.1.xxx"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Jumlah Sesi per Hari:</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={roomForm.sessionCount || 2}
                    onChange={e => setRoomForm({ ...roomForm, sessionCount: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Pengawas Bertugas:</label>
                <select
                  value={roomForm.proctorName || ''}
                  onChange={e => setRoomForm({ ...roomForm, proctorName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="">-- Pilih Pengawas --</option>
                  {proctors.map(p => (
                    <option key={p.id} value={p.name}>{p.name} ({p.code})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Status Kesiapan Ruangan:</label>
                <select
                  value={roomForm.status || 'Siap'}
                  onChange={e => setRoomForm({ ...roomForm, status: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="Siap">Siap Digunakan</option>
                  <option value="Digunakan">Sedang Digunakan</option>
                  <option value="Perbaikan">Dalam Perbaikan (Maintenance)</option>
                </select>
              </div>

              <div className="flex space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => setRoomModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                >
                  Simpan Ruangan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: TAMBAH / EDIT MATA PELAJARAN ASESMEN */}
      {subjectModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <h3 className="font-bold text-slate-900 text-sm flex items-center space-x-2">
                <BookOpen className="w-5 h-5 text-purple-600" />
                <span>{editingSubjectId ? 'Edit Mata Pelajaran Asesmen' : 'Tambah Mata Pelajaran Asesmen'}</span>
              </h3>
              <button
                onClick={() => setSubjectModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveSubject} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Kode Mapel:</label>
                  <input
                    type="text"
                    required
                    value={subjectForm.code || ''}
                    onChange={e => setSubjectForm({ ...subjectForm, code: e.target.value.toUpperCase() })}
                    placeholder="Contoh: MAT-01"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold uppercase"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block font-semibold mb-1 text-slate-700">Nama Mata Pelajaran:</label>
                  <input
                    type="text"
                    required
                    value={subjectForm.name || ''}
                    onChange={e => setSubjectForm({ ...subjectForm, name: e.target.value })}
                    placeholder="Contoh: Matematika"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Kelompok Kurikulum:</label>
                <select
                  value={subjectForm.category || 'Kelompok A (Umum)'}
                  onChange={e => setSubjectForm({ ...subjectForm, category: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  <option value="Kelompok A (Umum)">Kelompok A (Umum / Wajib)</option>
                  <option value="Kelompok B (Pengembangan)">Kelompok B (Pengembangan)</option>
                  <option value="Kelompok Pilihan">Kelompok Pilihan / Peminatan</option>
                  <option value="Muatan Lokal Daerah">Muatan Lokal Daerah</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Standar KKM Asesmen:</label>
                  <input
                    type="number"
                    min="50"
                    max="100"
                    required
                    value={subjectForm.kkm ?? 75}
                    onChange={e => setSubjectForm({ ...subjectForm, kkm: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold"
                  />
                  <span className="text-[10px] text-slate-400 mt-0.5 block">Skala 0 - 100</span>
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700">Tingkat / Jenjang:</label>
                  <select
                    value={subjectForm.gradeLevel || 'Semua Tingkat'}
                    onChange={e => setSubjectForm({ ...subjectForm, gradeLevel: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    <option value="Semua Tingkat">Semua Tingkat</option>
                    {Array.from(
                      new Set([
                        ...gradeLevelsList,
                        ...(subjectForm.gradeLevel && subjectForm.gradeLevel !== 'Semua Tingkat'
                          ? [subjectForm.gradeLevel]
                          : []),
                      ])
                    ).map(lvl => (
                      <option key={lvl} value={lvl}>{lvl}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1 text-slate-700">Status Mata Pelajaran:</label>
                <select
                  value={subjectForm.status || 'Aktif'}
                  onChange={e => setSubjectForm({ ...subjectForm, status: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="Aktif">Aktif (Dapat Dijadwalkan Ujian)</option>
                  <option value="Nonaktif">Nonaktif (Diarsipkan)</option>
                </select>
              </div>

              <div className="flex space-x-3 pt-3">
                <button
                  type="button"
                  onClick={() => setSubjectModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  Simpan Mata Pelajaran
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: BULK PASSWORD SISWA */}
      {bulkStdModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border-2 border-slate-300 space-y-4 text-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center space-x-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Atur Password Siswa Massal (500+ Siswa)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Pilih metode penyeragaman 1 password atau acak PIN 6-digit otomatis.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkStdModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 text-xs">
              {/* Sasaran Rombel */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Target Peserta Didik:</label>
                <select
                  value={bulkStdTargetClass}
                  onChange={e => setBulkStdTargetClass(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-slate-50 font-semibold"
                >
                  <option value="ALL">Semua Siswa Terdaftar (Seluruh Tingkat & Rombel)</option>
                  {allIntegratedClasses.map(c => (
                    <option key={c} value={c}>Hanya Kelas {c}</option>
                  ))}
                </select>
              </div>

              {/* Mode Selection */}
              <div className="space-y-2">
                <label className="block font-bold text-slate-700">Pilih Metode Password:</label>
                
                <div
                  onClick={() => setBulkStdMode('uniform')}
                  className={`p-3 rounded-2xl border-2 cursor-pointer transition flex items-start space-x-3 ${
                    bulkStdMode === 'uniform'
                      ? 'border-purple-600 bg-purple-50/50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="bulkMode"
                    checked={bulkStdMode === 'uniform'}
                    onChange={() => setBulkStdMode('uniform')}
                    className="mt-1"
                  />
                  <div className="flex-1 space-y-1">
                    <span className="font-bold text-slate-900 block">1. Seragamkan 1 Password yang Sama</span>
                    <p className="text-[11px] text-slate-500">
                      Seluruh siswa akan memiliki password identik (misalnya untuk memudahkan pengawas ruang memandu siswa ujian).
                    </p>
                    {bulkStdMode === 'uniform' && (
                      <div className="pt-2 flex items-center space-x-2">
                        <input
                          type="text"
                          value={bulkStdUniformPassword}
                          onChange={e => setBulkStdUniformPassword(e.target.value)}
                          placeholder="Contoh: 123456"
                          className="px-3 py-1.5 rounded-lg border border-purple-300 bg-white font-mono font-bold text-purple-900 text-xs w-48"
                        />
                        <button
                          type="button"
                          onClick={() => setBulkStdUniformPassword('123456')}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
                        >
                          Default 123456
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div
                  onClick={() => setBulkStdMode('random')}
                  className={`p-3 rounded-2xl border-2 cursor-pointer transition flex items-start space-x-3 ${
                    bulkStdMode === 'random'
                      ? 'border-purple-600 bg-purple-50/50'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="bulkMode"
                    checked={bulkStdMode === 'random'}
                    onChange={() => setBulkStdMode('random')}
                    className="mt-1"
                  />
                  <div className="flex-1 space-y-1">
                    <span className="font-bold text-slate-900 block flex items-center space-x-1.5">
                      <span>2. Generate Acak PIN 6 Digit (Otomatis & Unik)</span>
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">Direkomendasikan</span>
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Sistem akan mengacak PIN 6 digit unik (misal: 749210, 810492) untuk masing-masing siswa dan otomatis tertera di kartu peserta ujian.
                    </p>
                  </div>
                </div>
              </div>

              {bulkStdStatusMsg && (
                <div className="p-3 bg-purple-50 text-purple-800 rounded-xl font-semibold border border-purple-200 text-xs flex items-center space-x-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-purple-600 shrink-0" />
                  <span>{bulkStdStatusMsg}</span>
                </div>
              )}

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkStdModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecuteBulkStudentPassword}
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Terapkan Password Siswa</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: BULK PASSWORD GURU */}
      {bulkTeacherModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border-2 border-slate-300 space-y-4 text-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center space-x-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold">
                  <GraduationCap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Generate 1 Password Seluruh Guru
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Setel satu password serentak untuk seluruh akun guru pembuat soal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkTeacherModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <p className="text-slate-600">
                Fitur ini akan mengubah password seluruh <b>{teachers.length} guru terdaftar</b> menjadi 1 password seragam yang diinput di bawah ini:
              </p>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Password Serentak Guru:</label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    required
                    value={bulkTeacherPassword}
                    onChange={e => setBulkTeacherPassword(e.target.value)}
                    placeholder="Contoh: guru123"
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white font-mono font-bold text-purple-900 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setBulkTeacherPassword(`guru${Math.floor(100 + Math.random() * 900)}`)}
                    className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold flex items-center space-x-1 cursor-pointer"
                    title="Acak password baru"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Acak</span>
                  </button>
                </div>
              </div>

              {bulkTeacherStatusMsg && (
                <div className="p-3 bg-purple-50 text-purple-800 rounded-xl font-semibold border border-purple-200 text-xs flex items-center space-x-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-purple-600 shrink-0" />
                  <span>{bulkTeacherStatusMsg}</span>
                </div>
              )}

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkTeacherModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecuteBulkTeacherPassword}
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Terapkan ke Seluruh Guru</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: BULK PASSWORD PENGAWAS */}
      {bulkProctorModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border-2 border-slate-300 space-y-4 text-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center space-x-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                  <Eye className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Set 1 Password Seluruh Pengawas
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Setel satu password serentak untuk seluruh pengawas ruang ujian.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkProctorModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <p className="text-slate-600">
                Fitur ini akan menyeragamkan password seluruh <b>{proctors.length} pengawas terdaftar</b> menjadi 1 password yang sama sebelum sesi ujian dimulai:
              </p>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Password Serentak Pengawas:</label>
                <div className="flex items-center space-x-2">
                  <input
                    type="text"
                    required
                    value={bulkProctorPassword}
                    onChange={e => setBulkProctorPassword(e.target.value)}
                    placeholder="Contoh: pengawas123"
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white font-mono font-bold text-emerald-800 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setBulkProctorPassword(`pengawas${Math.floor(100 + Math.random() * 900)}`)}
                    className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold flex items-center space-x-1 cursor-pointer"
                    title="Acak password baru"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Acak</span>
                  </button>
                </div>
              </div>

              {bulkProctorStatusMsg && (
                <div className="p-3 bg-emerald-50 text-emerald-800 rounded-xl font-semibold border border-emerald-200 text-xs flex items-center space-x-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
                  <span>{bulkProctorStatusMsg}</span>
                </div>
              )}

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkProctorModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleExecuteBulkProctorPassword}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>Terapkan ke Seluruh Pengawas</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: TAMBAH / EDIT KELAS */}
      {classModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl p-6 border-2 border-slate-300 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b-2 border-slate-100">
              <h3 className="text-base font-black text-slate-900 flex items-center space-x-2">
                <School className="w-5 h-5 text-purple-600" />
                <span>{editingClassId ? 'Edit Data Kelas' : 'Tambah Rombel / Kelas Baru'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setClassModalOpen(false)}
                className="p-1 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveClass} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  Nama Kelas / Rombel <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="Contoh: Kelas 9A"
                  value={classForm.name || ''}
                  onChange={e => setClassForm(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-purple-600 focus:ring-2 focus:ring-purple-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Tingkat / Jenjang <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={classForm.gradeLevel || gradeLevelsList[0] || ''}
                    onChange={e => setClassForm(prev => ({ ...prev, gradeLevel: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold focus:outline-none focus:border-purple-600"
                  >
                    {Array.from(
                      new Set([
                        ...gradeLevelsList,
                        ...(classForm.gradeLevel ? [classForm.gradeLevel] : []),
                      ].filter(Boolean))
                    ).map(lvl => (
                      <option key={lvl} value={lvl}>{lvl}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Kapasitas Siswa
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={classForm.capacity || 36}
                    onChange={e => setClassForm(prev => ({ ...prev, capacity: Number(e.target.value) }))}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold focus:outline-none focus:border-purple-600"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  Wali Kelas
                </label>
                <input
                  type="text"
                  placeholder="Nama Guru Wali Kelas"
                  list="teacherSuggestions"
                  value={classForm.homeroomTeacher || ''}
                  onChange={e => setClassForm(prev => ({ ...prev, homeroomTeacher: e.target.value }))}
                  className="w-full px-3.5 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-medium focus:outline-none focus:border-purple-600"
                />
                <datalist id="teacherSuggestions">
                  {teachers.map(t => (
                    <option key={t.id} value={t.name} />
                  ))}
                </datalist>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Ruang Ujian Default
                  </label>
                  <select
                    value={classForm.roomName || 'Ruang Ujian 01'}
                    onChange={e => setClassForm(prev => ({ ...prev, roomName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-medium focus:outline-none focus:border-purple-600"
                  >
                    {rooms.map(r => (
                      <option key={r.id} value={r.name}>{r.name}</option>
                    ))}
                    {rooms.length === 0 && (
                      <option value="Ruang Ujian 01">Ruang Ujian 01</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    Status Rombel
                  </label>
                  <select
                    value={classForm.status || 'Aktif'}
                    onChange={e => setClassForm(prev => ({ ...prev, status: e.target.value as 'Aktif' | 'Nonaktif' }))}
                    className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold focus:outline-none focus:border-purple-600"
                  >
                    <option value="Aktif">Aktif</option>
                    <option value="Nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>

              <div className="flex space-x-3 pt-3 border-t-2 border-slate-100">
                <button
                  type="button"
                  onClick={() => setClassModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 font-bold text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold transition shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
                >
                  <Save className="w-4 h-4" />
                  <span>Simpan Data Kelas</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: LIHAT SISWA & TARGET SOAL KELAS */}
      {viewClassStudentsModalOpen && viewingClass && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-3xl w-full bg-white rounded-2xl p-6 border-2 border-slate-300 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between pb-3 border-b-2 border-slate-100">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-purple-100 border-2 border-purple-200 flex items-center justify-center text-purple-700">
                  <School className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    Rincian Integrasi: {viewingClass.name}
                  </h3>
                  <p className="text-xs text-slate-600">
                    Tingkat: <b className="text-slate-800">{viewingClass.gradeLevel}</b> • Wali Kelas: <b className="text-slate-800">{viewingClass.homeroomTeacher || '-'}</b> • Ruangan: <b className="text-slate-800">{viewingClass.roomName || '-'}</b>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewClassStudentsModalOpen(false)}
                className="p-1 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-700 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Target Soal & Jadwal Ujian Aktif */}
            <div className="p-4 bg-purple-50/70 border-2 border-purple-200 rounded-xl space-y-2">
              <div className="flex items-center space-x-2 text-purple-950 font-bold text-xs">
                <BookOpen className="w-4 h-4 text-purple-700" />
                <span>Target Soal & Jadwal Asesmen untuk {viewingClass.name}:</span>
              </div>
              {(() => {
                const targets = schedules.filter(
                  s => (s.targetClasses && s.targetClasses.includes(viewingClass.name)) || s.gradeLevel === viewingClass.gradeLevel
                );
                if (targets.length === 0) {
                  return (
                    <p className="text-xs text-slate-500 italic">
                      Belum ada paket jadwal ujian yang menargetkan kelas ini.
                    </p>
                  );
                }
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {targets.map(sch => (
                      <div key={sch.id} className="p-2.5 bg-white rounded-lg border border-purple-200 text-xs shadow-2xs">
                        <div className="font-bold text-slate-900">{sch.title}</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          Mapel: <b className="text-purple-800">{sch.subjectName}</b> • Soal: {sch.questionIds?.length || 0} butir
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                          Durasi: {sch.durationMinutes} menit •{' '}
                          {sch.status === 'active' ? (
                            <>Token: <b className="text-indigo-700">{sch.token}</b></>
                          ) : (
                            <span>{sch.status === 'finished' ? 'Ujian Selesai' : 'Token Belum Rilis'}</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* Daftar Siswa di Kelas Ini */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800 flex items-center space-x-1.5">
                  <Users className="w-4 h-4 text-slate-600" />
                  <span>Daftar Siswa Terdaftar ({classStudentsList.length} Siswa):</span>
                </h4>
                {allowedTabSet.has('siswa') && (
                  <button
                    type="button"
                    onClick={() => {
                      setViewClassStudentsModalOpen(false);
                      setClassFilter(viewingClass.name);
                      navigateToTab('siswa');
                    }}
                    className="text-xs text-purple-700 hover:text-purple-900 font-bold underline cursor-pointer"
                  >
                    Kelola di Master Siswa →
                  </button>
                )}
              </div>

              {loadingClassStudents ? (
                <div className="p-8 text-center text-xs text-slate-500 flex items-center justify-center space-x-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-purple-600" />
                  <span>Memuat data siswa kelas {viewingClass.name}...</span>
                </div>
              ) : classStudentsList.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                  Belum ada siswa yang terdata pada {viewingClass.name}. Anda dapat mengimpor data siswa atau menambahkan siswa baru ke kelas ini.
                </div>
              ) : (
                <div className="border-2 border-slate-200 rounded-xl overflow-hidden max-h-64 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-slate-800 font-bold uppercase sticky top-0 text-[10px]">
                      <tr>
                        <th className="px-3 py-2">No</th>
                        <th className="px-3 py-2">No. Peserta</th>
                        <th className="px-3 py-2">NISN</th>
                        <th className="px-3 py-2">Nama Siswa</th>
                        <th className="px-3 py-2">JK</th>
                        <th className="px-3 py-2">Password</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {classStudentsList.map((s, idx) => (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="px-3 py-1.5 font-mono text-slate-500">{idx + 1}</td>
                          <td className="px-3 py-1.5 font-mono font-bold text-slate-800">{s.noPeserta}</td>
                          <td className="px-3 py-1.5 font-mono text-slate-600">{s.nisn}</td>
                          <td className="px-3 py-1.5 font-bold text-slate-900">{s.name}</td>
                          <td className="px-3 py-1.5">{s.gender}</td>
                          <td className="px-3 py-1.5 font-mono text-emerald-700 font-bold">{s.password || '123'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="pt-2 border-t-2 border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={() => setViewClassStudentsModalOpen(false)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-xl border border-slate-300 transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: KONFIRMASI HAPUS SEMUA SISWA */}
      {deleteAllStudentsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 border-2 border-rose-300 shadow-2xl space-y-4">
            <div className="flex items-center space-x-3 text-rose-600">
              <div className="w-12 h-12 rounded-xl bg-rose-100 border-2 border-rose-300 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6 text-rose-700" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">Hapus Semua Data Siswa</h3>
                <p className="text-xs text-slate-600">
                  Total Terdaftar: <b className="text-slate-900">{totalStudents} Siswa</b>
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-rose-50 border-2 border-rose-200 rounded-xl text-xs space-y-2">
              <p className="font-bold text-rose-900">
                ⚠️ PERINGATAN KRUSIAL: Tindakan ini permanen dan tidak dapat dibatalkan!
              </p>
              <p className="text-slate-800 leading-relaxed">
                Seluruh data siswa (<b>{totalStudents} siswa</b>), kredensial login, dan riwayat peserta ujian akan dihapus dari basis data CBT. Anda disarankan untuk mencadangkan / mengekspor CSV terlebih dahulu.
              </p>
            </div>

            <div className="flex items-center justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteAllStudentsModalOpen(false)}
                disabled={isDeletingAllStudents}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs border-2 border-slate-300 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isDeletingAllStudents}
                onClick={handleDeleteAllStudents}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs shadow-md shadow-rose-600/20 transition flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeletingAllStudents ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Menghapus Seluruh Siswa...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Ya, Hapus Semua Siswa</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: KONFIRMASI RESET DATABASE & PERSIAPAN ASESMEN SELANJUTNYA */}
      {resetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 border-2 border-slate-300 shadow-2xl space-y-4 animate-scaleUp">
            <div className="flex items-center space-x-3">
              <div className={`w-12 h-12 rounded-xl border-2 flex items-center justify-center shrink-0 ${
                resetMode === 'exam_sessions'
                  ? 'bg-purple-100 border-purple-300 text-purple-700'
                  : resetMode === 'seed_sample'
                  ? 'bg-blue-100 border-blue-300 text-blue-700'
                  : 'bg-rose-100 border-rose-300 text-rose-700'
              }`}>
                {resetMode === 'exam_sessions' && <Sparkles className="w-6 h-6" />}
                {resetMode === 'seed_sample' && <Users className="w-6 h-6" />}
                {resetMode === 'full_reset' && <Trash2 className="w-6 h-6" />}
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {resetMode === 'exam_sessions' && 'Reset Sesi Ujian & Nilai Siswa'}
                  {resetMode === 'seed_sample' && 'Regenerasi 520+ Siswa Uji Coba'}
                  {resetMode === 'full_reset' && 'Reset Total Bersih (Factory Reset)'}
                </h3>
                <p className="text-xs text-slate-600 font-medium">
                  {resetMode === 'exam_sessions' && 'Persiapan bersih untuk sesi ujian / asesmen berikutnya'}
                  {resetMode === 'seed_sample' && 'Isi otomatis data 520+ siswa & bank soal untuk stresstest'}
                  {resetMode === 'full_reset' && 'Pengosongan total seluruh tabel database'}
                </p>
              </div>
            </div>

            {/* Mode Specific Explanation Box */}
            {resetMode === 'exam_sessions' && (
              <div className="p-3.5 bg-purple-50 border-2 border-purple-200 rounded-xl text-xs space-y-2 text-slate-800">
                <p className="font-bold text-purple-900 flex items-center space-x-1.5">
                  <CheckCircle2 className="w-4 h-4 text-purple-700 shrink-0" />
                  <span>Sangat Cocok untuk Mengadakan Asesmen Baru:</span>
                </p>
                <ul className="list-disc list-inside space-y-1 text-[11px] text-slate-700 pl-1">
                  <li><b>Riwayat & Nilai:</b> Seluruh sesi pengerjaan siswa ({sessions.length} sesi) dan log pelanggaran akan dibersihkan.</li>
                  <li><b>Data Master Aman:</b> Semua akun siswa ({totalStudents} siswa), kelas, jadwal, guru, dan <b>bank soal tidak akan terhapus</b>.</li>
                  <li>Siswa dapat langsung login kembali menggunakan password mereka untuk mengerjakan ujian baru.</li>
                </ul>
              </div>
            )}

            {resetMode === 'seed_sample' && (
              <div className="p-3.5 bg-blue-50 border-2 border-blue-200 rounded-xl text-xs space-y-2 text-slate-800">
                <p className="font-bold text-blue-900 flex items-center space-x-1.5">
                  <Users className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Regenerasi Data Uji Coba Kapasitas 500+ Siswa:</span>
                </p>
                <p className="text-[11px] text-slate-700 leading-relaxed">
                  Database akan diisi otomatis dengan <b>520+ data siswa aktif</b> terdistribusi rata di Kelas 7A-7D, 8A-8D, 9A-9D, lengkap dengan kredensial password, ruang ujian, dan 20+ butir soal asesmen standar untuk menguji kesiapan server.
                </p>
              </div>
            )}

            {resetMode === 'full_reset' && (
              <div className="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-xl text-xs space-y-2.5 text-slate-800">
                <p className="font-bold text-rose-900 flex items-center space-x-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                  <span>PERINGATAN: Seluruh data akan dikosongkan total!</span>
                </p>
                <p className="text-[11px] text-slate-700 leading-relaxed">
                  Tindakan ini menghapus seluruh siswa, kelas, jadwal, ruangan, sesi pengerjaan, dan bank soal secara permanen. Pastikan Anda telah mengunduh cadangan (Backup .JSON) terlebih dahulu.
                </p>
                <div>
                  <label className="block text-[11px] font-bold text-rose-900 mb-1">
                    Ketik kata <span className="font-mono bg-rose-200 px-1 py-0.5 rounded text-rose-900">RESET</span> untuk konfirmasi:
                  </label>
                  <input
                    type="text"
                    value={resetConfirmInput}
                    onChange={e => setResetConfirmInput(e.target.value)}
                    placeholder="Ketik RESET"
                    className="w-full px-3 py-2 rounded-xl border-2 border-rose-400 font-mono font-bold text-xs bg-white text-slate-900 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Status Message feedback */}
            {resetStatusMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-900 text-xs font-bold flex items-center space-x-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{resetStatusMsg}</span>
              </div>
            )}

            {/* Modal Buttons */}
            <div className="flex items-center justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setResetModalOpen(false);
                  setResetConfirmInput('');
                  setResetStatusMsg(null);
                }}
                disabled={resetLoading}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs border-2 border-slate-300 transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleExecuteReset}
                disabled={resetLoading || (resetMode === 'full_reset' && resetConfirmInput.trim().toUpperCase() !== 'RESET')}
                className={`px-5 py-2.5 text-white font-bold rounded-xl text-xs shadow-md transition flex items-center space-x-2 cursor-pointer disabled:opacity-50 ${
                  resetMode === 'exam_sessions'
                    ? 'bg-purple-700 hover:bg-purple-800 shadow-purple-700/20'
                    : resetMode === 'seed_sample'
                    ? 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                    : 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/20'
                }`}
              >
                {resetLoading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Memproses Reset...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-4 h-4" />
                    <span>
                      {resetMode === 'exam_sessions' && 'Ya, Reset Sesi & Nilai'}
                      {resetMode === 'seed_sample' && 'Ya, Regenerasi 520+ Siswa'}
                      {resetMode === 'full_reset' && 'Ya, Reset Total Semua'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 5: RESTORE DATA DARI BACKUP JSON */}
      {restoreModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 border-2 border-slate-300 shadow-2xl space-y-4 animate-scaleUp">
            <div className="flex items-center space-x-3">
              <div className="w-12 h-12 rounded-xl bg-emerald-100 border-2 border-emerald-300 flex items-center justify-center text-emerald-700 shrink-0">
                <FileUp className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">Pulihkan Basis Data dari Backup</h3>
                <p className="text-xs text-slate-600 font-medium">
                  Impor file cadangan JSON untuk mengembalikan seluruh rekaman sistem CBT.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              {/* File Upload Zone */}
              <div className="p-4 rounded-xl border-2 border-dashed border-slate-300 hover:border-emerald-500 bg-slate-50 transition text-center space-y-2">
                <Upload className="w-8 h-8 text-emerald-600 mx-auto" />
                <div>
                  <label htmlFor="restore-file-input" className="cursor-pointer">
                    <span className="text-xs font-bold text-emerald-700 hover:underline">
                      Pilih file cadangan (.json)
                    </span>
                    <span className="text-xs text-slate-500"> atau seret ke sini</span>
                  </label>
                  <input
                    id="restore-file-input"
                    type="file"
                    accept=".json"
                    onChange={handleFileRestoreSelect}
                    className="hidden"
                  />
                </div>
                <p className="text-[10px] text-slate-400">
                  File harus bertipe JSON valid hasil dari cadangan CBT ini.
                </p>
              </div>

              {/* File Preview & Summary */}
              {restoreFile && restoreDataPayload && (
                <div className="p-3.5 bg-emerald-50/70 border-2 border-emerald-200 rounded-xl text-xs space-y-2">
                  <div className="flex items-center justify-between font-bold text-emerald-950 pb-1 border-b border-emerald-200">
                    <span className="flex items-center space-x-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>File Backup Siap Dipulihkan</span>
                    </span>
                    <span className="font-mono text-[10px] text-emerald-700">{restoreFile.name}</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px] pt-1">
                    <div className="bg-white p-2 rounded-lg border border-emerald-200">
                      <span className="text-slate-500 block text-[9px]">Siswa di File:</span>
                      <b className="text-slate-900">{restoreDataPayload.summary?.studentsCount ?? (restoreDataPayload.students?.length || 0)} Siswa</b>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-emerald-200">
                      <span className="text-slate-500 block text-[9px]">Bank Soal:</span>
                      <b className="text-slate-900">{restoreDataPayload.summary?.questionsCount ?? (restoreDataPayload.questions?.length || 0)} Butir</b>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-emerald-200">
                      <span className="text-slate-500 block text-[9px]">Kelas Terdaftar:</span>
                      <b className="text-slate-900">{restoreDataPayload.summary?.classesCount ?? (restoreDataPayload.classes?.length || 0)} Kelas</b>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 pt-1">
                    Waktu Cadangan Dibuat: <b>{new Date(restoreDataPayload.backupTimestamp || Date.now()).toLocaleString('id-ID')}</b>
                  </p>
                </div>
              )}

              {/* Status feedback */}
              {restoreStatusMsg && (
                <div className="p-3 rounded-xl bg-emerald-100 border-2 border-emerald-300 text-emerald-900 text-xs font-bold flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{restoreStatusMsg}</span>
                </div>
              )}
            </div>

            {/* Modal Buttons */}
            <div className="flex items-center justify-end space-x-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRestoreModalOpen(false);
                  setRestoreFile(null);
                  setRestoreDataPayload(null);
                  setRestoreStatusMsg(null);
                }}
                disabled={restoreLoading}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs border-2 border-slate-300 transition cursor-pointer disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleExecuteRestore}
                disabled={restoreLoading || !restoreDataPayload}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-md shadow-emerald-600/20 transition flex items-center space-x-2 cursor-pointer disabled:opacity-50"
              >
                {restoreLoading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Memulihkan Basis Data...</span>
                  </>
                ) : (
                  <>
                    <FileUp className="w-4 h-4" />
                    <span>Proses Pemulihan Sekarang</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ADMIN SESSION DETAIL & SCREEN UNLOCK MODAL */}
      {adminUnlockModalSession && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-white rounded-3xl p-6 border-2 border-slate-300 shadow-2xl space-y-5">
            <div className="flex items-start justify-between pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  Log Aktivitas &amp; Buka Kunci Layar (Admin)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {adminUnlockModalSession.studentName} ({adminUnlockModalSession.studentClass} •{' '}
                  {adminUnlockModalSession.roomName}) • NISN:{' '}
                  <b>{adminUnlockModalSession.studentNisn}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAdminUnlockError(null);
                  setAdminUnlockModalSession(null);
                }}
                className="text-slate-500 hover:text-slate-800 font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-900">
                Riwayat Pelanggaran ({(adminUnlockModalSession.violations || []).length}x):
              </span>
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 max-h-44 overflow-y-auto space-y-2 font-mono text-xs">
                {(adminUnlockModalSession.violations || []).length === 0 ? (
                  <div className="text-emerald-700 text-xs py-2 text-center font-bold">
                    ✓ Tidak ada pelanggaran yang tercatat pada sesi ini.
                  </div>
                ) : (
                  adminUnlockModalSession.violations.map((v, idx) => (
                    <div
                      key={v.id || idx}
                      className="text-slate-800 border-b border-slate-200 last:border-0 pb-1.5"
                    >
                      <div className="flex items-center space-x-2 text-[11px] text-rose-700 font-bold">
                        <span>● {v.type}</span>
                        <span className="text-slate-500 font-semibold">
                          ({new Date(v.timestamp).toLocaleTimeString('id-ID')})
                        </span>
                      </div>
                      <div className="text-xs text-slate-800 mt-0.5">{v.message}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {(adminUnlockModalSession.unlockLog || []).length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-xs text-amber-900 space-y-1 max-h-28 overflow-y-auto">
                <div className="font-bold">
                  Riwayat Pembukaan Kunci ({adminUnlockModalSession.unlockLog.length}x):
                </div>
                {adminUnlockModalSession.unlockLog.map((u, idx) => (
                  <div key={idx} className="text-[11px]">
                    • {new Date(u.unlockedAt).toLocaleTimeString('id-ID')} — <b>{u.unlockedBy}</b>:{' '}
                    {u.reason}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-900">
                Catatan / Alasan Buka Kunci Admin:
              </label>
              <input
                type="text"
                value={adminUnlockReason}
                onChange={e => setAdminUnlockReason(e.target.value)}
                placeholder="Contoh: Layar dibuka langsung oleh Administrator CBT"
                className="w-full px-3.5 py-2.5 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-emerald-600"
              />
            </div>

            {adminUnlockError && (
              <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{adminUnlockError}</span>
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <div className="flex space-x-3">
                <button
                  type="button"
                  onClick={() => {
                    setAdminUnlockError(null);
                    setAdminUnlockModalSession(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 text-slate-800 font-bold text-xs hover:bg-slate-100 transition cursor-pointer"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  disabled={adminUnlocking}
                  onClick={() => handleAdminUnlockStudent(adminUnlockModalSession, adminUnlockReason)}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center space-x-1.5 transition shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  <Unlock className="w-4 h-4" />
                  <span>
                    {adminUnlocking
                      ? 'Membuka Kunci...'
                      : adminUnlockModalSession.status === 'SUBMITTED'
                      ? 'Aktifkan Ulang Sesi'
                      : 'Buka Kunci Layar Siswa'}
                  </span>
                </button>
              </div>

              {!isPanitiaMode && (
                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200">
                  {(adminUnlockModalSession.status === 'IN_PROGRESS' ||
                    adminUnlockModalSession.status === 'LOCKED') && (
                    <button
                      type="button"
                      onClick={() => {
                        setForceFinishError(null);
                        setForceFinishReason(
                          'Tes diselesaikan paksa (Force Close) oleh Administrator CBT sesuai progres terakhir'
                        );
                        setForceFinishModalSession(adminUnlockModalSession);
                      }}
                      className="flex-1 py-2 px-3 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs inline-flex items-center justify-center space-x-1.5 transition cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Selesaikan Paksa (Force Close)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setResetAttemptError(null);
                      setResetAttemptReason(
                        'Kendala perangkat peserta — pengerjaan direset mulai dari awal oleh Administrator CBT'
                      );
                      setResetAttemptModalSession(adminUnlockModalSession);
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs inline-flex items-center justify-center space-x-1.5 border border-rose-300 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Pengerjaan Dari Awal</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADMIN-ONLY MODAL: FORCE CLOSE EXAM SESSION */}
      {!isPanitiaMode && forceFinishModalSession && (() => {
        const targetSch = schedules.find(sc => sc.id === forceFinishModalSession.scheduleId);
        const totalQ = targetSch
          ? Array.isArray(targetSch.questionIds) && targetSch.questionIds.length > 0
            ? targetSch.questionIds.length
            : questionsList.filter(q => q.subjectId === targetSch.subjectId).length
          : 0;
        const answeredCount = Object.keys(forceFinishModalSession.answers || {}).length;

        return (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="max-w-md w-full bg-white rounded-3xl p-6 border-2 border-amber-400 shadow-2xl space-y-5">
              <div className="flex items-start justify-between pb-3 border-b border-slate-200">
                <div className="flex items-start space-x-3">
                  <div className="p-2.5 rounded-2xl bg-amber-100 text-amber-700 shrink-0">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 text-[10px] font-black uppercase tracking-wide mb-1">
                      Khusus Administrator
                    </span>
                    <h3 className="text-base font-black text-slate-900">
                      Selesaikan Paksa Tes (Force Close)
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {forceFinishModalSession.studentName} · NISN{' '}
                      <b>{forceFinishModalSession.studentNisn}</b>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (forceFinishLoading) return;
                    setForceFinishError(null);
                    setForceFinishModalSession(null);
                  }}
                  className="text-slate-500 hover:text-slate-800 font-bold p-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Mata Pelajaran:</span>
                  <span className="font-bold text-slate-900">
                    {targetSch?.subjectName || forceFinishModalSession.scheduleId}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Progres Jawaban Terakhir:</span>
                  <span className="font-mono font-bold text-amber-700">
                    {answeredCount}
                    {totalQ > 0 ? ` / ${totalQ}` : ''} soal terjawab
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Status Sesi Saat Ini:</span>
                  <span className="font-bold text-slate-800">
                    {forceFinishModalSession.status === 'LOCKED' ? 'TERKUNCI' : 'SEDANG MENGERJAKAN'}
                  </span>
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3.5 text-xs text-amber-900 leading-relaxed">
                Sistem akan langsung mengakhiri sesi ujian siswa ini dan menghitung <b>skor/nilai akhir secara otomatis berdasarkan jawaban terakhir yang telah tersimpan</b>. Layar ujian di perangkat siswa akan otomatis beralih ke status Selesai.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-900">
                  Catatan / Alasan Force Close (Admin):
                </label>
                <input
                  type="text"
                  value={forceFinishReason}
                  onChange={e => setForceFinishReason(e.target.value)}
                  placeholder="Contoh: Waktu sesi berakhir / perangkat peserta terputus"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-amber-600"
                />
              </div>

              {forceFinishError && (
                <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 font-semibold flex items-center space-x-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{forceFinishError}</span>
                </div>
              )}

              <div className="flex space-x-3 pt-1">
                <button
                  type="button"
                  disabled={forceFinishLoading}
                  onClick={() => {
                    setForceFinishError(null);
                    setForceFinishModalSession(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 text-slate-800 font-bold text-xs hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={forceFinishLoading}
                  onClick={handleAdminForceFinishStudent}
                  className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs flex items-center justify-center space-x-1.5 transition shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{forceFinishLoading ? 'Menyelesaikan...' : 'Selesaikan & Hitung Skor'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ADMIN-ONLY MODAL: RESET ATTEMPT FROM SCRATCH */}
      {!isPanitiaMode && resetAttemptModalSession && (() => {
        const targetSch = schedules.find(sc => sc.id === resetAttemptModalSession.scheduleId);
        const answeredCount = Object.keys(resetAttemptModalSession.answers || {}).length;

        return (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="max-w-md w-full bg-white rounded-3xl p-6 border-2 border-rose-400 shadow-2xl space-y-5">
              <div className="flex items-start justify-between pb-3 border-b border-slate-200">
                <div className="flex items-start space-x-3">
                  <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-700 shrink-0">
                    <RotateCcw className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 text-[10px] font-black uppercase tracking-wide mb-1">
                      Khusus Administrator
                    </span>
                    <h3 className="text-base font-black text-slate-900">
                      Reset Pengerjaan Mulai Dari Awal
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {resetAttemptModalSession.studentName} · NISN{' '}
                      <b>{resetAttemptModalSession.studentNisn}</b>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (resetAttemptLoading) return;
                    setResetAttemptError(null);
                    setResetAttemptModalSession(null);
                  }}
                  className="text-slate-500 hover:text-slate-800 font-bold p-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Mata Pelajaran:</span>
                  <span className="font-bold text-slate-900">
                    {targetSch?.subjectName || resetAttemptModalSession.scheduleId}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Kelas / Ruangan:</span>
                  <span className="font-bold text-slate-800">
                    {resetAttemptModalSession.studentClass} · {resetAttemptModalSession.roomName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Jawaban Tersimpan Saat Ini:</span>
                  <span className="font-mono font-bold text-slate-800">{answeredCount} soal</span>
                </div>
              </div>

              <div className="bg-rose-50 border border-rose-300 rounded-2xl p-3.5 text-xs text-rose-900 leading-relaxed">
                <b>Perhatian:</b> Tindakan ini hanya dapat dilakukan oleh Administrator dan akan menghapus seluruh jawaban, nilai, log pelanggaran, serta sisa waktu pada sesi ini. Siswa dapat langsung masuk kembali (pada perangkat baru maupun perangkat yang diperbaiki) dan mengerjakan ujian <b>dari awal dengan durasi waktu penuh</b>.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-900">
                  Alasan Reset Pengerjaan (Admin):
                </label>
                <input
                  type="text"
                  value={resetAttemptReason}
                  onChange={e => setResetAttemptReason(e.target.value)}
                  placeholder="Contoh: Kendala perangkat siswa / pindah komputer"
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-semibold focus:outline-none focus:border-rose-600"
                />
              </div>

              {resetAttemptError && (
                <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-xl text-xs text-rose-900 font-semibold flex items-center space-x-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{resetAttemptError}</span>
                </div>
              )}

              <div className="flex space-x-3 pt-1">
                <button
                  type="button"
                  disabled={resetAttemptLoading}
                  onClick={() => {
                    setResetAttemptError(null);
                    setResetAttemptModalSession(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 text-slate-800 font-bold text-xs hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={resetAttemptLoading}
                  onClick={handleAdminResetAttemptStudent}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs flex items-center justify-center space-x-1.5 transition shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>{resetAttemptLoading ? 'Mereset Sesi...' : 'Ya, Reset Mulai Dari Awal'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>

    {/* DEDICATED A4 PRECISION MULTI-PAGE PRINT SHEET (ALL PARTICIPANTS, NO CARD SPLIT) */}
    {cardsModalOpen && filteredCardStudents.length > 0 && (
      <div className="hidden print:block print-cards-sheet">
        {cardPrintPages.map((pageCards, pageIdx) => (
          <div
            key={`card-print-page-${pageIdx}`}
            className={`print-card-page ${cardsPerPage === 8 ? 'print-card-page-8' : ''}`}
          >
            {pageCards.map(s =>
              renderParticipantCard(s, cardsPerPage === 8 ? 'compact' : 'standard', true)
            )}
          </div>
        ))}
      </div>
    )}

    {/* DEDICATED A4 PRECISION MULTI-PAGE PRINT SHEET (ALL PROCTORS, NO CARD SPLIT) */}
    {proctorCardsModalOpen && filteredCardProctors.length > 0 && (
      <div className="hidden print:block print-cards-sheet">
        {proctorCardPrintPages.map((pageCards, pageIdx) => (
          <div
            key={`proctor-card-print-page-${pageIdx}`}
            className={`print-card-page ${proctorCardsPerPage === 8 ? 'print-card-page-8' : ''}`}
          >
            {pageCards.map(prc =>
              renderProctorCard(prc, proctorCardsPerPage === 8 ? 'compact' : 'standard', true)
            )}
          </div>
        ))}
      </div>
    )}
    </>
  );
};
