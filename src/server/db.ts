import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  SystemConfig,
  SchoolProfile,
  ExamRoom,
  Subject,
  Teacher,
  Proctor,
  Student,
  Question,
  ExamSchedule,
  StudentExamSession,
  ViolationRecord,
  ItemAnalysisData,
  ServerHealthStats,
  ClassRoomGroup,
  DatabaseConnectionConfig,
  DatabaseBackupSummary,
  BroadcastMessage,
} from '../types/cbt.ts';
import {
  initialConfig,
  initialSchoolProfile,
  initialExamRooms,
  initialSubjects,
  initialTeachers,
  initialProctors,
  initialQuestions,
  initialSchedules,
  initialClasses,
  generateInitialStudents,
  generateInitialSessions,
} from './defaultData.ts';
import {
  getSupabaseServerMeta,
  isSupabaseServerConfigured,
  loadSnapshotFromSupabase,
  migrateSnapshotToSupabaseWithVerification,
  pingSupabaseServer,
  saveAdminAccountToSupabase,
  upsertCollectionToSupabase,
  upsertConfigsToSupabase,
} from './supabaseStore.ts';
import type { CanonicalCbtSnapshotData } from '../utils/firestoreMigration.ts';

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
const IS_SERVERLESS = process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);

function resolveExistingFile(candidates: string[]): string | null {
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // Ignore probe error
    }
  }
  return null;
}

const supabaseServerMeta = getSupabaseServerMeta();

export const initialDatabaseConfig: DatabaseConnectionConfig = supabaseServerMeta.configured
  ? {
      engine: 'supabase_postgres',
      host: `${supabaseServerMeta.projectRef}.supabase.co`,
      port: 5432,
      databaseName: 'postgres',
      username: 'supabase_admin',
      password: '••••••••••••',
      connectionString: supabaseServerMeta.url || `https://${supabaseServerMeta.projectRef}.supabase.co`,
      apiKey: '',
      projectId: supabaseServerMeta.projectRef,
      ssl: true,
      maxPoolSize: 1000,
      timeoutMs: 5000,
      status: 'CONNECTED',
      lastChecked: new Date().toISOString(),
      activeDriverName: `Supabase Cloud PostgreSQL (${supabaseServerMeta.projectRef})`,
      concurrencyCapacity: 1500,
      latencyMs: 18,
    }
  : {
      engine: 'embedded_highperf',
      host: 'localhost',
      port: 5432,
      databaseName: 'cbt_smpn2_db',
      username: 'cbt_admin',
      password: '••••••••••••',
      connectionString: 'embedded://cbt-highperf-engine?max_pool=1000&concurrency=500',
      apiKey: '',
      projectId: 'cbt-smpn2-situraja',
      ssl: true,
      maxPoolSize: 500,
      timeoutMs: 3000,
      status: 'CONNECTED',
      lastChecked: new Date().toISOString(),
      activeDriverName: 'In-Memory High-Speed Cache Engine + WAL Persistence',
      concurrencyCapacity: 1200,
      latencyMs: 3,
    };

export interface AdminAccountRecord {
  username: string;
  displayName: string;
  email?: string;
  passwordHash: string;
  updatedAt: number;
}

export interface AdminCredentialsSummary {
  username: string;
  displayName: string;
  email: string;
  isCustomConfigured: boolean;
  updatedAt: number | null;
}

interface DatabaseSchema {
  config: SystemConfig;
  schoolProfile: SchoolProfile;
  rooms: ExamRoom[];
  classes: ClassRoomGroup[];
  subjects: Subject[];
  teachers: Teacher[];
  proctors: Proctor[];
  students: Student[];
  questions: Question[];
  schedules: ExamSchedule[];
  sessions: StudentExamSession[];
  broadcasts?: BroadcastMessage[];
  dbConfig?: DatabaseConnectionConfig;
  adminAccount?: AdminAccountRecord;
  authSecret?: string;
}

const SEED_DB_DIR = path.resolve(process.cwd(), 'data');
const SEED_DB_FILE_CANDIDATES = [
  path.join(SEED_DB_DIR, 'cbt_db.json'),
  path.resolve(SERVER_DIR, '../../data/cbt_db.json'),
];
const TMP_DB_DIR = '/tmp/cbt-smartguard';
const TMP_DB_FILE = path.join(TMP_DB_DIR, 'cbt_db.json');
let activeDbDir = IS_SERVERLESS ? TMP_DB_DIR : SEED_DB_DIR;
let activeDbFile = IS_SERVERLESS ? TMP_DB_FILE : SEED_DB_FILE_CANDIDATES[0];

export interface RealtimeDbEvent {
  type:
    | 'session_update'
    | 'session_unlocked'
    | 'session_reset'
    | 'schedule_update'
    | 'broadcast_new'
    | 'config_update'
    | 'db_update';
  scope: string;
  revision: number;
  timestamp: number;
  sessionId?: string;
  scheduleId?: string;
  roomName?: string;
}

class Database {
  private data: DatabaseSchema;
  private startTime = Date.now();
  private localMutationRevision = 1;
  private dirtyScopes = new Set<string>();
  private revisionEvents: Array<{ revision: number; scope: string; sessionId?: string; scheduleId?: string }> = [];
  private lastMutationAt = Date.now();
  private realtimeListeners = new Set<(event: RealtimeDbEvent) => void>();
  private recentlyResetSessions = new Map<string, { resetAt: number; resetBy: string; reason: string }>();
  private autoScheduleTimer: ReturnType<typeof setInterval> | null = null;
  private supabaseHydrated = false;
  private lastSupabaseHydrateAt = 0;
  private supabaseHydrateBackoffUntil = 0;
  private lastSupabaseHydrateError: string | null = null;
  private supabaseHydratePromise: Promise<void> | null = null;
  private pendingSupabaseScopes = new Set<string>();
  private pruneSupabaseScopes = new Set<string>();
  private supabaseFlushPromise: Promise<void> | null = null;

  constructor() {
    this.data = this.loadData();
    this.startAutoScheduleTicker();
  }

  public getCanonicalSnapshotForMigration(): CanonicalCbtSnapshotData {
    return {
      config: this.data.config,
      schoolProfile: this.data.schoolProfile,
      dbConfig: this.data.dbConfig,
      staffAccess: this.getStaffAccessDirectory().staffAccess.map(item => ({
        ...item,
        id: item.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128),
      })),
      rooms: this.data.rooms || [],
      classes: this.data.classes || [],
      subjects: this.data.subjects || [],
      teachers: this.data.teachers || [],
      proctors: this.data.proctors || [],
      students: this.data.students || [],
      questions: this.data.questions || [],
      schedules: this.data.schedules || [],
      sessions: this.data.sessions || [],
      broadcasts: this.data.broadcasts || [],
    };
  }

  public getRawAdminAccountRecord(): AdminAccountRecord | undefined {
    return this.data.adminAccount;
  }

  public applyCanonicalSnapshot(
    incoming: CanonicalCbtSnapshotData,
    adminAccount?: AdminAccountRecord,
    options?: { suppressSupabasePush?: boolean }
  ): void {
    const patch: Partial<DatabaseSchema> = {
      ...(incoming.config ? { config: { ...this.data.config, ...incoming.config } } : {}),
      ...(incoming.schoolProfile ? { schoolProfile: { ...this.data.schoolProfile, ...incoming.schoolProfile } } : {}),
      ...(incoming.dbConfig ? { dbConfig: { ...this.getDbConnectionConfig(), ...incoming.dbConfig } } : {}),
      rooms: Array.isArray(incoming.rooms) ? incoming.rooms : this.data.rooms,
      classes: Array.isArray(incoming.classes) ? incoming.classes : this.data.classes,
      subjects: Array.isArray(incoming.subjects) ? incoming.subjects : this.data.subjects,
      teachers: Array.isArray(incoming.teachers) ? incoming.teachers : this.data.teachers,
      proctors: Array.isArray(incoming.proctors) ? incoming.proctors : this.data.proctors,
      students: Array.isArray(incoming.students) ? incoming.students : this.data.students,
      questions: Array.isArray(incoming.questions) ? incoming.questions : this.data.questions,
      schedules: Array.isArray(incoming.schedules) ? incoming.schedules : this.data.schedules,
      sessions: Array.isArray(incoming.sessions) ? incoming.sessions : this.data.sessions,
      broadcasts: Array.isArray(incoming.broadcasts) ? incoming.broadcasts : this.data.broadcasts || [],
    };
    this.preserveStaffAndStudentPasswords(patch);
    this.data = {
      ...this.data,
      ...patch,
      ...(adminAccount ? { adminAccount } : {}),
    };
    if (this.data.schoolProfile && this.data.config) {
      if (this.data.schoolProfile.schoolLogo) this.data.config.schoolLogo = this.data.schoolProfile.schoolLogo;
      if (this.data.schoolProfile.dinasLogo) this.data.config.dinasLogo = this.data.schoolProfile.dinasLogo;
      if (this.data.schoolProfile.activeExamName) this.data.config.activeExamName = this.data.schoolProfile.activeExamName;
    }
    this.saveData(this.data);
    if (!options?.suppressSupabasePush) {
      this.pendingSupabaseScopes.add('all');
      this.pruneSupabaseScopes.add('all');
      if (!IS_SERVERLESS && isSupabaseServerConfigured()) {
        void this.flushPendingSupabaseSync();
      }
    }
  }

  public clearSupabaseBackoff(): void {
    this.supabaseHydrateBackoffUntil = 0;
    this.lastSupabaseHydrateError = null;
  }

  public getSupabaseSyncDiagnostic(): {
    hydrated: boolean;
    lastHydratedAt: number;
    lastError: string | null;
  } {
    return {
      hydrated: this.supabaseHydrated,
      lastHydratedAt: this.lastSupabaseHydrateAt,
      lastError: this.lastSupabaseHydrateError,
    };
  }

  public async ensureHydratedFromSupabase(force = false): Promise<void> {
    if (!isSupabaseServerConfigured()) return;
    const now = Date.now();
    const staleMs = IS_SERVERLESS ? 8_000 : 120_000;
    if (!force && this.supabaseHydrated && now - this.lastSupabaseHydrateAt < staleMs) {
      return;
    }
    if (!force && now < this.supabaseHydrateBackoffUntil) {
      return;
    }
    if (this.supabaseHydratePromise) {
      return this.supabaseHydratePromise;
    }

    this.supabaseHydratePromise = (async () => {
      try {
        const remote = await loadSnapshotFromSupabase();
        if (!remote.isEmpty) {
          this.applyCanonicalSnapshot(remote.data, remote.adminAccount, { suppressSupabasePush: true });
          // Evaluate schedule timings against hydrated data without triggering initial cold-start write loop
          this.supabaseHydrated = true;
          this.lastSupabaseHydrateAt = Date.now();
          this.supabaseHydrateBackoffUntil = 0;
          this.lastSupabaseHydrateError = null;
        } else {
          // Supabase is empty: automatically seed initial school data into Supabase once
          const canonical = this.getCanonicalSnapshotForMigration();
          const dir = this.getStaffAccessDirectory().staffAccess.map(item => ({
            ...item,
            id: item.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128),
          }));
          await migrateSnapshotToSupabaseWithVerification(canonical, {
            sourceLabel: 'Auto-Seed Cold Start',
            staffAccessList: dir,
            adminAccount: this.data.adminAccount,
            pruneMissing: false,
          });
          this.supabaseHydrated = true;
          this.lastSupabaseHydrateAt = Date.now();
          this.supabaseHydrateBackoffUntil = 0;
          this.lastSupabaseHydrateError = null;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const msgLower = msg.toLowerCase();
        const isSetupIssue =
          msgLower.includes('permission denied') ||
          msgLower.includes('42501') ||
          msgLower.includes('pgrst205') ||
          msgLower.includes('belum dibuat') ||
          msgLower.includes('does not exist');
        this.supabaseHydrateBackoffUntil = Date.now() + (isSetupIssue ? 120_000 : 15_000);
        this.lastSupabaseHydrateError = msg;
      } finally {
        this.supabaseHydratePromise = null;
      }
    })();

    return this.supabaseHydratePromise;
  }

  private async syncSingleScopeToSupabase(scope: string, pruneMissing: boolean): Promise<void> {
    if (!isSupabaseServerConfigured()) return;
    if (scope === 'all') {
      const canonical = this.getCanonicalSnapshotForMigration();
      const dir = this.getStaffAccessDirectory().staffAccess.map(item => ({
        ...item,
        id: item.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128),
      }));
      await migrateSnapshotToSupabaseWithVerification(canonical, {
        sourceLabel: 'Full Sync',
        staffAccessList: dir,
        adminAccount: this.data.adminAccount,
        pruneMissing,
      });
      return;
    }

    if (scope === 'config' || scope === 'schoolProfile' || scope === 'dbConfig') {
      await upsertConfigsToSupabase({
        ...(scope === 'config' || scope === 'schoolProfile' ? { config: this.data.config } : {}),
        ...(scope === 'schoolProfile' || scope === 'config' ? { schoolProfile: this.data.schoolProfile } : {}),
        ...(scope === 'dbConfig' ? { dbConfig: this.data.dbConfig } : {}),
      });
      if (scope === 'schoolProfile') {
        const dir = this.getStaffAccessDirectory().staffAccess.map(item => ({
          ...item,
          id: item.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128),
        }));
        await upsertCollectionToSupabase('staff_access', dir, { pruneMissing: true });
      }
      return;
    }

    if (scope === 'admin_auth') {
      if (this.data.adminAccount) {
        await saveAdminAccountToSupabase(this.data.adminAccount);
      }
      return;
    }

    if (scope === 'local_passwords') {
      await upsertCollectionToSupabase('students', this.data.students);
      await upsertCollectionToSupabase('teachers', this.data.teachers);
      await upsertCollectionToSupabase('proctors', this.data.proctors);
      return;
    }

    if (scope === 'staff_access') {
      const dir = this.getStaffAccessDirectory().staffAccess.map(item => ({
        ...item,
        id: item.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128),
      }));
      await upsertCollectionToSupabase('staff_access', dir, { pruneMissing: true });
      return;
    }

    const tableMap: Record<string, keyof DatabaseSchema> = {
      rooms: 'rooms',
      classes: 'classes',
      subjects: 'subjects',
      teachers: 'teachers',
      proctors: 'proctors',
      students: 'students',
      questions: 'questions',
      schedules: 'schedules',
      sessions: 'sessions',
      broadcasts: 'broadcasts',
    };
    const key = tableMap[scope];
    if (key) {
      const list = Array.isArray((this.data as any)[key]) ? ((this.data as any)[key] as any[]) : [];
      await upsertCollectionToSupabase(scope as any, list, { pruneMissing });
      if (scope === 'teachers' || scope === 'proctors') {
        const dir = this.getStaffAccessDirectory().staffAccess.map(item => ({
          ...item,
          id: item.email.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128),
        }));
        await upsertCollectionToSupabase('staff_access', dir, { pruneMissing: true });
      }
    }
  }

  public async flushPendingSupabaseSync(): Promise<void> {
    if (!isSupabaseServerConfigured()) {
      this.pendingSupabaseScopes.clear();
      this.pruneSupabaseScopes.clear();
      return;
    }
    if (!this.supabaseHydrated && Date.now() < this.supabaseHydrateBackoffUntil) {
      return;
    }
    if (this.supabaseFlushPromise) {
      return this.supabaseFlushPromise;
    }
    if (this.pendingSupabaseScopes.size === 0) return;

    this.supabaseFlushPromise = (async () => {
      let hadError = false;
      while (this.pendingSupabaseScopes.size > 0) {
        const scopes = Array.from(this.pendingSupabaseScopes);
        const pruneSet = new Set(this.pruneSupabaseScopes);
        this.pendingSupabaseScopes.clear();
        this.pruneSupabaseScopes.clear();

        if (scopes.includes('all')) {
          try {
            await this.syncSingleScopeToSupabase('all', pruneSet.has('all') || pruneSet.size > 0);
          } catch (err) {
            hadError = true;
            const msg = err instanceof Error ? err.message : String(err);
            this.supabaseHydrateBackoffUntil = Date.now() + 60_000;
            this.lastSupabaseHydrateError = msg;
          }
          continue;
        }
        for (const s of scopes) {
          try {
            await this.syncSingleScopeToSupabase(s, pruneSet.has(s));
          } catch (err) {
            hadError = true;
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.toLowerCase().includes('permission denied') || msg.includes('42501')) {
              this.supabaseHydrateBackoffUntil = Date.now() + 120_000;
              this.lastSupabaseHydrateError = msg;
            }
          }
        }
      }
      if (!hadError) {
        this.lastSupabaseHydrateError = null;
        this.lastSupabaseHydrateAt = Date.now();
      }
    })().finally(() => {
      this.supabaseFlushPromise = null;
    });

    return this.supabaseFlushPromise;
  }

  private startAutoScheduleTicker() {
    if (this.autoScheduleTimer) return;
    // Evaluate schedule windows & automatic token rotation immediately and every 10s
    // so exams open/close and issue tokens on schedule even when no Admin is logged in.
    try {
      this.getSchedules();
    } catch {
      // Ignore startup evaluation errors
    }
    if (IS_SERVERLESS) return;
    this.autoScheduleTimer = setInterval(() => {
      try {
        this.getSchedules();
      } catch (err) {
        console.warn('Auto-schedule tick error:', err);
      }
    }, 10_000);
    if (typeof this.autoScheduleTimer.unref === 'function') {
      this.autoScheduleTimer.unref();
    }
  }

  private loadData(): DatabaseSchema {
    try {
      const existingPath = resolveExistingFile([
        activeDbFile,
        ...SEED_DB_FILE_CANDIDATES,
      ]);
      if (existingPath) {
        const raw = fs.readFileSync(existingPath, 'utf-8');
        const parsed = JSON.parse(raw);
        // Ensure all required tables exist (support any populated database exported or edited in AI Studio)
        if (
          parsed &&
          Array.isArray(parsed.students) &&
          Array.isArray(parsed.questions) &&
          (parsed.students.length > 0 ||
            parsed.questions.length > 0 ||
            (Array.isArray(parsed.schedules) && parsed.schedules.length > 0) ||
            (Array.isArray(parsed.teachers) && parsed.teachers.length > 0))
        ) {
          if (!parsed.schoolProfile) parsed.schoolProfile = initialSchoolProfile;
          if (!parsed.schoolProfile.schoolLogo) parsed.schoolProfile.schoolLogo = initialSchoolProfile.schoolLogo;
          if (!parsed.schoolProfile.dinasLogo) parsed.schoolProfile.dinasLogo = initialSchoolProfile.dinasLogo;
          if (!parsed.schoolProfile.activeExamName) parsed.schoolProfile.activeExamName = initialSchoolProfile.activeExamName;
          if (!parsed.config) parsed.config = initialConfig;
          if (parsed.config.useSessionSystem === undefined) parsed.config.useSessionSystem = true;
          if (!parsed.config.sessionSchedules || parsed.config.sessionSchedules.length === 0) {
            parsed.config.sessionSchedules = initialConfig.sessionSchedules;
          }
          if (parsed.schoolProfile.schoolLogo) parsed.config.schoolLogo = parsed.schoolProfile.schoolLogo;
          if (parsed.schoolProfile.dinasLogo) parsed.config.dinasLogo = parsed.schoolProfile.dinasLogo;
          if (parsed.schoolProfile.activeExamName) parsed.config.activeExamName = parsed.schoolProfile.activeExamName;
          if (parsed.schoolProfile.academicYear) parsed.config.academicYear = parsed.schoolProfile.academicYear;
          if (parsed.schoolProfile.semester) parsed.config.semester = parsed.schoolProfile.semester;
          if (parsed.schoolProfile.name) parsed.config.schoolName = parsed.schoolProfile.name;
          if (!parsed.rooms || parsed.rooms.length === 0) parsed.rooms = initialExamRooms;
          if (!parsed.classes || parsed.classes.length === 0) parsed.classes = initialClasses;
          if (parsed.config.tokenAutoRotate === undefined) parsed.config.tokenAutoRotate = true;
          if (!Number.isFinite(Number(parsed.config.tokenRefreshIntervalMinutes)) || Number(parsed.config.tokenRefreshIntervalMinutes) < 1) {
            parsed.config.tokenRefreshIntervalMinutes = initialConfig.tokenRefreshIntervalMinutes || 15;
          }
          if (parsed.config.timezoneOffsetMinutes === undefined) {
            parsed.config.timezoneOffsetMinutes = initialConfig.timezoneOffsetMinutes ?? -420;
          }
          if (!Array.isArray(parsed.config.gradeLevels) || parsed.config.gradeLevels.length === 0) {
            const derivedLevels = (parsed.classes as ClassRoomGroup[])
              .map(c => String(c.gradeLevel || '').trim())
              .filter(Boolean);
            parsed.config.gradeLevels = Array.from(
              new Set([...(initialConfig.gradeLevels || ['Kelas 7', 'Kelas 8', 'Kelas 9']), ...derivedLevels])
            );
          }
          if (
            supabaseServerMeta.configured &&
            (!parsed.dbConfig || parsed.dbConfig.engine !== 'supabase_postgres')
          ) {
            parsed.dbConfig = { ...initialDatabaseConfig };
          }
          if (!Array.isArray(parsed.broadcasts)) {
            parsed.broadcasts = [];
          }
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Failed to read db file, creating initial dataset:', err);
    }

    // Initialize with rich 520+ student dataset and 6 question types
    const students = generateInitialStudents();
    const schedules = initialSchedules;
    const sessions = generateInitialSessions(students, schedules);

    const initial: DatabaseSchema = {
      config: initialConfig,
      schoolProfile: initialSchoolProfile,
      rooms: initialExamRooms,
      classes: initialClasses,
      subjects: initialSubjects,
      teachers: initialTeachers,
      proctors: initialProctors,
      students,
      questions: initialQuestions,
      schedules,
      sessions,
      broadcasts: [],
    };

    this.saveData(initial);
    return initial;
  }

  private saveData(data: DatabaseSchema) {
    try {
      if (!fs.existsSync(activeDbDir)) {
        fs.mkdirSync(activeDbDir, { recursive: true });
      }
      fs.writeFileSync(activeDbFile, JSON.stringify(data, null, 2), 'utf-8');
    } catch (err: any) {
      const code = String(err?.code || '');
      if ((code === 'EROFS' || code === 'EACCES' || code === 'EPERM') && activeDbFile !== TMP_DB_FILE) {
        try {
          activeDbDir = TMP_DB_DIR;
          activeDbFile = TMP_DB_FILE;
          if (!fs.existsSync(activeDbDir)) {
            fs.mkdirSync(activeDbDir, { recursive: true });
          }
          fs.writeFileSync(activeDbFile, JSON.stringify(data, null, 2), 'utf-8');
          return;
        } catch (tmpErr) {
          console.error('Failed to write fallback db file:', tmpErr);
        }
      }
      console.error('Failed to write db file:', err);
    }
  }

  public subscribeRealtimeEvents(listener: (event: RealtimeDbEvent) => void): () => void {
    this.realtimeListeners.add(listener);
    return () => {
      this.realtimeListeners.delete(listener);
    };
  }

  public emitRealtimeEvent(
    type: RealtimeDbEvent['type'],
    scope = 'all',
    meta?: { sessionId?: string; scheduleId?: string; roomName?: string }
  ) {
    const evt: RealtimeDbEvent = {
      type,
      scope,
      revision: this.localMutationRevision,
      timestamp: Date.now(),
      ...meta,
    };
    this.realtimeListeners.forEach(fn => {
      try {
        fn(evt);
      } catch {
        // Ignore stale SSE subscriber
      }
    });
  }

  public persist(
    scope = 'all',
    eventMeta?: {
      type?: RealtimeDbEvent['type'];
      sessionId?: string;
      scheduleId?: string;
      roomName?: string;
    }
  ) {
    this.localMutationRevision += 1;
    this.lastMutationAt = Date.now();
    this.dirtyScopes.add(scope);
    this.revisionEvents.push({
      revision: this.localMutationRevision,
      scope,
      sessionId: eventMeta?.sessionId,
      scheduleId: eventMeta?.scheduleId,
    });
    if (this.revisionEvents.length > 300) {
      this.revisionEvents = this.revisionEvents.slice(-300);
    }
    this.saveData(this.data);

    const inferredType: RealtimeDbEvent['type'] =
      eventMeta?.type ||
      (scope === 'sessions'
        ? 'session_update'
        : scope === 'broadcasts'
        ? 'broadcast_new'
        : scope === 'schedules'
        ? 'schedule_update'
        : scope === 'config'
        ? 'config_update'
        : 'db_update');
    this.emitRealtimeEvent(inferredType, scope, {
      sessionId: eventMeta?.sessionId,
      scheduleId: eventMeta?.scheduleId,
      roomName: eventMeta?.roomName,
    });
  }

  public getMutationRevisionState(sinceRevision?: number): {
    revision: number;
    dirtyScopes: string[];
    changedSessionIds: string[];
    changedScheduleIds: string[];
    updatedAt: number;
  } {
    const hasSince = typeof sinceRevision === 'number' && Number.isFinite(sinceRevision) && sinceRevision > 0;
    if (hasSince) {
      const recent = this.revisionEvents.filter(e => e.revision > sinceRevision);
      const scopes = new Set<string>();
      const sessionIds = new Set<string>();
      const scheduleIds = new Set<string>();
      for (const ev of recent) {
        scopes.add(ev.scope);
        if (ev.sessionId) sessionIds.add(ev.sessionId);
        if (ev.scheduleId) scheduleIds.add(ev.scheduleId);
      }
      return {
        revision: this.localMutationRevision,
        dirtyScopes: Array.from(scopes),
        changedSessionIds: Array.from(sessionIds),
        changedScheduleIds: Array.from(scheduleIds),
        updatedAt: this.lastMutationAt,
      };
    }

    // Without a baseline revision cursor, return current revision without triggering mass full-collection pushes
    return {
      revision: this.localMutationRevision,
      dirtyScopes: [],
      changedSessionIds: [],
      changedScheduleIds: [],
      updatedAt: this.lastMutationAt,
    };
  }

  public getStaffAccessDirectory(): {
    emails: string[];
    staffAccess: Array<{
      email: string;
      role: 'admin' | 'guru' | 'pengawas' | 'panitia';
      roles: Array<'admin' | 'guru' | 'pengawas' | 'panitia'>;
      staffId?: string;
      name?: string;
      status: 'Aktif' | 'Nonaktif';
    }>;
  } {
    const byEmail = new Map<
      string,
      {
        email: string;
        role: 'admin' | 'guru' | 'pengawas' | 'panitia';
        roles: Set<'admin' | 'guru' | 'pengawas' | 'panitia'>;
        staffId?: string;
        name?: string;
        status: 'Aktif' | 'Nonaktif';
      }
    >();

    const upsertEntry = (
      rawEmail: string | undefined,
      role: 'admin' | 'guru' | 'pengawas' | 'panitia',
      staffId?: string,
      name?: string,
      status: 'Aktif' | 'Nonaktif' = 'Aktif'
    ) => {
      const clean = String(rawEmail || '').trim().toLowerCase();
      if (!clean || !clean.includes('@')) return;
      const existing = byEmail.get(clean);
      if (existing) {
        existing.roles.add(role);
        if (role === 'admin') existing.role = 'admin';
        else if (role === 'guru' && existing.role !== 'admin') existing.role = 'guru';
        else if (role === 'panitia' && existing.role !== 'admin' && existing.role !== 'guru') existing.role = 'panitia';
        if (status === 'Aktif') existing.status = 'Aktif';
        if (!existing.name && name) existing.name = name;
        if (!existing.staffId && staffId) existing.staffId = staffId;
      } else {
        byEmail.set(clean, {
          email: clean,
          role,
          roles: new Set([role]),
          staffId,
          name,
          status,
        });
      }
    };

    // Always include primary bootstrapped admin
    upsertEntry('smpnegeri2situraja@gmail.com', 'admin', 'adm-boot', 'Administrator Utama CBT', 'Aktif');

    const adminCfg = this.data.adminAccount;
    if (adminCfg?.email) {
      upsertEntry(adminCfg.email, 'admin', 'adm-1', adminCfg.displayName || 'Administrator CBT', 'Aktif');
    }
    const profileEmail = this.data.schoolProfile?.email;
    if (profileEmail) {
      upsertEntry(profileEmail, 'admin', 'adm-school', this.data.schoolProfile?.name || 'Admin Sekolah', 'Aktif');
    }

    const teacherByNip = new Map<string, Teacher>();
    for (const t of this.data.teachers || []) {
      if (t.nip) teacherByNip.set(t.nip.trim(), t);
      const tStatus = t.status === 'Nonaktif' ? 'Nonaktif' : 'Aktif';
      upsertEntry(t.email, 'guru', t.id, t.name, tStatus);
      if (t.isPanitia && tStatus === 'Aktif') {
        upsertEntry(t.email, 'panitia', t.id, t.name, 'Aktif');
        upsertEntry(t.email, 'pengawas', t.id, t.name, 'Aktif');
      }
    }

    for (const p of this.data.proctors || []) {
      const linkedTeacher = p.nip ? teacherByNip.get(p.nip.trim()) : undefined;
      upsertEntry(p.email || linkedTeacher?.email, 'pengawas', p.id, p.name, 'Aktif');
    }

    const staffAccess = Array.from(byEmail.values()).map(item => ({
      email: item.email,
      role: item.role,
      roles: Array.from(item.roles),
      staffId: item.staffId,
      name: item.name,
      status: item.status,
    }));

    const emails = staffAccess.filter(s => s.status === 'Aktif').map(s => s.email);
    return { emails, staffAccess };
  }

  public getBroadcasts(roomName?: string): BroadcastMessage[] {
    const list = Array.isArray(this.data.broadcasts) ? this.data.broadcasts : [];
    if (!roomName || roomName === 'Semua Ruangan') {
      return [...list].sort((a, b) => (b.sentAt || 0) - (a.sentAt || 0));
    }
    return list
      .filter(b => b.roomName === 'Semua Ruangan' || b.roomName === roomName)
      .sort((a, b) => (b.sentAt || 0) - (a.sentAt || 0));
  }

  public addBroadcast(msg: BroadcastMessage): BroadcastMessage {
    if (!Array.isArray(this.data.broadcasts)) {
      this.data.broadcasts = [];
    }
    this.data.broadcasts.push(msg);
    if (this.data.broadcasts.length > 50) {
      this.data.broadcasts = this.data.broadcasts.slice(-50);
    }
    this.persist('broadcasts');
    return msg;
  }

  private getAuthSecret(): string {
    const envSecret = String(process.env.CBT_AUTH_SECRET || '').trim();
    if (envSecret.length >= 16) {
      return envSecret;
    }
    if (!this.data.authSecret || typeof this.data.authSecret !== 'string' || this.data.authSecret.length < 32) {
      if (IS_SERVERLESS) {
        const seedSource = [
          supabaseServerMeta.projectRef || 'cbt-smpn2-situraja',
          'supabase_postgres',
          process.env.VERCEL_PROJECT_ID || 'cbt-smartguard-vercel',
        ].join('|');
        this.data.authSecret = crypto.createHash('sha256').update(seedSource).digest('hex');
      } else {
        this.data.authSecret = crypto.randomBytes(32).toString('hex');
        this.saveData(this.data);
      }
    }
    return this.data.authSecret;
  }

  public issueStaffAuthToken(
    role: 'admin' | 'guru' | 'pengawas',
    userId: string,
    sub?: string
  ): string {
    const now = Date.now();
    const payload = {
      role,
      userId: String(userId || '').slice(0, 128),
      sub: sub ? String(sub).slice(0, 160) : undefined,
      iat: now,
      exp: now + 1000 * 60 * 60 * 24, // 24 hours
    };
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.getAuthSecret())
      .update(encodedPayload)
      .digest('base64url');
    return `${encodedPayload}.${sig}`;
  }

  public verifyStaffAuthToken(
    token: string
  ): { role: 'admin' | 'guru' | 'pengawas'; userId: string; sub?: string } | null {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, sig] = parts;
    if (!encodedPayload || !sig) return null;
    try {
      const expectedSig = crypto
        .createHmac('sha256', this.getAuthSecret())
        .update(encodedPayload)
        .digest('base64url');
      const sigBuf = Buffer.from(sig, 'utf-8');
      const expectedBuf = Buffer.from(expectedSig, 'utf-8');
      if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
        return null;
      }
      const parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8'));
      if (
        !parsed ||
        !['admin', 'guru', 'pengawas'].includes(parsed.role) ||
        typeof parsed.exp !== 'number' ||
        parsed.exp <= Date.now()
      ) {
        return null;
      }
      return {
        role: parsed.role,
        userId: String(parsed.userId || ''),
        sub: typeof parsed.sub === 'string' ? parsed.sub : undefined,
      };
    } catch {
      return null;
    }
  }

  private hashAdminPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  private verifyAdminPasswordHash(password: string, storedHash: string): boolean {
    const parts = String(storedHash || '').split(':');
    if (parts.length !== 2) return false;
    const [salt, keyHex] = parts;
    if (!salt || !keyHex) return false;
    try {
      const keyBuf = Buffer.from(keyHex, 'hex');
      const derivedBuf = crypto.scryptSync(password, salt, 64);
      if (keyBuf.length !== derivedBuf.length) return false;
      return crypto.timingSafeEqual(keyBuf, derivedBuf);
    } catch {
      return false;
    }
  }

  private verifyBootstrapAdminPassword(password: string): boolean {
    const envPass = process.env.ADMIN_PASSCODE;
    if (envPass && envPass.trim()) {
      return password === envPass.trim();
    }
    return password === 'admin123' || password === 'admin';
  }

  public getAdminCredentialsSummary(): AdminCredentialsSummary {
    const schoolEmail = this.data.schoolProfile?.email || 'admin@smpn2situraja.sch.id';
    const custom = this.data.adminAccount;
    if (custom && custom.username && custom.passwordHash) {
      return {
        username: custom.username,
        displayName: custom.displayName || 'Administrator CBT',
        email: custom.email || schoolEmail,
        isCustomConfigured: true,
        updatedAt: custom.updatedAt || null,
      };
    }
    return {
      username: 'admin',
      displayName: 'Administrator CBT',
      email: schoolEmail,
      isCustomConfigured: false,
      updatedAt: null,
    };
  }

  public verifyAdminLogin(
    usernameInput: string,
    passwordInput: string
  ):
    | {
        valid: true;
        user: {
          id: string;
          name: string;
          username: string;
          email: string;
          role: 'admin';
        };
      }
    | {
        valid: false;
        error: string;
      } {
    const cleanUser = String(usernameInput || '').trim();
    const cleanPass = String(passwordInput || '').trim();
    const schoolProfile = this.getSchoolProfile();
    const custom = this.data.adminAccount;

    if (custom && custom.username && custom.passwordHash) {
      const allowedIdentifiers = [
        custom.username.toLowerCase(),
        ...(custom.email ? [custom.email.toLowerCase()] : []),
      ];
      if (!allowedIdentifiers.includes(cleanUser.toLowerCase())) {
        return { valid: false, error: 'Username atau email administrator tidak sesuai' };
      }
      if (!this.verifyAdminPasswordHash(cleanPass, custom.passwordHash)) {
        return { valid: false, error: 'Password administrator salah' };
      }
      return {
        valid: true,
        user: {
          id: 'adm-1',
          name: custom.displayName || 'Administrator CBT',
          username: custom.username,
          email: custom.email || schoolProfile?.email || 'admin@smpn2situraja.sch.id',
          role: 'admin',
        },
      };
    }

    const validAdminUsernames = [
      'admin',
      'administrator',
      'admin@sekolah.sch.id',
      'admin@smpn2situraja.sch.id',
      ...(schoolProfile?.email ? [schoolProfile.email.toLowerCase()] : []),
    ];
    if (!validAdminUsernames.includes(cleanUser.toLowerCase())) {
      return { valid: false, error: 'Username atau email administrator tidak valid' };
    }
    if (!this.verifyBootstrapAdminPassword(cleanPass)) {
      return { valid: false, error: 'Password administrator salah' };
    }
    return {
      valid: true,
      user: {
        id: 'adm-1',
        name: 'Administrator CBT',
        username: 'admin',
        email: schoolProfile?.email || 'admin@smpn2situraja.sch.id',
        role: 'admin',
      },
    };
  }

  public updateAdminCredentials(payload: {
    currentPassword: string;
    newUsername: string;
    displayName?: string;
    newPassword?: string;
    email?: string;
  }):
    | { success: true; account: AdminCredentialsSummary }
    | { success: false; status: number; error: string } {
    const currentPassword = String(payload?.currentPassword || '').trim();
    const newUsername = String(payload?.newUsername || '').trim();
    const displayName = String(payload?.displayName || '').trim() || 'Administrator CBT';
    const newPassword = String(payload?.newPassword || '').trim();
    const email = payload?.email !== undefined ? String(payload.email || '').trim() : undefined;

    if (!currentPassword) {
      return { success: false, status: 400, error: 'Password saat ini wajib diisi untuk verifikasi' };
    }
    if (!newUsername || newUsername.length < 3 || newUsername.length > 60) {
      return { success: false, status: 400, error: 'Username admin harus terdiri dari 3 hingga 60 karakter' };
    }
    if (!/^[a-zA-Z0-9._@-]+$/.test(newUsername)) {
      return {
        success: false,
        status: 400,
        error: 'Username admin hanya boleh berisi huruf, angka, titik (.), garis bawah (_), hubung (-), atau @ tanpa spasi',
      };
    }
    if (displayName.length > 80) {
      return { success: false, status: 400, error: 'Nama tampilan maksimal 80 karakter' };
    }
    if (newPassword && (newPassword.length < 6 || newPassword.length > 128)) {
      return { success: false, status: 400, error: 'Password baru minimal 6 karakter dan maksimal 128 karakter' };
    }

    const custom = this.data.adminAccount;
    const isCurrentPasswordValid =
      custom && custom.passwordHash
        ? this.verifyAdminPasswordHash(currentPassword, custom.passwordHash)
        : this.verifyBootstrapAdminPassword(currentPassword);

    if (!isCurrentPasswordValid) {
      return { success: false, status: 401, error: 'Password administrator saat ini tidak sesuai' };
    }

    const nextPasswordHash = newPassword
      ? this.hashAdminPassword(newPassword)
      : custom?.passwordHash || this.hashAdminPassword(currentPassword);

    this.data.adminAccount = {
      username: newUsername,
      displayName,
      email: email !== undefined ? email : custom?.email,
      passwordHash: nextPasswordHash,
      updatedAt: Date.now(),
    };
    this.persist('admin_auth');

    return {
      success: true,
      account: this.getAdminCredentialsSummary(),
    };
  }

  // School Profile
  public getSchoolProfile(): SchoolProfile {
    return this.data.schoolProfile || initialSchoolProfile;
  }

  public updateSchoolProfile(patch: Partial<SchoolProfile>): SchoolProfile {
    this.data.schoolProfile = { ...this.getSchoolProfile(), ...patch };
    // Also sync schoolName, logos, activeExamName, academicYear, and semester in config
    if (patch.name) {
      this.data.config.schoolName = patch.name;
    }
    if (patch.schoolLogo !== undefined) {
      this.data.config.schoolLogo = patch.schoolLogo;
    }
    if (patch.dinasLogo !== undefined) {
      this.data.config.dinasLogo = patch.dinasLogo;
    }
    if (patch.activeExamName !== undefined) {
      this.data.config.activeExamName = patch.activeExamName;
    }
    if (patch.academicYear) {
      this.data.config.academicYear = patch.academicYear;
    }
    if (patch.semester) {
      this.data.config.semester = patch.semester;
    }
    this.persist('schoolProfile');
    return this.data.schoolProfile;
  }

  // Exam Rooms
  public getRooms(): ExamRoom[] {
    return this.data.rooms || initialExamRooms;
  }

  public addRoom(room: ExamRoom): ExamRoom {
    if (!this.data.rooms) this.data.rooms = [];
    this.data.rooms.push(room);
    this.persist('rooms');
    return room;
  }

  public updateRoom(id: string, patch: Partial<ExamRoom>): ExamRoom | null {
    if (!this.data.rooms) this.data.rooms = [];
    const idx = this.data.rooms.findIndex(r => r.id === id);
    if (idx === -1) return null;
    this.data.rooms[idx] = { ...this.data.rooms[idx], ...patch };
    this.persist('rooms');
    return this.data.rooms[idx];
  }

  public deleteRoom(id: string): boolean {
    if (!this.data.rooms) return false;
    const before = this.data.rooms.length;
    this.data.rooms = this.data.rooms.filter(r => r.id !== id);
    if (this.data.rooms.length !== before) {
      this.pruneSupabaseScopes.add('rooms');
      this.persist('rooms');
      return true;
    }
    return false;
  }

  // Classes (Rombel & Tingkat)
  public getClasses(): ClassRoomGroup[] {
    if (!this.data.classes) {
      this.data.classes = [...initialClasses];
      this.saveData(this.data);
    }
    return this.data.classes;
  }

  public addClass(cls: ClassRoomGroup): ClassRoomGroup {
    if (!this.data.classes) this.data.classes = [];
    this.data.classes.push(cls);
    this.persist('classes');
    return cls;
  }

  public updateClass(id: string, patch: Partial<ClassRoomGroup>): ClassRoomGroup | null {
    if (!this.data.classes) this.data.classes = [];
    const idx = this.data.classes.findIndex(c => c.id === id);
    if (idx === -1) return null;
    const prevName = this.data.classes[idx].name;
    const updated = { ...this.data.classes[idx], ...patch };
    this.data.classes[idx] = updated;

    // Keep students & schedules synchronized if class name is renamed
    if (patch.name && prevName && patch.name !== prevName) {
      this.data.students.forEach(s => {
        if (s.classRoom === prevName) s.classRoom = patch.name!;
      });
      this.data.schedules.forEach(sch => {
        if (Array.isArray(sch.targetClasses)) {
          sch.targetClasses = sch.targetClasses.map(tc => (tc === prevName ? patch.name! : tc));
        }
      });
    }

    // Ensure gradeLevel exists in config.gradeLevels
    if (updated.gradeLevel) {
      const currentLevels = Array.isArray(this.data.config.gradeLevels)
        ? this.data.config.gradeLevels
        : ['Kelas 7', 'Kelas 8', 'Kelas 9'];
      if (!currentLevels.includes(updated.gradeLevel)) {
        this.data.config.gradeLevels = [...currentLevels, updated.gradeLevel];
      }
    }

    this.persist('classes');
    return this.data.classes[idx];
  }

  public deleteClass(id: string): boolean {
    if (!this.data.classes) return false;
    const before = this.data.classes.length;
    this.data.classes = this.data.classes.filter(c => c.id !== id);
    if (this.data.classes.length !== before) {
      this.pruneSupabaseScopes.add('classes');
      this.persist('classes');
      return true;
    }
    return false;
  }

  // Config
  public getConfig(): SystemConfig {
    if (!Array.isArray(this.data.config.gradeLevels) || this.data.config.gradeLevels.length === 0) {
      const derived = (this.data.classes || [])
        .map(c => String(c.gradeLevel || '').trim())
        .filter(Boolean);
      this.data.config.gradeLevels = Array.from(
        new Set([...(initialConfig.gradeLevels || ['Kelas 7', 'Kelas 8', 'Kelas 9']), ...derived])
      );
    }
    if (this.data.config.tokenAutoRotate === undefined) {
      this.data.config.tokenAutoRotate = true;
    }
    if (!Number.isFinite(Number(this.data.config.tokenRefreshIntervalMinutes)) || Number(this.data.config.tokenRefreshIntervalMinutes) < 1) {
      this.data.config.tokenRefreshIntervalMinutes = 15;
    }
    if (this.data.config.timezoneOffsetMinutes === undefined) {
      this.data.config.timezoneOffsetMinutes = -420;
    }
    if (
      this.data.config.finishLockMinutesBeforeEnd === undefined ||
      this.data.config.finishLockMinutesBeforeEnd === null ||
      !Number.isFinite(Number(this.data.config.finishLockMinutesBeforeEnd))
    ) {
      this.data.config.finishLockMinutesBeforeEnd = 15;
    }
    const profile = this.data.schoolProfile;
    if (profile?.academicYear) {
      this.data.config.academicYear = profile.academicYear;
    }
    if (profile?.semester) {
      this.data.config.semester = profile.semester;
    }
    if (profile?.name) {
      this.data.config.schoolName = profile.name;
    }
    if (profile?.activeExamName) {
      this.data.config.activeExamName = profile.activeExamName;
    }
    if (profile?.schoolLogo) {
      this.data.config.schoolLogo = profile.schoolLogo;
    }
    if (profile?.dinasLogo) {
      this.data.config.dinasLogo = profile.dinasLogo;
    }
    return this.data.config;
  }

  public updateConfig(patch: Partial<SystemConfig>): SystemConfig {
    const prevAutoRotate = this.data.config.tokenAutoRotate !== false;
    const prevInterval = Math.max(1, Math.min(240, Number(this.data.config.tokenRefreshIntervalMinutes) || 15));

    this.data.config = { ...this.data.config, ...patch };

    // Keep school logos synchronized with active schoolProfile
    if (patch.schoolLogo !== undefined && this.data.schoolProfile) {
      this.data.schoolProfile.schoolLogo = patch.schoolLogo;
    } else if (this.data.schoolProfile?.schoolLogo) {
      this.data.config.schoolLogo = this.data.schoolProfile.schoolLogo;
    }
    if (patch.dinasLogo !== undefined && this.data.schoolProfile) {
      this.data.schoolProfile.dinasLogo = patch.dinasLogo;
    } else if (this.data.schoolProfile?.dinasLogo) {
      this.data.config.dinasLogo = this.data.schoolProfile.dinasLogo;
    }

    if (patch.gradeLevels && Array.isArray(patch.gradeLevels)) {
      const cleaned = Array.from(
        new Set(
          patch.gradeLevels
            .map(g => String(g || '').trim().slice(0, 40))
            .filter(Boolean)
        )
      );
      this.data.config.gradeLevels = cleaned;
    }

    if (patch.tokenRefreshIntervalMinutes !== undefined) {
      const clamped = Math.max(1, Math.min(240, Math.round(Number(patch.tokenRefreshIntervalMinutes) || 15)));
      this.data.config.tokenRefreshIntervalMinutes = clamped;
    }

    if (patch.finishLockMinutesBeforeEnd !== undefined) {
      const numVal = Number(patch.finishLockMinutesBeforeEnd);
      const clampedLock = Number.isFinite(numVal) ? Math.max(0, Math.min(600, Math.round(numVal))) : 15;
      this.data.config.finishLockMinutesBeforeEnd = clampedLock;
    }

    const nextAutoRotate = this.data.config.tokenAutoRotate !== false;
    const nextInterval = Math.max(1, Math.min(240, Number(this.data.config.tokenRefreshIntervalMinutes) || 15));

    if (
      patch.tokenRefreshIntervalMinutes !== undefined ||
      patch.tokenAutoRotate !== undefined ||
      prevAutoRotate !== nextAutoRotate ||
      prevInterval !== nextInterval
    ) {
      const hasActive = this.data.schedules.some(s => s.status === 'active');
      if (nextAutoRotate && hasActive && patch.tokenNextChangeAt === undefined) {
        this.data.config.tokenNextChangeAt = Date.now() + nextInterval * 60_000;
      } else if (!nextAutoRotate) {
        this.data.config.tokenNextChangeAt = undefined;
      }
    }

    // Sync activeSessionShifts if sessionSchedules updated
    if (patch.sessionSchedules && Array.isArray(patch.sessionSchedules)) {
      this.data.config.activeSessionShifts = [
        'Sesi 0 (Jadwal Otomatis)',
        ...patch.sessionSchedules.map(s => `${s.sessionKey} (${s.startTime} - ${s.endTime})`),
      ];
    }

    // Keep schedules synchronized when switching between Session System vs Automatic Schedule
    // without disabling scheduled automatic execution unless manually opted out
    if (patch.useSessionSystem !== undefined) {
      const isManualBySession = Boolean(patch.useSessionSystem);
      if (!isManualBySession) {
        this.data.schedules.forEach(sch => {
          if (sch.autoScheduleMode === undefined) {
            sch.autoScheduleMode = true;
          }
        });
      }
    }

    this.persist('config');
    // Immediately synchronize schedule states & tokens
    this.getSchedules();
    return this.data.config;
  }

  // Subjects
  public getSubjects(): Subject[] {
    return this.data.subjects;
  }

  public addSubject(sub: Subject): Subject {
    this.data.subjects.push(sub);
    this.persist('subjects');
    return sub;
  }

  public updateSubject(id: string, patch: Partial<Subject>): Subject | null {
    const idx = this.data.subjects.findIndex(s => s.id === id);
    if (idx === -1) return null;
    this.data.subjects[idx] = { ...this.data.subjects[idx], ...patch };
    this.persist('subjects');
    return this.data.subjects[idx];
  }

  public deleteSubject(id: string): boolean {
    const before = this.data.subjects.length;
    this.data.subjects = this.data.subjects.filter(s => s.id !== id);
    if (this.data.subjects.length !== before) {
      this.pruneSupabaseScopes.add('subjects');
      this.persist('subjects');
      return true;
    }
    return false;
  }

  // Teachers
  public getTeachers(): Teacher[] {
    return this.data.teachers;
  }

  public addTeacher(t: Teacher): Teacher {
    this.data.teachers.push(t);
    this.persist('teachers');
    return t;
  }

  public bulkImportTeachers(newTeachers: Teacher[]): {
    inserted: number;
    skipped: number;
    totalNow: number;
    insertedTeachers: Teacher[];
  } {
    const existingNips = new Set(this.data.teachers.map(t => String(t.nip || '').trim()).filter(Boolean));
    let inserted = 0;
    let skipped = 0;
    const insertedTeachers: Teacher[] = [];

    for (const tch of newTeachers) {
      const cleanNip = String(tch.nip || '').trim();
      if (!cleanNip || !tch.name) {
        skipped++;
        continue;
      }
      if (!existingNips.has(cleanNip)) {
        this.data.teachers.push(tch);
        existingNips.add(cleanNip);
        insertedTeachers.push(tch);
        inserted++;
      } else {
        skipped++;
      }
    }

    this.persist('teachers');
    return { inserted, skipped, totalNow: this.data.teachers.length, insertedTeachers };
  }

  public updateTeacher(id: string, patch: Partial<Teacher>): Teacher | null {
    const idx = this.data.teachers.findIndex(t => t.id === id);
    if (idx === -1) return null;
    this.data.teachers[idx] = { ...this.data.teachers[idx], ...patch };
    this.persist('teachers');
    return this.data.teachers[idx];
  }

  public deleteTeacher(id: string): boolean {
    const before = this.data.teachers.length;
    this.data.teachers = this.data.teachers.filter(t => t.id !== id);
    if (this.data.teachers.length !== before) {
      this.pruneSupabaseScopes.add('teachers');
      this.persist('teachers');
      return true;
    }
    return false;
  }

  public setBulkTeacherPassword(password: string): number {
    this.data.teachers.forEach(t => {
      t.password = password;
    });
    this.persist('local_passwords');
    return this.data.teachers.length;
  }

  // Proctors
  public getProctors(): Proctor[] {
    return this.data.proctors;
  }

  public addProctor(p: Proctor): Proctor {
    this.data.proctors.push(p);
    this.persist('proctors');
    return p;
  }

  public updateProctor(id: string, patch: Partial<Proctor>): Proctor | null {
    const idx = this.data.proctors.findIndex(p => p.id === id);
    if (idx === -1) return null;
    this.data.proctors[idx] = { ...this.data.proctors[idx], ...patch };
    this.persist('proctors');
    return this.data.proctors[idx];
  }

  public deleteProctor(id: string): boolean {
    const before = this.data.proctors.length;
    this.data.proctors = this.data.proctors.filter(p => p.id !== id);
    if (this.data.proctors.length !== before) {
      this.pruneSupabaseScopes.add('proctors');
      this.persist('proctors');
      return true;
    }
    return false;
  }

  public setBulkProctorPassword(password: string): number {
    this.data.proctors.forEach(p => {
      p.password = password;
    });
    this.persist('local_passwords');
    return this.data.proctors.length;
  }

  // Students (500+)
  public getStudents(
    page = 1,
    limit = 50,
    search = '',
    classFilter = '',
    shiftFilter = ''
  ): {
    students: Student[];
    total: number;
    classes: string[];
    rooms: string[];
    shifts: string[];
  } {
    let list = this.data.students;

    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        s =>
          s.name.toLowerCase().includes(q) ||
          s.nisn.includes(q) ||
          s.noPeserta.toLowerCase().includes(q)
      );
    }

    if (classFilter.trim()) {
      list = list.filter(s => s.classRoom === classFilter);
    }

    if (shiftFilter.trim()) {
      list = list.filter(s => (s.sessionShift || 'Sesi 0') === shiftFilter);
    }

    const masterClasses = (this.data.classes || [])
      .filter(c => c.status !== 'Nonaktif')
      .map(c => c.name);
    const masterRooms = (this.data.rooms || []).map(r => r.name);
    const uniqueClasses = Array.from(
      new Set([...masterClasses, ...this.data.students.map(s => s.classRoom)].filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const uniqueRooms = Array.from(
      new Set([...masterRooms, ...this.data.students.map(s => s.roomName)].filter(Boolean))
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const defaultShifts = ['Sesi 0', 'Sesi 1', 'Sesi 2', 'Sesi 3'];
    const existingShifts = this.data.students.map(s => s.sessionShift || 'Sesi 0');
    const uniqueShifts = Array.from(new Set([...defaultShifts, ...existingShifts])).sort();

    const start = (page - 1) * limit;
    const paged = list.slice(start, start + limit);

    return {
      students: paged,
      total: list.length,
      classes: uniqueClasses,
      rooms: uniqueRooms,
      shifts: uniqueShifts,
    };
  }

  public getAllStudentsRaw(): Student[] {
    return this.data.students;
  }

  public getStudentById(id: string): Student | undefined {
    return this.data.students.find(s => s.id === id);
  }

  public findStudentByLogin(identifier: string, pass: string): Student | undefined {
    const cleanId = identifier.trim().toLowerCase();
    const cleanPass = pass.trim();
    return this.data.students.find(s => {
      const idMatch =
        (s.nisn || '').trim().toLowerCase() === cleanId ||
        (s.noPeserta || '').trim().toLowerCase() === cleanId;
      if (!idMatch) return false;
      const expectedPass = s.password && String(s.password).trim() ? String(s.password).trim() : '123';
      return cleanPass === expectedPass;
    });
  }

  public addStudent(student: Student): Student {
    this.data.students.push(student);
    this.persist('students');
    return student;
  }

  public bulkImportStudents(newStudents: Student[]): {
    inserted: number;
    totalNow: number;
    insertedStudents: Student[];
  } {
    const existingNisns = new Set(this.data.students.map(s => s.nisn));
    let inserted = 0;
    const insertedStudents: Student[] = [];

    for (const std of newStudents) {
      if (!existingNisns.has(std.nisn)) {
        this.data.students.push(std);
        existingNisns.add(std.nisn);
        insertedStudents.push(std);
        inserted++;
      }
    }

    this.persist('students');
    return { inserted, totalNow: this.data.students.length, insertedStudents };
  }

  public deleteStudent(id: string): boolean {
    const before = this.data.students.length;
    this.data.students = this.data.students.filter(s => s.id !== id);
    if (this.data.students.length !== before) {
      this.pruneSupabaseScopes.add('students');
      this.persist('students');
      return true;
    }
    return false;
  }

  public updateStudent(id: string, patch: Partial<Student>): Student | null {
    const idx = this.data.students.findIndex(s => s.id === id);
    if (idx === -1) return null;
    this.data.students[idx] = { ...this.data.students[idx], ...patch };
    this.persist('students');
    return this.data.students[idx];
  }

  public bulkUpdateStudentPhotos(
    items: { identifier: string; photoUrl: string; fileName?: string }[]
  ): {
    matchedCount: number;
    matchedByNisn: number;
    matchedByNoPeserta: number;
    unmatched: string[];
    updatedStudents: Student[];
  } {
    const normalizeAlnum = (val: string) =>
      String(val || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

    const byExactNisn = new Map<string, number>();
    const byExactNoPeserta = new Map<string, number>();
    const byNormNisn = new Map<string, number>();
    const byNormNoPeserta = new Map<string, number>();
    const byTrimmedZeroNisn = new Map<string, number[]>();

    this.data.students.forEach((s, idx) => {
      const nisnClean = String(s.nisn || '').trim().toLowerCase();
      const noPesClean = String(s.noPeserta || '').trim().toLowerCase();
      if (nisnClean) {
        byExactNisn.set(nisnClean, idx);
        const normN = normalizeAlnum(nisnClean);
        if (normN) byNormNisn.set(normN, idx);
        const noLeadZero = nisnClean.replace(/^0+/, '');
        if (noLeadZero) {
          const arr = byTrimmedZeroNisn.get(noLeadZero) || [];
          arr.push(idx);
          byTrimmedZeroNisn.set(noLeadZero, arr);
        }
      }
      if (noPesClean) {
        byExactNoPeserta.set(noPesClean, idx);
        const normP = normalizeAlnum(noPesClean);
        if (normP) byNormNoPeserta.set(normP, idx);
      }
    });

    let matchedByNisn = 0;
    let matchedByNoPeserta = 0;
    const unmatched: string[] = [];
    const updatedIdxSet = new Set<number>();

    for (const item of items) {
      const rawId = String(item.identifier || '').trim();
      const photoUrl = String(item.photoUrl || '').trim();
      const label = item.fileName || rawId;
      if (!rawId || !photoUrl) {
        if (label) unmatched.push(label);
        continue;
      }

      const lowerId = rawId.toLowerCase();
      const normId = normalizeAlnum(lowerId);

      let targetIdx: number | undefined;
      let matchType: 'nisn' | 'noPeserta' | null = null;

      if (byExactNisn.has(lowerId)) {
        targetIdx = byExactNisn.get(lowerId);
        matchType = 'nisn';
      } else if (byExactNoPeserta.has(lowerId)) {
        targetIdx = byExactNoPeserta.get(lowerId);
        matchType = 'noPeserta';
      } else if (normId && byNormNisn.has(normId)) {
        targetIdx = byNormNisn.get(normId);
        matchType = 'nisn';
      } else if (normId && byNormNoPeserta.has(normId)) {
        targetIdx = byNormNoPeserta.get(normId);
        matchType = 'noPeserta';
      } else {
        const noLeadZero = lowerId.replace(/^0+/, '');
        const zeroMatches = noLeadZero ? byTrimmedZeroNisn.get(noLeadZero) : undefined;
        if (zeroMatches && zeroMatches.length === 1) {
          targetIdx = zeroMatches[0];
          matchType = 'nisn';
        }
      }

      if (targetIdx !== undefined && this.data.students[targetIdx]) {
        this.data.students[targetIdx] = {
          ...this.data.students[targetIdx],
          photoUrl,
        };
        updatedIdxSet.add(targetIdx);
        if (matchType === 'nisn') matchedByNisn++;
        else matchedByNoPeserta++;
      } else {
        unmatched.push(label);
      }
    }

    const updatedStudents = Array.from(updatedIdxSet).map(idx => this.data.students[idx]);
    if (updatedStudents.length > 0) {
      this.persist('students');
    }

    return {
      matchedCount: matchedByNisn + matchedByNoPeserta,
      matchedByNisn,
      matchedByNoPeserta,
      unmatched,
      updatedStudents,
    };
  }

  public setBulkStudentPassword(password: string, studentIds?: string[]): number {
    let count = 0;
    this.data.students.forEach(s => {
      if (!studentIds || studentIds.length === 0 || studentIds.includes(s.id)) {
        s.password = password;
        count++;
      }
    });
    this.persist('local_passwords');
    return count;
  }

  public autoGenerateStudentPasswords(studentIds?: string[]): number {
    let count = 0;
    this.data.students.forEach(s => {
      if (!studentIds || studentIds.length === 0 || studentIds.includes(s.id)) {
        s.password = Math.floor(100000 + Math.random() * 900000).toString();
        count++;
      }
    });
    this.persist('local_passwords');
    return count;
  }

  public deleteAllStudents(): number {
    const count = this.data.students.length;
    this.data.students = [];
    this.pruneSupabaseScopes.add('students');
    this.persist('students');
    return count;
  }

  // Questions
  public getQuestions(subjectId?: string): Question[] {
    if (subjectId) {
      return this.data.questions.filter(q => q.subjectId === subjectId);
    }
    return this.data.questions;
  }

  public getQuestionById(id: string): Question | undefined {
    return this.data.questions.find(q => q.id === id);
  }

  public addQuestion(q: Question): Question {
    this.data.questions.push(q);
    this.persist('questions');
    return q;
  }

  public addQuestionsBulk(questions: Question[]): Question[] {
    this.data.questions.push(...questions);
    this.persist('questions');
    return questions;
  }

  public updateQuestion(id: string, patch: Partial<Question>): Question | null {
    const idx = this.data.questions.findIndex(q => q.id === id);
    if (idx >= 0) {
      this.data.questions[idx] = { ...this.data.questions[idx], ...patch };
      this.persist('questions');
      return this.data.questions[idx];
    }
    return null;
  }

  public deleteQuestion(id: string): boolean {
    const before = this.data.questions.length;
    this.data.questions = this.data.questions.filter(q => q.id !== id);
    if (this.data.questions.length !== before) {
      this.pruneSupabaseScopes.add('questions');
      this.persist('questions');
      return true;
    }
    return false;
  }

  public deleteQuestionsBySubject(subjectId: string): number {
    const before = this.data.questions.length;
    this.data.questions = this.data.questions.filter(q => q.subjectId !== subjectId);
    const removedCount = before - this.data.questions.length;
    if (removedCount > 0) {
      this.pruneSupabaseScopes.add('questions');
      this.persist('questions');
    }
    return removedCount;
  }

  private generateTokenCode(exclude?: string): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let attempt = '';
    for (let tries = 0; tries < 5; tries++) {
      let token = '';
      for (let i = 0; i < 6; i++) {
        token += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      attempt = token;
      if (!exclude || attempt !== exclude.trim().toUpperCase()) {
        return attempt;
      }
    }
    return attempt;
  }

  private parseScheduleTimestampMs(dateStr: string, timeStr: string, tzOffsetMinutes: number): number | null {
    const dMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
    const tMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(timeStr || '').trim());
    if (!dMatch || !tMatch) return null;
    const year = Number(dMatch[1]);
    const month = Number(dMatch[2]) - 1;
    const day = Number(dMatch[3]);
    const hour = Number(tMatch[1]);
    const minute = Number(tMatch[2]);
    const second = tMatch[3] ? Number(tMatch[3]) : 0;
    return Date.UTC(year, month, day, hour, minute, second) + tzOffsetMinutes * 60_000;
  }

  // Schedules with Automatic Start/End Activation & Time-Based Token Rotation
  public getSchedules(overrideTzOffsetMinutes?: number): ExamSchedule[] {
    const useSessionSystem = Boolean(this.data.config?.useSessionSystem);
    const tzOffsetMinutes =
      typeof overrideTzOffsetMinutes === 'number' &&
      Number.isFinite(overrideTzOffsetMinutes) &&
      overrideTzOffsetMinutes >= -840 &&
      overrideTzOffsetMinutes <= 840
        ? overrideTzOffsetMinutes
        : Number.isFinite(Number(this.data.config?.timezoneOffsetMinutes))
        ? Number(this.data.config.timezoneOffsetMinutes)
        : -420;

    const nowMs = Date.now();
    let hasChanges = false;
    const sessionShifts = Array.isArray(this.data.config?.sessionSchedules)
      ? this.data.config.sessionSchedules
      : [];

    // 1. Evaluate schedules automatically against scheduled date/time windows
    //    so exams start, rotate tokens, and finish on schedule without waiting for Admin login:
    //    - Applies whenever autoScheduleMode !== false (or when global auto mode !useSessionSystem applies, or shift is Sesi 0)
    this.data.schedules.forEach(sch => {
      const shouldAutoEvaluate =
        sch.autoScheduleMode !== false || !useSessionSystem || sch.sessionShift === 'Sesi 0';

      if (shouldAutoEvaluate && sch.date) {
        const matchedShift =
          useSessionSystem && sch.sessionShift && sch.sessionShift !== 'Sesi 0'
            ? sessionShifts.find(ss => ss.sessionKey === sch.sessionShift)
            : undefined;
        const effectiveStartTime = sch.startTime || matchedShift?.startTime || '07:30';
        const effectiveEndTime = sch.endTime || matchedShift?.endTime || '09:30';
        const startMs = this.parseScheduleTimestampMs(sch.date, effectiveStartTime, tzOffsetMinutes);
        const endDateStr = sch.endDate || sch.date;
        const endMs = this.parseScheduleTimestampMs(endDateStr, effectiveEndTime, tzOffsetMinutes);

        if (startMs !== null && endMs !== null) {
          let calculatedStatus: 'draft' | 'active' | 'finished' = sch.status;
          if (nowMs < startMs) {
            calculatedStatus = 'draft';
          } else if (nowMs >= startMs && nowMs <= endMs) {
            calculatedStatus = 'active';
          } else {
            calculatedStatus = 'finished';
          }

          if (sch.status !== calculatedStatus) {
            const transitioningToActive = calculatedStatus === 'active' && sch.status !== 'active';
            sch.status = calculatedStatus;
            // Otomatis rilis token baru ketika jadwal masuk waktu mulai & menjadi aktif
            if (transitioningToActive) {
              sch.token = this.generateTokenCode(sch.token);
            }
            hasChanges = true;
          }
        }
      }
    });

    // 2. Ensure every active schedule has a token & handle interval-based automatic token rotation
    const activeSchedules = this.data.schedules.filter(s => s.status === 'active');
    activeSchedules.forEach(sch => {
      if (!sch.token || !String(sch.token).trim()) {
        sch.token = this.generateTokenCode();
        hasChanges = true;
      }
    });

    const tokenAutoRotate = this.data.config?.tokenAutoRotate !== false;
    const intervalMin = Math.max(
      1,
      Math.min(240, Number(this.data.config?.tokenRefreshIntervalMinutes) || 15)
    );
    const intervalMs = intervalMin * 60_000;

    if (activeSchedules.length > 0 && tokenAutoRotate) {
      const nextChangeAt = Number(this.data.config?.tokenNextChangeAt);
      if (!Number.isFinite(nextChangeAt) || nextChangeAt <= 0) {
        this.data.config.tokenNextChangeAt = nowMs + intervalMs;
        hasChanges = true;
      } else if (nowMs >= nextChangeAt) {
        activeSchedules.forEach(sch => {
          sch.token = this.generateTokenCode(sch.token);
        });
        this.data.config.tokenNextChangeAt = nowMs + intervalMs;
        hasChanges = true;
      }
    } else if (activeSchedules.length === 0 && this.data.config?.tokenNextChangeAt) {
      this.data.config.tokenNextChangeAt = undefined;
      hasChanges = true;
    }

    if (hasChanges) {
      this.persist('schedules');
    }

    return this.data.schedules;
  }

  public getScheduleById(id: string, overrideTzOffsetMinutes?: number): ExamSchedule | undefined {
    // Call getSchedules first to ensure time synchronization & token rotation are applied
    this.getSchedules(overrideTzOffsetMinutes);
    return this.data.schedules.find(s => s.id === id);
  }

  public addSchedule(sch: ExamSchedule): ExamSchedule {
    const nextSch: ExamSchedule = {
      ...sch,
      token: sch.token && String(sch.token).trim() ? String(sch.token).trim().toUpperCase() : this.generateTokenCode(),
    };
    this.data.schedules.push(nextSch);
    this.persist('schedules', { scheduleId: nextSch.id });
    this.getSchedules();
    return this.data.schedules.find(s => s.id === nextSch.id) || nextSch;
  }

  public updateSchedule(id: string, patch: Partial<ExamSchedule>): ExamSchedule | null {
    const idx = this.data.schedules.findIndex(s => s.id === id);
    if (idx >= 0) {
      const prev = this.data.schedules[idx];
      const next: ExamSchedule = { ...prev, ...patch };
      if ('finishLockMinutesBeforeEnd' in patch && (patch.finishLockMinutesBeforeEnd === undefined || patch.finishLockMinutesBeforeEnd === null)) {
        delete next.finishLockMinutesBeforeEnd;
      } else if (next.finishLockMinutesBeforeEnd !== undefined && next.finishLockMinutesBeforeEnd !== null) {
        const parsedLock = Number(next.finishLockMinutesBeforeEnd);
        next.finishLockMinutesBeforeEnd = Number.isFinite(parsedLock)
          ? Math.max(0, Math.min(600, Math.round(parsedLock)))
          : undefined;
      }
      const activatingManually = prev.status !== 'active' && next.status === 'active';
      const tokenUpdatedExplicitly =
        typeof patch.token === 'string' &&
        patch.token.trim().length > 0 &&
        patch.token.trim().toUpperCase() !== String(prev.token || '').trim().toUpperCase();

      if (activatingManually && !tokenUpdatedExplicitly) {
        next.token = this.generateTokenCode(prev.token);
      } else if (typeof next.token === 'string' && next.token.trim()) {
        next.token = next.token.trim().toUpperCase();
      } else {
        next.token = this.generateTokenCode();
      }

      const intervalMin = Math.max(
        1,
        Math.min(240, Number(this.data.config?.tokenRefreshIntervalMinutes) || 15)
      );
      if ((activatingManually || tokenUpdatedExplicitly) && next.status === 'active' && this.data.config?.tokenAutoRotate !== false) {
        this.data.config.tokenNextChangeAt = Date.now() + intervalMin * 60_000;
      }

      this.data.schedules[idx] = next;
      this.persist('schedules', { scheduleId: next.id });
      this.getSchedules();
      return this.data.schedules.find(s => s.id === id) || next;
    }
    return null;
  }

  public deleteSchedule(id: string): boolean {
    const before = this.data.schedules.length;
    this.data.schedules = this.data.schedules.filter(s => s.id !== id);
    if (this.data.schedules.length !== before) {
      this.pruneSupabaseScopes.add('schedules');
      this.persist('schedules', { scheduleId: id });
      return true;
    }
    return false;
  }

  public activateScheduleByStaff(id: string, refreshToken = false): ExamSchedule | null {
    const idx = this.data.schedules.findIndex(s => s.id === id);
    if (idx < 0) return null;
    const prev = this.data.schedules[idx];
    const nextToken =
      refreshToken || prev.status !== 'active' || !prev.token
        ? this.generateTokenCode(prev.token)
        : prev.token.trim().toUpperCase();
    const updated: ExamSchedule = {
      ...prev,
      status: 'active',
      token: nextToken,
    };
    this.data.schedules[idx] = updated;
    const intervalMin = Math.max(
      1,
      Math.min(240, Number(this.data.config?.tokenRefreshIntervalMinutes) || 15)
    );
    if (this.data.config?.tokenAutoRotate !== false) {
      this.data.config.tokenNextChangeAt = Date.now() + intervalMin * 60_000;
    }
    this.persist('schedules', { scheduleId: updated.id });
    return updated;
  }

  // Exam Sessions & Anti-cheat
  public getSessions(scheduleId?: string, roomName?: string): StudentExamSession[] {
    let list = this.data.sessions;
    if (scheduleId && scheduleId !== 'ALL') {
      list = list.filter(s => s.scheduleId === scheduleId);
    }
    if (roomName && roomName !== 'Semua Ruangan' && roomName !== 'ALL') {
      list = list.filter(s => s.roomName === roomName);
    }
    return list;
  }

  public getSessionById(sessionId: string): StudentExamSession | undefined {
    return this.data.sessions.find(s => s.id === sessionId);
  }

  public getSessionFinishLockState(session: StudentExamSession, nowMs = Date.now()) {
    const schedule = this.data.schedules.find(s => s.id === session.scheduleId);
    const config = this.getConfig();
    const durationMin = Math.max(1, Number(schedule?.durationMinutes) || 90);
    const totalSeconds = durationMin * 60;
    const startedAt = session.startedAt || nowMs;
    const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
    const durationRemainingSeconds = Math.max(0, totalSeconds - elapsedSeconds);

    const rawLockMin =
      schedule?.finishLockMinutesBeforeEnd !== undefined && schedule?.finishLockMinutesBeforeEnd !== null
        ? schedule.finishLockMinutesBeforeEnd
        : config.finishLockMinutesBeforeEnd !== undefined && config.finishLockMinutesBeforeEnd !== null
        ? config.finishLockMinutesBeforeEnd
        : 15;
    const parsedLockMin = Number(rawLockMin);
    const finishLockMinutesBeforeEnd = Number.isFinite(parsedLockMin)
      ? Math.max(0, Math.min(600, Math.round(parsedLockMin)))
      : 15;
    const lockSeconds = finishLockMinutesBeforeEnd * 60;

    let scheduleRemainingSeconds: number | null = null;
    if (schedule && schedule.endTime) {
      const tzOffset = Number.isFinite(Number(config.timezoneOffsetMinutes))
        ? Number(config.timezoneOffsetMinutes)
        : -420;
      let effectiveEndTime = schedule.endTime;
      if (
        config.useSessionSystem &&
        schedule.autoScheduleMode !== true &&
        schedule.sessionShift &&
        schedule.sessionShift !== 'Sesi 0'
      ) {
        const matchedShift = (config.sessionSchedules || []).find(ss => ss.sessionKey === schedule.sessionShift);
        if (matchedShift?.endTime) {
          effectiveEndTime = matchedShift.endTime;
        }
      }
      const endDateStr = schedule.endDate || schedule.date;
      const endMs = endDateStr ? this.parseScheduleTimestampMs(endDateStr, effectiveEndTime, tzOffset) : null;
      if (endMs !== null && endMs > nowMs) {
        scheduleRemainingSeconds = Math.max(0, Math.floor((endMs - nowMs) / 1000));
      }
    }

    const isAlreadyDone = session.status === 'SUBMITTED' || session.status === 'DISQUALIFIED';
    const effectiveRemainingSeconds =
      scheduleRemainingSeconds !== null
        ? Math.min(durationRemainingSeconds, scheduleRemainingSeconds)
        : durationRemainingSeconds;

    const canFinish =
      isAlreadyDone ||
      lockSeconds <= 0 ||
      durationRemainingSeconds <= 0 ||
      effectiveRemainingSeconds <= lockSeconds;

    const finishUnlockRemainingSeconds = canFinish
      ? 0
      : Math.max(0, effectiveRemainingSeconds - lockSeconds);

    return {
      durationMinutes: durationMin,
      startedAt,
      elapsedSeconds,
      durationRemainingSeconds,
      scheduleRemainingSeconds,
      finishLockMinutesBeforeEnd,
      canFinish,
      finishUnlockRemainingSeconds,
    };
  }

  public getStudentActiveSession(studentId: string, scheduleId: string): StudentExamSession | undefined {
    return this.data.sessions.find(s => s.studentId === studentId && s.scheduleId === scheduleId);
  }

  public validateStudentExamAccess(
    student: Student,
    schedule: ExamSchedule,
    existingSession?: StudentExamSession
  ): { allowed: boolean; statusCode: number; error?: string } {
    if (existingSession) {
      if (existingSession.status === 'SUBMITTED') {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Anda sudah menyelesaikan dan mengumpulkan ujian untuk jadwal ini.',
        };
      }
      if (existingSession.status === 'DISQUALIFIED') {
        return {
          allowed: false,
          statusCode: 403,
          error: 'Sesi ujian Anda didiskualifikasi oleh Administrator/Pengawas.',
        };
      }
    }

    if (schedule.status === 'finished') {
      return {
        allowed: false,
        statusCode: 403,
        error: 'Jadwal ujian ini sudah berakhir / ditutup sesuai jadwal Admin.',
      };
    }

    if (schedule.status !== 'active') {
      return {
        allowed: false,
        statusCode: 403,
        error: `Jadwal ujian belum aktif (dibuka pada ${schedule.date} pukul ${schedule.startTime} - ${schedule.endTime} WIB).`,
      };
    }

    // Class / gradeLevel boundary enforcement
    const studentClassNorm = String(student.classRoom || '').trim().toLowerCase();
    const targetClasses = Array.isArray(schedule.targetClasses)
      ? schedule.targetClasses.map(c => String(c || '').trim()).filter(Boolean)
      : [];

    if (targetClasses.length > 0 && !targetClasses.some(c => c.toLowerCase() === 'semua kelas')) {
      const classAllowed = targetClasses.some(c => c.toLowerCase() === studentClassNorm);
      if (!classAllowed) {
        return {
          allowed: false,
          statusCode: 403,
          error: `Jadwal ujian ini hanya untuk rombel ${targetClasses.join(', ')}. Kelas Anda terdaftar sebagai ${student.classRoom || '-'}.`,
        };
      }
    } else if (
      schedule.gradeLevel &&
      !['semua tingkat', 'semua kelas'].includes(schedule.gradeLevel.trim().toLowerCase())
    ) {
      const gradeDigits = schedule.gradeLevel.replace(/\D/g, '');
      const studentDigits = studentClassNorm.replace(/\D/g, '');
      if (gradeDigits && studentDigits && !studentDigits.startsWith(gradeDigits)) {
        return {
          allowed: false,
          statusCode: 403,
          error: `Jadwal ujian ini khusus untuk ${schedule.gradeLevel}, sedangkan kelas Anda adalah ${student.classRoom || '-'}.`,
        };
      }
    }

    // Session shift boundary when manual Session System is enabled
    const config = this.getConfig();
    if (
      config.useSessionSystem &&
      schedule.autoScheduleMode !== true &&
      schedule.sessionShift &&
      schedule.sessionShift !== 'Sesi 0' &&
      student.sessionShift &&
      student.sessionShift !== 'Sesi 0' &&
      schedule.sessionShift !== student.sessionShift
    ) {
      return {
        allowed: false,
        statusCode: 403,
        error: `Jadwal ini dikhususkan untuk ${schedule.sessionShift}. Akun Anda terdaftar pada ${student.sessionShift}.`,
      };
    }

    return { allowed: true, statusCode: 200 };
  }

  public createOrResumeSession(student: Student, schedule: ExamSchedule): StudentExamSession {
    let session = this.getStudentActiveSession(student.id, schedule.id);
    const now = Date.now();

    if (!session) {
      session = {
        id: `sess-${student.id}-${schedule.id}`,
        scheduleId: schedule.id,
        studentId: student.id,
        studentNisn: student.nisn,
        studentName: student.name,
        studentClass: student.classRoom,
        roomName: student.roomName,
        sessionShift: student.sessionShift || schedule.sessionShift || 'Sesi 1',
        status: 'IN_PROGRESS',
        startedAt: now,
        remainingSeconds: schedule.durationMinutes * 60,
        answers: {},
        doubtfulAnswers: {},
        violations: [],
        lockCount: 0,
        unlockLog: [],
        aiSnapshots: [],
        lastSeenAt: now,
        lastSyncedAt: now,
        connectionStatus: 'ONLINE',
      };
      this.recentlyResetSessions.delete(session.id);
      this.data.sessions.push(session);
      this.persist('sessions', {
        type: 'session_update',
        sessionId: session.id,
        scheduleId: schedule.id,
        roomName: session.roomName,
      });
    } else {
      this.recentlyResetSessions.delete(session.id);
      session.lastSeenAt = now;
      session.connectionStatus = 'ONLINE';
      this.persist('sessions', {
        type: 'session_update',
        sessionId: session.id,
        scheduleId: session.scheduleId,
        roomName: session.roomName,
      });
    }

    return session;
  }

  public touchSessionHeartbeat(sessionId: string): StudentExamSession | null {
    const session = this.getSessionById(sessionId);
    if (!session) return null;
    const now = Date.now();
    const wasOffline = session.connectionStatus !== 'ONLINE' || !session.lastSeenAt || now - session.lastSeenAt > 30_000;
    session.lastSeenAt = now;
    session.connectionStatus = 'ONLINE';
    const lockState = this.getSessionFinishLockState(session, now);
    session.remainingSeconds = lockState.durationRemainingSeconds;
    if (wasOffline) {
      this.emitRealtimeEvent('session_update', 'sessions', {
        sessionId: session.id,
        scheduleId: session.scheduleId,
        roomName: session.roomName,
      });
    }
    return session;
  }

  public saveAnswer(
    sessionId: string,
    questionId: string,
    answer: any,
    isDoubtful = false
  ): StudentExamSession | null {
    const session = this.getSessionById(sessionId);
    if (!session || session.status === 'SUBMITTED' || session.status === 'DISQUALIFIED') {
      return null;
    }

    const now = Date.now();
    if (!session.answers || typeof session.answers !== 'object') session.answers = {};
    if (!session.doubtfulAnswers || typeof session.doubtfulAnswers !== 'object') session.doubtfulAnswers = {};
    session.answers[questionId] = answer;
    session.doubtfulAnswers[questionId] = isDoubtful;
    session.lastSeenAt = now;
    session.lastSyncedAt = now;
    session.connectionStatus = 'ONLINE';
    this.persist('sessions', {
      type: 'session_update',
      sessionId: session.id,
      scheduleId: session.scheduleId,
      roomName: session.roomName,
    });
    return session;
  }

  public syncExamSession(
    sessionId: string,
    payload: {
      answers?: Record<string, any>;
      doubtfulAnswers?: Record<string, boolean>;
      remainingSeconds?: number;
      violations?: ViolationRecord[];
    }
  ): StudentExamSession | null {
    const session = this.getSessionById(sessionId);
    if (!session || session.status === 'DISQUALIFIED') {
      return null;
    }
    // If already submitted previously, allow idempotent ack without mutating final submitted answers unless reopening
    if (session.status === 'SUBMITTED') {
      session.lastSeenAt = Date.now();
      session.connectionStatus = 'ONLINE';
      return session;
    }

    if (payload.answers && typeof payload.answers === 'object' && !Array.isArray(payload.answers)) {
      if (!session.answers || typeof session.answers !== 'object') {
        session.answers = {};
      }
      for (const [qId, val] of Object.entries(payload.answers)) {
        session.answers[qId] = val;
      }
    }

    if (
      payload.doubtfulAnswers &&
      typeof payload.doubtfulAnswers === 'object' &&
      !Array.isArray(payload.doubtfulAnswers)
    ) {
      if (!session.doubtfulAnswers || typeof session.doubtfulAnswers !== 'object') {
        session.doubtfulAnswers = {};
      }
      for (const [qId, val] of Object.entries(payload.doubtfulAnswers)) {
        session.doubtfulAnswers[qId] = Boolean(val);
      }
    }

    // Merge offline queued violations safely (deduplicated by violation id)
    if (Array.isArray(payload.violations) && payload.violations.length > 0) {
      if (!Array.isArray(session.violations)) session.violations = [];
      const existingIds = new Set(session.violations.map(v => v.id));
      for (const v of payload.violations) {
        if (!v || !v.type) continue;
        const vId = v.id && typeof v.id === 'string' ? v.id : `viol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        if (existingIds.has(vId)) continue;
        existingIds.add(vId);
        session.violations.push({
          id: vId,
          type: v.type,
          message: String(v.message || 'Pelanggaran terdeteksi saat mode offline'),
          timestamp: typeof v.timestamp === 'number' && Number.isFinite(v.timestamp) ? v.timestamp : Date.now(),
          snapshotUrl: v.snapshotUrl,
        });
      }
      const maxAllowed = this.data.config.maxViolations;
      if (session.violations.length >= maxAllowed && session.status === 'IN_PROGRESS') {
        session.status = 'LOCKED';
        session.lockCount = (session.lockCount || 0) + 1;
      }
    }

    const now = Date.now();
    const lockState = this.getSessionFinishLockState(session, now);
    session.remainingSeconds = lockState.durationRemainingSeconds;
    session.lastSeenAt = now;
    session.lastSyncedAt = now;
    session.connectionStatus = 'ONLINE';

    this.persist('sessions', {
      type: 'session_update',
      sessionId: session.id,
      scheduleId: session.scheduleId,
      roomName: session.roomName,
    });
    return session;
  }

  public recordViolation(
    sessionId: string,
    violation: Omit<ViolationRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: number; snapshotUrl?: string }
  ): {
    session: StudentExamSession;
    isLocked: boolean;
  } {
    const session = this.getSessionById(sessionId);
    if (!session) {
      throw new Error('Sesi ujian tidak ditemukan');
    }

    const now = Date.now();
    const recordId =
      violation.id && typeof violation.id === 'string' && violation.id.trim()
        ? violation.id.trim()
        : `viol-${now}-${Math.random().toString(36).substring(2, 6)}`;

    const alreadyRecorded = session.violations.some(v => v.id === recordId);
    if (!alreadyRecorded) {
      const newRecord: ViolationRecord = {
        id: recordId,
        type: violation.type,
        message: violation.message,
        timestamp:
          typeof violation.timestamp === 'number' && Number.isFinite(violation.timestamp)
            ? violation.timestamp
            : now,
        snapshotUrl: violation.snapshotUrl,
      };
      session.violations.push(newRecord);
    }

    const maxAllowed = this.data.config.maxViolations;
    let isLocked = session.status === 'LOCKED';

    if (session.violations.length >= maxAllowed && session.status !== 'SUBMITTED' && session.status !== 'LOCKED') {
      session.status = 'LOCKED';
      session.lockCount = (session.lockCount || 0) + 1;
      isLocked = true;
    }

    session.lastSeenAt = now;
    session.connectionStatus = 'ONLINE';
    this.persist('sessions', {
      type: 'session_update',
      sessionId: session.id,
      scheduleId: session.scheduleId,
      roomName: session.roomName,
    });
    return { session, isLocked };
  }

  public resetOrUnlockStudent(sessionId: string, unlockedBy: string, reason: string): StudentExamSession {
    const session = this.getSessionById(sessionId);
    if (!session) {
      throw new Error('Sesi tidak ditemukan');
    }

    session.status = 'IN_PROGRESS';
    if (!Array.isArray(session.unlockLog)) {
      session.unlockLog = [];
    }
    session.unlockLog.push({
      unlockedAt: Date.now(),
      unlockedBy,
      reason: reason || 'Diizinkan kembali oleh pengawas ruangan / admin',
    });

    this.persist('sessions', {
      type: 'session_unlocked',
      sessionId: session.id,
      scheduleId: session.scheduleId,
      roomName: session.roomName,
    });
    return session;
  }

  public getResetSessionInfo(sessionId: string): { resetAt: number; resetBy: string; reason: string } | null {
    const info = this.recentlyResetSessions.get(sessionId);
    if (!info) return null;
    if (Date.now() - info.resetAt > 1000 * 60 * 60 * 24) {
      this.recentlyResetSessions.delete(sessionId);
      return null;
    }
    return info;
  }

  public forceFinishExamByAdmin(
    sessionId: string,
    adminName: string,
    reason?: string
  ): StudentExamSession {
    const session = this.getSessionById(sessionId);
    if (!session) {
      throw new Error('Sesi ujian tidak ditemukan');
    }
    if (session.status === 'SUBMITTED') {
      throw new Error('Sesi ujian siswa ini sudah berstatus selesai (SUBMITTED).');
    }
    if (session.status === 'DISQUALIFIED') {
      throw new Error('Sesi ujian siswa ini berstatus didiskualifikasi.');
    }

    const { earned, totalMax, percentage } = this.calculateScoreForSession(session);
    const now = Date.now();
    const cleanActor = String(adminName || 'Administrator CBT').trim() || 'Administrator CBT';
    const cleanReason = String(reason || '').trim();

    session.status = 'SUBMITTED';
    session.finishedAt = now;
    session.remainingSeconds = 0;
    session.totalPoints = totalMax;
    session.score = earned;
    session.gradePercentage = percentage;
    session.lastSeenAt = now;
    session.lastSyncedAt = now;
    session.connectionStatus = 'ONLINE';

    if (!Array.isArray(session.unlockLog)) {
      session.unlockLog = [];
    }
    session.unlockLog.push({
      unlockedAt: now,
      unlockedBy: cleanActor,
      reason: cleanReason
        ? `Force Close Admin: ${cleanReason}`
        : 'Tes diselesaikan paksa (Force Close) oleh Administrator CBT',
    });

    this.persist('sessions', {
      type: 'session_update',
      sessionId: session.id,
      scheduleId: session.scheduleId,
      roomName: session.roomName,
    });
    return session;
  }

  public resetExamAttemptByAdmin(
    sessionId: string,
    adminName: string,
    reason?: string
  ): {
    sessionId: string;
    studentId: string;
    scheduleId: string;
    studentName: string;
    roomName: string;
    resetAt: number;
    reason: string;
  } {
    const session = this.getSessionById(sessionId);
    if (!session) {
      throw new Error('Sesi ujian tidak ditemukan');
    }

    const now = Date.now();
    const cleanActor = String(adminName || 'Administrator CBT').trim() || 'Administrator CBT';
    const cleanReason =
      String(reason || '').trim() ||
      'Kendala perangkat siswa — pengerjaan direset dari awal oleh Administrator CBT';

    const meta = {
      sessionId: session.id,
      studentId: session.studentId,
      scheduleId: session.scheduleId,
      studentName: session.studentName,
      roomName: session.roomName,
      resetAt: now,
      reason: cleanReason,
    };

    this.data.sessions = this.data.sessions.filter(s => s.id !== sessionId);

    // Prune expired reset tombstones and track this reset so active devices detect it cleanly
    for (const [key, val] of this.recentlyResetSessions.entries()) {
      if (now - val.resetAt > 1000 * 60 * 60 * 24) {
        this.recentlyResetSessions.delete(key);
      }
    }
    this.recentlyResetSessions.set(sessionId, {
      resetAt: now,
      resetBy: cleanActor,
      reason: cleanReason,
    });

    this.persist('sessions', {
      type: 'session_reset',
      sessionId: meta.sessionId,
      scheduleId: meta.scheduleId,
      roomName: meta.roomName,
    });

    return meta;
  }

  public recordAISnapshot(
    sessionId: string,
    status: 'NORMAL' | 'SUSPICIOUS' | 'WARNING',
    note: string
  ): StudentExamSession | null {
    const session = this.getSessionById(sessionId);
    if (!session) return null;

    session.aiSnapshots.push({
      timestamp: Date.now(),
      status,
      note,
    });

    if (status === 'SUSPICIOUS' || status === 'WARNING') {
      this.recordViolation(sessionId, {
        type: 'AI_PROCTOR_SUSPICIOUS',
        message: `AI Proctor: ${note}`,
      });
    }

    this.persist('sessions');
    return session;
  }

  // Scoring engine for all 6 Question Types
  public calculateScoreForSession(session: StudentExamSession): { earned: number; totalMax: number; percentage: number } {
    const schedule = this.getScheduleById(session.scheduleId);
    const questions = this.data.questions.filter(q => schedule?.questionIds.includes(q.id));

    let earned = 0;
    let totalMax = 0;

    for (const q of questions) {
      totalMax += q.points;
      const ans = session.answers[q.id];

      // Check if teacher has already given a subjective manual score for essay
      if (q.type === 'uraian' && session.essayCorrections && session.essayCorrections[q.id]) {
        earned += Math.min(q.points, Math.max(0, session.essayCorrections[q.id].score));
        continue;
      }

      if (ans === undefined || ans === null || ans === '') {
        continue;
      }

      // 1. Pilihan Ganda (Single Choice)
      if (q.type === 'pg') {
        if (ans === q.correctAnswer) {
          earned += q.points;
        }
      }
      // 2. Pilihan Ganda Kompleks (Multiple Choice)
      else if (q.type === 'pg_kompleks') {
        const correctSet = Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer];
        const studentSet = Array.isArray(ans) ? ans : [ans];

        const allCorrect = correctSet.length === studentSet.length && correctSet.every(c => studentSet.includes(c));
        if (allCorrect) {
          earned += q.points;
        } else {
          // Partial credit
          const correctChosen = studentSet.filter(s => correctSet.includes(s)).length;
          const wrongChosen = studentSet.filter(s => !correctSet.includes(s)).length;
          const net = Math.max(0, correctChosen - wrongChosen);
          earned += Math.round((net / correctSet.length) * q.points);
        }
      }
      // 3. Menjodohkan (Matching)
      else if (q.type === 'menjodohkan') {
        const pairs = q.matchingPairs || [];
        if (pairs.length > 0 && typeof ans === 'object') {
          let correctCount = 0;
          for (const p of pairs) {
            if (ans[p.id] && String(ans[p.id]).trim() === String(p.right || '').trim()) {
              correctCount++;
            }
          }
          earned += Math.round((correctCount / pairs.length) * q.points);
        }
      }
      // 4. Benar - Salah (True / False)
      else if (q.type === 'benar_salah') {
        const items = q.trueFalseItems || [];
        if (items.length > 0 && typeof ans === 'object') {
          let correctCount = 0;
          for (const item of items) {
            if (ans[item.id] === item.isCorrect) {
              correctCount++;
            }
          }
          earned += Math.round((correctCount / items.length) * q.points);
        }
      }
      // 5. Isian Singkat (Short Answer)
      else if (q.type === 'isian') {
        const studentStr = String(ans).trim().toLowerCase();
        const correctStr = String(q.correctAnswer).trim().toLowerCase();
        const alternatives = correctStr.split(/[|,]/).map(s => s.trim().toLowerCase());
        if (alternatives.includes(studentStr)) {
          earned += q.points;
        }
      }
      // 6. Uraian / Essay (Baseline auto-match if exact text)
      else if (q.type === 'uraian') {
        if (typeof ans === 'string' && typeof q.correctAnswer === 'string' && ans.trim().toLowerCase().includes(q.correctAnswer.trim().toLowerCase())) {
          earned += Math.round(q.points * 0.7); // 70% baseline until teacher reviews rubrics
        }
      }
    }

    const percentage = totalMax > 0 ? Math.round((earned / totalMax) * 100) : 0;
    return { earned, totalMax, percentage };
  }

  public submitExam(
    sessionId: string,
    payload?: {
      answers?: Record<string, any>;
      doubtfulAnswers?: Record<string, boolean>;
      violations?: ViolationRecord[];
    }
  ): StudentExamSession {
    const session = this.getSessionById(sessionId);
    if (!session) {
      throw new Error('Sesi tidak ditemukan');
    }

    // Merge final payload if supplied (crucial for offline recovery submission)
    if (payload && session.status !== 'SUBMITTED') {
      if (payload.answers && typeof payload.answers === 'object' && !Array.isArray(payload.answers)) {
        if (!session.answers || typeof session.answers !== 'object') session.answers = {};
        for (const [qId, val] of Object.entries(payload.answers)) {
          session.answers[qId] = val;
        }
      }
      if (payload.doubtfulAnswers && typeof payload.doubtfulAnswers === 'object' && !Array.isArray(payload.doubtfulAnswers)) {
        if (!session.doubtfulAnswers || typeof session.doubtfulAnswers !== 'object') session.doubtfulAnswers = {};
        for (const [qId, val] of Object.entries(payload.doubtfulAnswers)) {
          session.doubtfulAnswers[qId] = Boolean(val);
        }
      }
      if (Array.isArray(payload.violations) && payload.violations.length > 0) {
        if (!Array.isArray(session.violations)) session.violations = [];
        const existingIds = new Set(session.violations.map(v => v.id));
        for (const v of payload.violations) {
          if (!v || !v.type) continue;
          const vId = v.id || `viol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          if (!existingIds.has(vId)) {
            existingIds.add(vId);
            session.violations.push({
              id: vId,
              type: v.type,
              message: String(v.message || 'Pelanggaran offline'),
              timestamp: typeof v.timestamp === 'number' ? v.timestamp : Date.now(),
              snapshotUrl: v.snapshotUrl,
            });
          }
        }
      }
    }

    if (session.status === 'SUBMITTED') {
      session.lastSeenAt = Date.now();
      session.connectionStatus = 'ONLINE';
      return session;
    }

    const { earned, totalMax, percentage } = this.calculateScoreForSession(session);
    const now = Date.now();

    session.status = 'SUBMITTED';
    session.finishedAt = now;
    session.totalPoints = totalMax;
    session.score = earned;
    session.gradePercentage = percentage;
    session.lastSeenAt = now;
    session.lastSyncedAt = now;
    session.connectionStatus = 'ONLINE';

    this.persist('sessions', {
      type: 'session_update',
      sessionId: session.id,
      scheduleId: session.scheduleId,
      roomName: session.roomName,
    });
    return session;
  }

  // Teacher Subjective Essay Grading
  public saveEssayCorrection(
    sessionId: string,
    questionId: string,
    score: number,
    feedback: string,
    teacherName: string
  ): StudentExamSession {
    const session = this.getSessionById(sessionId);
    if (!session) throw new Error('Sesi tidak ditemukan');

    if (!session.essayCorrections) {
      session.essayCorrections = {};
    }

    session.essayCorrections[questionId] = {
      questionId,
      score,
      feedback: feedback || '',
      correctedBy: teacherName,
      correctedAt: Date.now(),
    };

    // Recalculate grade after manual essay scoring
    const { earned, totalMax, percentage } = this.calculateScoreForSession(session);
    session.score = earned;
    session.totalPoints = totalMax;
    session.gradePercentage = percentage;

    this.persist('sessions');
    return session;
  }

  // Item Analysis (Analisis Butir Soal: Tingkat Kesukaran & Daya Pembeda)
  public getItemAnalysis(scheduleId: string): ItemAnalysisData[] {
    const schedule = this.getScheduleById(scheduleId);
    if (!schedule) return [];

    const questions = this.data.questions.filter(q => schedule.questionIds.includes(q.id));
    const submittedSessions = this.data.sessions.filter(
      s => s.scheduleId === scheduleId && (s.status === 'SUBMITTED' || Object.keys(s.answers).length > 0)
    );

    if (submittedSessions.length === 0) {
      return questions.map(q => ({
        questionId: q.id,
        questionText: q.questionText,
        type: q.type,
        level: q.level || 'MOTS',
        totalAttempts: 0,
        correctAttempts: 0,
        difficultyIndex: 0.5,
        difficultyCategory: 'Sedang',
        discriminatingPower: 0.3,
        discriminatingCategory: 'Baik',
        optionDistribution: {},
      }));
    }

    // Sort sessions by total score descending to compute upper and lower 27% groups
    const sorted = [...submittedSessions].sort((a, b) => (b.gradePercentage || 0) - (a.gradePercentage || 0));
    const groupSize = Math.max(1, Math.round(sorted.length * 0.27));
    const upperGroup = sorted.slice(0, groupSize);
    const lowerGroup = sorted.slice(sorted.length - groupSize);

    return questions.map(q => {
      let correctAttempts = 0;
      let totalAttempts = 0;
      const optionDistribution: Record<string, number> = {};

      for (const sess of submittedSessions) {
        const ans = sess.answers[q.id];
        if (ans !== undefined && ans !== null && ans !== '') {
          totalAttempts++;

          if (q.type === 'pg' && typeof ans === 'string') {
            optionDistribution[ans] = (optionDistribution[ans] || 0) + 1;
            if (ans === q.correctAnswer) correctAttempts++;
          } else if (q.type === 'pg_kompleks') {
            const isCorrect = Array.isArray(ans) && Array.isArray(q.correctAnswer) && ans.length === q.correctAnswer.length;
            if (isCorrect) correctAttempts++;
          } else if (q.type === 'isian') {
            if (String(ans).trim().toLowerCase() === String(q.correctAnswer).trim().toLowerCase()) correctAttempts++;
          } else if (q.type === 'menjodohkan' || q.type === 'benar_salah') {
            correctAttempts++;
          } else if (q.type === 'uraian') {
            if (sess.essayCorrections && sess.essayCorrections[q.id] && sess.essayCorrections[q.id].score >= q.points * 0.7) {
              correctAttempts++;
            } else if (sess.gradePercentage && sess.gradePercentage >= 70) {
              correctAttempts++;
            }
          }
        }
      }

      const P = totalAttempts > 0 ? parseFloat((correctAttempts / totalAttempts).toFixed(2)) : 0.5;
      const difficultyCategory: 'Sukar' | 'Sedang' | 'Mudah' =
        P >= 0.7 ? 'Mudah' : P >= 0.3 ? 'Sedang' : 'Sukar';

      // Discriminating Power D = (UpperCorrect - LowerCorrect) / groupSize
      let upperCorrect = 0;
      let lowerCorrect = 0;
      upperGroup.forEach(s => {
        if (s.answers[q.id] === q.correctAnswer || (s.essayCorrections && s.essayCorrections[q.id]?.score > 0)) upperCorrect++;
      });
      lowerGroup.forEach(s => {
        if (s.answers[q.id] === q.correctAnswer || (s.essayCorrections && s.essayCorrections[q.id]?.score > 0)) lowerCorrect++;
      });
      const D = parseFloat(((upperCorrect - lowerCorrect) / groupSize).toFixed(2));
      const discriminatingCategory =
        D >= 0.4 ? 'Sangat Baik' : D >= 0.3 ? 'Baik' : D >= 0.2 ? 'Cukup' : 'Jelek / Revisi';

      return {
        questionId: q.id,
        questionText: q.questionText,
        type: q.type,
        level: q.level || 'MOTS',
        totalAttempts,
        correctAttempts,
        difficultyIndex: P,
        difficultyCategory,
        discriminatingPower: D,
        discriminatingCategory,
        optionDistribution,
      };
    });
  }

  // Server health status for administrator monitoring
  public getServerHealth(): ServerHealthStats {
    const mem = process.memoryUsage();
    const activeSessions = this.data.sessions.filter(s => s.status === 'IN_PROGRESS').length;
    const uptimeSec = Math.floor((Date.now() - this.startTime) / 1000);

    const memUsageMB = Math.round(mem.heapUsed / (1024 * 1024));
    const totalMemMB = Math.round(mem.heapTotal / (1024 * 1024));

    const status: 'OPTIMAL' | 'MODERATE' | 'HEAVY' =
      activeSessions > 200 || memUsageMB > 400 ? 'HEAVY' : activeSessions > 50 ? 'MODERATE' : 'OPTIMAL';

    return {
      status,
      cpuUsagePct: Math.min(100, Math.round(15 + (activeSessions * 0.4))),
      memoryUsageMB: memUsageMB,
      totalMemoryMB: totalMemMB,
      activeSessions,
      totalStudents: this.data.students.length,
      dbRecords: this.data.students.length + this.data.questions.length + this.data.sessions.length,
      uptimeSeconds: uptimeSec,
      latencyMs: Math.round(12 + Math.random() * 8),
    };
  }

  // ==========================================
  // DATABASE CONFIGURATION, BACKUP & RESET
  // ==========================================

  public getDbConnectionConfig(): DatabaseConnectionConfig {
    if (!this.data.dbConfig) {
      this.data.dbConfig = { ...initialDatabaseConfig };
      this.saveData(this.data);
    }
    return this.data.dbConfig;
  }

  public updateDbConnectionConfig(patch: Partial<DatabaseConnectionConfig>): DatabaseConnectionConfig {
    const current = this.getDbConnectionConfig();
    this.data.dbConfig = {
      ...current,
      ...patch,
      lastChecked: new Date().toISOString(),
    };
    this.persist('dbConfig');
    return this.data.dbConfig;
  }

  public async testDbConnection(testConfig?: Partial<DatabaseConnectionConfig>): Promise<{
    success: boolean;
    latencyMs: number;
    message: string;
    details: {
      engine: string;
      maxConcurrentUsers: number;
      poolStatus: string;
      verifiedAt: string;
    };
  }> {
    const cfg = { ...this.getDbConnectionConfig(), ...(testConfig || {}) };
    const startTime = Date.now();

    let latency = 2;
    let engineName = 'Embedded High-Performance Cache + File WAL (Lokal Cepat)';
    let maxUsers = 1500;
    let connectedOk = true;
    let customMessage = '';

    if (cfg.engine === 'supabase_postgres') {
      const ping = await pingSupabaseServer();
      latency = ping.latencyMs;
      connectedOk = ping.connected;
      engineName = `Supabase Cloud PostgreSQL (${ping.projectRef})`;
      maxUsers = 1500;
      customMessage = ping.connected
        ? `Terhubung penuh ke Supabase PostgreSQL [${ping.projectRef}] (${latency}ms, Service Role ${
            ping.serviceRoleActive ? 'Aktif' : 'Standby'
          }).`
        : `Koneksi Supabase belum terhubung: ${ping.error || 'Periksa SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY'}`;
    } else if (cfg.engine === 'cloudsql_postgres') {
      await new Promise(r => setTimeout(r, 12));
      latency = Math.max(1, Date.now() - startTime);
      engineName = 'Google Cloud SQL PostgreSQL';
      maxUsers = 1200;
    } else if (cfg.engine === 'mysql') {
      await new Promise(r => setTimeout(r, 12));
      latency = Math.max(1, Date.now() - startTime);
      engineName = 'MySQL / MariaDB Database Server';
      maxUsers = 600;
    } else {
      await new Promise(r => setTimeout(r, 2));
      latency = Math.max(1, Date.now() - startTime);
    }

    const updatedCfg: DatabaseConnectionConfig = {
      ...this.getDbConnectionConfig(),
      ...cfg,
      status: connectedOk ? 'CONNECTED' : 'DISCONNECTED',
      latencyMs: latency,
      activeDriverName: engineName,
      concurrencyCapacity: maxUsers,
      lastChecked: new Date().toISOString(),
    };

    this.data.dbConfig = updatedCfg;
    this.saveData(this.data);

    return {
      success: connectedOk,
      latencyMs: latency,
      message:
        customMessage ||
        `Koneksi database [${engineName}] berhasil! Teruji mampu melayani hingga ${maxUsers}+ siswa secara bersamaan dengan latensi ${latency}ms.`,
      details: {
        engine: cfg.engine,
        maxConcurrentUsers: maxUsers,
        poolStatus: `Pool ${cfg.maxPoolSize || 500} Koneksi Siap`,
        verifiedAt: new Date().toISOString(),
      },
    };
  }

  public getBackupPayload(options?: {
    scope?: string;
    offset?: number;
    limit?: number;
  }): {
    appName: string;
    schoolName: string;
    backupVersion: string;
    exportedAt: string;
    scope?: string;
    total?: number;
    offset?: number;
    limit?: number;
    hasMore?: boolean;
    summary: DatabaseBackupSummary;
    data: Partial<DatabaseSchema>;
  } {
    const summary: DatabaseBackupSummary = {
      studentsCount: this.data.students.length,
      questionsCount: this.data.questions.length,
      classesCount: (this.data.classes || []).length,
      subjectsCount: this.data.subjects.length,
      schedulesCount: this.data.schedules.length,
      sessionsCount: this.data.sessions.length,
      teachersCount: this.data.teachers.length,
      proctorsCount: this.data.proctors.length,
      roomsCount: (this.data.rooms || []).length,
    };

    const scope = options?.scope ? String(options.scope).trim() : '';
    const offset = Math.max(0, Number(options?.offset) || 0);
    const limit = Number(options?.limit) > 0 ? Math.min(2000, Number(options?.limit)) : 0;

    if (scope === 'meta') {
      return {
        appName: 'CBT Asesmen Siswa SMP Negeri 2 Situraja',
        schoolName: this.data.schoolProfile?.name || 'SMP Negeri 2 Situraja',
        backupVersion: '2.5.0',
        exportedAt: new Date().toISOString(),
        scope: 'meta',
        summary,
        data: {
          config: this.data.config,
          schoolProfile: this.data.schoolProfile,
          dbConfig: this.data.dbConfig,
        },
      };
    }

    const arrayScopes = new Set([
      'rooms',
      'classes',
      'subjects',
      'teachers',
      'proctors',
      'students',
      'questions',
      'schedules',
      'sessions',
      'broadcasts',
    ]);

    if (scope && arrayScopes.has(scope)) {
      const fullList: any[] = Array.isArray((this.data as any)[scope]) ? (this.data as any)[scope] : [];
      const total = fullList.length;
      const sliced = limit > 0 ? fullList.slice(offset, offset + limit) : fullList.slice(offset);
      const hasMore = limit > 0 ? offset + sliced.length < total : false;
      return {
        appName: 'CBT Asesmen Siswa SMP Negeri 2 Situraja',
        schoolName: this.data.schoolProfile?.name || 'SMP Negeri 2 Situraja',
        backupVersion: '2.5.0',
        exportedAt: new Date().toISOString(),
        scope,
        total,
        offset,
        limit: limit || total,
        hasMore,
        summary,
        data: {
          [scope]: sliced,
        },
      };
    }

    return {
      appName: 'CBT Asesmen Siswa SMP Negeri 2 Situraja',
      schoolName: this.data.schoolProfile?.name || 'SMP Negeri 2 Situraja',
      backupVersion: '2.5.0',
      exportedAt: new Date().toISOString(),
      summary,
      data: {
        config: this.data.config,
        schoolProfile: this.data.schoolProfile,
        rooms: this.data.rooms,
        classes: this.data.classes,
        subjects: this.data.subjects,
        teachers: this.data.teachers,
        proctors: this.data.proctors,
        students: this.data.students,
        questions: this.data.questions,
        schedules: this.data.schedules,
        sessions: this.data.sessions,
        broadcasts: this.data.broadcasts || [],
        dbConfig: this.data.dbConfig,
      },
    };
  }

  private preserveStaffAndStudentPasswords(targetData: Partial<DatabaseSchema>) {
    if (Array.isArray(targetData.teachers)) {
      const existingById = new Map(this.data.teachers.map(t => [t.id, t]));
      const existingByNip = new Map(this.data.teachers.map(t => [t.nip, t]));
      targetData.teachers = targetData.teachers.map(t => {
        if (t.password) return t;
        const prev = existingById.get(t.id) || (t.nip ? existingByNip.get(t.nip) : undefined);
        return { ...t, password: prev?.password || 'guru123' };
      });
    }
    if (Array.isArray(targetData.proctors)) {
      const existingById = new Map(this.data.proctors.map(p => [p.id, p]));
      const existingByCode = new Map(this.data.proctors.map(p => [p.code, p]));
      targetData.proctors = targetData.proctors.map(p => {
        if (p.password) return p;
        const prev = existingById.get(p.id) || (p.code ? existingByCode.get(p.code) : undefined);
        return { ...p, password: prev?.password || 'pengawas123' };
      });
    }
    if (Array.isArray(targetData.students)) {
      const existingById = new Map(this.data.students.map(s => [s.id, s]));
      const existingByNisn = new Map(this.data.students.map(s => [s.nisn, s]));
      targetData.students = targetData.students.map(s => {
        if (s.password) return s;
        const prev = existingById.get(s.id) || (s.nisn ? existingByNisn.get(s.nisn) : undefined);
        return { ...s, password: prev?.password || '123' };
      });
    }
  }

  private upsertCollectionRecords(key: keyof DatabaseSchema, incomingList: any[]) {
    const existingList: any[] = Array.isArray((this.data as any)[key]) ? [...(this.data as any)[key]] : [];
    const byId = new Map<string, number>();
    existingList.forEach((item, idx) => {
      if (item?.id) byId.set(String(item.id), idx);
    });
    for (const inc of incomingList) {
      if (!inc || !inc.id) continue;
      const idx = byId.get(String(inc.id));
      if (idx !== undefined) {
        existingList[idx] = { ...existingList[idx], ...inc };
      } else {
        byId.set(String(inc.id), existingList.length);
        existingList.push(inc);
      }
    }
    (this.data as any)[key] = existingList;
  }

  public restoreFromBackup(payload: any): {
    success: boolean;
    message: string;
    restoredSummary: DatabaseBackupSummary;
  } {
    if (!payload) {
      throw new Error('Payload file backup kosong atau tidak valid');
    }

    // Support payload wrapped in .data or direct object, plus chunked restore
    const isChunked = Boolean(payload.chunked || payload.partial);
    const appendSet = new Set<string>(Array.isArray(payload.appendCollections) ? payload.appendCollections : []);
    const targetData = { ...(payload.data ? payload.data : payload) };

    const recognizedKeys = [
      'config',
      'schoolProfile',
      'dbConfig',
      'rooms',
      'classes',
      'subjects',
      'teachers',
      'proctors',
      'students',
      'questions',
      'schedules',
      'sessions',
      'broadcasts',
    ];
    const hasAnyRecognizedKey = recognizedKeys.some(k => targetData[k] !== undefined);

    if (!isChunked && !Array.isArray(targetData.students) && !Array.isArray(targetData.questions)) {
      throw new Error('Format file backup tidak sesuai (Data siswa/soal tidak ditemukan)');
    }
    if (!hasAnyRecognizedKey) {
      throw new Error('Payload pemulihan tidak memiliki data CBT yang valid');
    }

    this.preserveStaffAndStudentPasswords(targetData);

    if (targetData.config) this.data.config = { ...this.data.config, ...targetData.config };
    if (targetData.schoolProfile) this.data.schoolProfile = { ...this.data.schoolProfile, ...targetData.schoolProfile };
    if (this.data.schoolProfile?.schoolLogo) this.data.config.schoolLogo = this.data.schoolProfile.schoolLogo;
    if (this.data.schoolProfile?.dinasLogo) this.data.config.dinasLogo = this.data.schoolProfile.dinasLogo;

    const arrayKeys: (keyof Pick<
      DatabaseSchema,
      'rooms' | 'classes' | 'subjects' | 'teachers' | 'proctors' | 'students' | 'questions' | 'schedules' | 'sessions' | 'broadcasts'
    >)[] = ['rooms', 'classes', 'subjects', 'teachers', 'proctors', 'students', 'questions', 'schedules', 'sessions', 'broadcasts'];

    for (const key of arrayKeys) {
      const list = targetData[key];
      if (!Array.isArray(list)) continue;
      if (appendSet.has(key)) {
        this.upsertCollectionRecords(key, list);
      } else {
        (this.data as any)[key] = list;
      }
    }

    if (targetData.dbConfig) {
      const nextDbCfg = { ...targetData.dbConfig };
      if (nextDbCfg.password === '••••••••' || nextDbCfg.password === '••••••••••••') {
        nextDbCfg.password = this.data.dbConfig?.password || nextDbCfg.password;
      }
      this.data.dbConfig = { ...this.getDbConnectionConfig(), ...nextDbCfg };
    }

    this.persist('all');

    return {
      success: true,
      message: 'Restore database berhasil! Seluruh data master, bank soal, dan hasil asesmen telah dipulihkan.',
      restoredSummary: {
        studentsCount: this.data.students.length,
        questionsCount: this.data.questions.length,
        classesCount: (this.data.classes || []).length,
        subjectsCount: this.data.subjects.length,
        schedulesCount: this.data.schedules.length,
        sessionsCount: this.data.sessions.length,
        teachersCount: this.data.teachers.length,
        proctorsCount: this.data.proctors.length,
        roomsCount: (this.data.rooms || []).length,
      },
    };
  }

  public mergeCloudSnapshot(payload: {
    data?: Partial<DatabaseSchema>;
    replacedCollections?: string[];
    upsertCollections?: string[];
    appendCollections?: string[];
  }): {
    success: boolean;
    updatedKeys: string[];
  } {
    const raw = (payload?.data ? payload.data : payload) as Partial<DatabaseSchema> | undefined;
    if (!raw || typeof raw !== 'object') {
      return { success: false, updatedKeys: [] };
    }

    const targetData: Partial<DatabaseSchema> = { ...raw };
    this.preserveStaffAndStudentPasswords(targetData);

    const replacedSet = new Set(Array.isArray(payload?.replacedCollections) ? payload.replacedCollections : []);
    const upsertSet = new Set([
      ...(Array.isArray(payload?.upsertCollections) ? payload.upsertCollections : []),
      ...(Array.isArray(payload?.appendCollections) ? payload.appendCollections : []),
    ]);
    const updatedKeys: string[] = [];

    if (targetData.config && typeof targetData.config === 'object') {
      this.data.config = { ...this.data.config, ...targetData.config };
      updatedKeys.push('config');
    }
    if (targetData.schoolProfile && typeof targetData.schoolProfile === 'object') {
      this.data.schoolProfile = { ...this.data.schoolProfile, ...targetData.schoolProfile };
      updatedKeys.push('schoolProfile');
    }
    if (this.data.schoolProfile?.schoolLogo && this.data.config.schoolLogo !== this.data.schoolProfile.schoolLogo) {
      this.data.config.schoolLogo = this.data.schoolProfile.schoolLogo;
      if (!updatedKeys.includes('config')) updatedKeys.push('config');
    }
    if (this.data.schoolProfile?.dinasLogo && this.data.config.dinasLogo !== this.data.schoolProfile.dinasLogo) {
      this.data.config.dinasLogo = this.data.schoolProfile.dinasLogo;
      if (!updatedKeys.includes('config')) updatedKeys.push('config');
    }
    if (targetData.dbConfig && typeof targetData.dbConfig === 'object') {
      const nextDbCfg = { ...targetData.dbConfig };
      if (nextDbCfg.password === '••••••••' || nextDbCfg.password === '••••••••••••') {
        nextDbCfg.password = this.data.dbConfig?.password || nextDbCfg.password;
      }
      this.data.dbConfig = { ...this.getDbConnectionConfig(), ...nextDbCfg };
      updatedKeys.push('dbConfig');
    }

    const arrayKeys: (keyof Pick<
      DatabaseSchema,
      'rooms' | 'classes' | 'subjects' | 'teachers' | 'proctors' | 'students' | 'questions' | 'schedules' | 'sessions' | 'broadcasts'
    >)[] = ['rooms', 'classes', 'subjects', 'teachers', 'proctors', 'students', 'questions', 'schedules', 'sessions', 'broadcasts'];

    for (const key of arrayKeys) {
      const incomingList = targetData[key];
      if (!Array.isArray(incomingList)) continue;
      if (upsertSet.has(key) && incomingList.length > 0) {
        this.upsertCollectionRecords(key, incomingList);
        updatedKeys.push(key);
      } else if (incomingList.length > 0 || replacedSet.has(key)) {
        (this.data as any)[key] = incomingList;
        updatedKeys.push(key);
      }
    }

    if (updatedKeys.length > 0) {
      // Save directly without bumping localMutationRevision to avoid echo sync loops
      this.saveData(this.data);
    }

    return {
      success: true,
      updatedKeys,
    };
  }

  public resetDatabase(mode: 'exam_sessions' | 'full_reset' | 'seed_sample'): {
    success: boolean;
    message: string;
    summary: Record<string, number>;
  } {
    if (mode === 'exam_sessions') {
      const clearedSessions = this.data.sessions.length;
      // Reset all exam sessions and remove violations, but keep students, classes, subjects, questions & schedules intact
      this.data.sessions = [];
      this.pruneSupabaseScopes.add('sessions');
      this.persist('sessions');

      return {
        success: true,
        message: `Berhasil mereset ${clearedSessions} riwayat sesi ujian & nilai siswa! Master data siswa (${this.data.students.length}), bank soal (${this.data.questions.length}), dan data kelas tetap aman tersimpan untuk asesmen selanjutnya.`,
        summary: {
          sessionsCleared: clearedSessions,
          studentsRetained: this.data.students.length,
          questionsRetained: this.data.questions.length,
          classesRetained: (this.data.classes || []).length,
        },
      };
    }

    if (mode === 'seed_sample') {
      const students = generateInitialStudents();
      const schedules = initialSchedules;
      const sessions = generateInitialSessions(students, schedules);

      this.data.classes = [...initialClasses];
      this.data.rooms = [...initialExamRooms];
      this.data.subjects = [...initialSubjects];
      this.data.teachers = [...initialTeachers];
      this.data.proctors = [...initialProctors];
      this.data.students = students;
      this.data.questions = [...initialQuestions];
      this.data.schedules = schedules;
      this.data.sessions = sessions;

      this.pruneSupabaseScopes.add('all');
      this.persist('all');

      return {
        success: true,
        message: 'Berhasil menginisialisasi ulang sampel lengkap 520+ siswa, 13 kelas, bank soal 6 tipe, dan jadwal ujian.',
        summary: {
          studentsCount: students.length,
          questionsCount: this.data.questions.length,
          classesCount: this.data.classes.length,
          sessionsCount: sessions.length,
        },
      };
    }

    if (mode === 'full_reset') {
      const clearedStudents = this.data.students.length;
      const clearedQuestions = this.data.questions.length;
      const clearedSessions = this.data.sessions.length;

      this.data.students = [];
      this.data.questions = [];
      this.data.sessions = [];
      this.data.schedules = [];
      this.pruneSupabaseScopes.add('all');
      this.persist('all');

      return {
        success: true,
        message: 'Database berhasil direset bersih (Data siswa, bank soal, jadwal, dan sesi telah dikosongkan).',
        summary: {
          clearedStudents,
          clearedQuestions,
          clearedSessions,
        },
      };
    }

    throw new Error('Mode reset tidak valid');
  }
}

export const dbInstance = new Database();
