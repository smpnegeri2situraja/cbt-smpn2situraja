import {
  getCachedSupabaseUser,
  isSupabaseConfigured,
  isSupabaseUserEmailVerified,
  subscribeSupabaseAuth,
} from '../supabase.ts';
import { StudentExamSession } from '../types/cbt.ts';
import {
  applySnapshotToCloudMirror,
  buildCloudMirrorBackupPayload,
  ensureCloudMirrorHydrated,
  setServerlessRuntimeFlag,
  shouldUseCloudMirrorForReads,
} from './cloudMirror.ts';
import {
  chunkArrayByBytes,
  estimateJsonByteSize,
  parseApiJson,
  SAFE_VERCEL_CHUNK_BYTES,
  tryParseJsonResponse,
} from './httpSafe.ts';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  checkSupabaseSeedExists,
  deleteDocsFromSupabase,
  invalidateCachedStaffAccess,
  patchSessionInSupabase,
  pullAllCbtDataFromSupabase,
  resolveCurrentSupabaseStaffAccess,
  ResolvedSupabaseStaffAccess,
  saveConfigToSupabase,
  subscribeSupabaseCollections,
  SupabaseCollectionName,
  syncAllCbtDataToSupabase,
  syncStaffAccessDirectoryToSupabase,
  upsertDocsToSupabase,
} from './supabaseDb.ts';

export type SyncScope =
  | 'config'
  | 'schoolProfile'
  | 'dbConfig'
  | 'staff_access'
  | 'rooms'
  | 'classes'
  | 'subjects'
  | 'teachers'
  | 'proctors'
  | 'students'
  | 'questions'
  | 'schedules'
  | 'sessions'
  | 'broadcasts';

export interface SessionPatchQueueItem {
  id: string;
  patch: Record<string, any>;
  fallbackRecord?: any;
}

export interface CloudMutationInput {
  scopes?: SyncScope[];
  upserts?: { collection: SupabaseCollectionName; record: any }[];
  sessionPatches?: SessionPatchQueueItem[];
  deletes?: { collection: SupabaseCollectionName; id: string }[];
  immediate?: boolean;
}

export interface CloudCommitResult {
  syncedOnline: boolean;
  queued: boolean;
  error?: string;
}

export interface CloudSyncStatusSnapshot {
  online: boolean;
  engine: string;
  supabaseConfigured: boolean;
  supabaseAuthenticated: boolean;
  supabaseEmail: string | null;
  staffAuthorized: boolean;
  staffRoles: ('admin' | 'guru' | 'pengawas' | 'panitia')[];
  autoSyncEnabled: boolean;
  state: 'idle' | 'syncing' | 'synced' | 'offline' | 'awaiting_auth' | 'unauthorized' | 'disabled' | 'error';
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  realtimeListenerActive: boolean;
}

interface PendingCloudQueue {
  dirtyScopes: SyncScope[];
  upserts: { collection: SupabaseCollectionName; record: any }[];
  sessionPatches: SessionPatchQueueItem[];
  deletes: { collection: SupabaseCollectionName; id: string }[];
  lastSyncedAt?: string;
  lastError?: string | null;
}

const QUEUE_STORAGE_KEY = 'cbt_pending_cloud_sync_v1';
const AUTO_SYNC_PREF_KEY = 'cbt_auto_cloud_sync_enabled';
const ECHO_COOLDOWN_MS = 3500;
const SERVER_REVISION_POLL_MS = 10_000;

let started = false;
let currentEngine = 'supabase_postgres';
let isSyncing = false;
let isRestoringOrSeeding = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let inboundMergeTimer: ReturnType<typeof setTimeout> | null = null;
let serverRevisionTimer: ReturnType<typeof setInterval> | null = null;
let lastObservedServerRevision = 0;
let unsubscribeAuth: (() => void) | null = null;
let unsubscribeSnapshots: (() => void) | null = null;
let seedCheckedForUid: string | null = null;
let currentStaffAccess: ResolvedSupabaseStaffAccess = {
  authenticated: false,
  email: null,
  isBootstrappedAdmin: false,
  isAdmin: false,
  isPanitia: false,
  isTeacher: false,
  isProctor: false,
  roles: [],
};

const lastPushTimestampByCol = new Map<SupabaseCollectionName, number>();
const pendingInboundCollections = new Map<
  SupabaseCollectionName,
  { docs: any[]; isInitial: boolean }
>();
const statusSubscribers = new Set<(snap: CloudSyncStatusSnapshot) => void>();

function readAutoSyncPref(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = window.localStorage.getItem(AUTO_SYNC_PREF_KEY);
    return val === null ? true : val !== 'false';
  } catch {
    return true;
  }
}

function loadQueue(): PendingCloudQueue {
  if (typeof window === 'undefined') {
    return { dirtyScopes: [], upserts: [], sessionPatches: [], deletes: [] };
  }
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return { dirtyScopes: [], upserts: [], sessionPatches: [], deletes: [] };
    const parsed = JSON.parse(raw);
    return {
      dirtyScopes: Array.isArray(parsed.dirtyScopes) ? parsed.dirtyScopes : [],
      upserts: Array.isArray(parsed.upserts) ? parsed.upserts : [],
      sessionPatches: Array.isArray(parsed.sessionPatches) ? parsed.sessionPatches : [],
      deletes: Array.isArray(parsed.deletes) ? parsed.deletes : [],
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : undefined,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
    };
  } catch {
    return { dirtyScopes: [], upserts: [], sessionPatches: [], deletes: [] };
  }
}

function saveQueue(q: PendingCloudQueue): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(q));
  } catch (err) {
    console.warn('Gagal menyimpan antrean sinkronisasi Supabase:', err);
  }
}

function getRecordDocId(col: SupabaseCollectionName, record: any): string | null {
  if (!record || typeof record !== 'object') return null;
  if (col === 'cbt_configs') {
    return String(record.id || record.configType || '').trim() || null;
  }
  return record.id ? String(record.id).trim() : null;
}

function computePendingCount(q: PendingCloudQueue): number {
  return q.dirtyScopes.length + q.upserts.length + q.sessionPatches.length + q.deletes.length;
}

function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function isVerifiedSupabaseAuth(): boolean {
  const user = getCachedSupabaseUser();
  return isSupabaseUserEmailVerified(user);
}

function hasAnyStaffPrivilege(): boolean {
  if (currentStaffAccess.isAdmin || currentStaffAccess.isPanitia || currentStaffAccess.isTeacher || currentStaffAccess.isProctor) {
    return true;
  }
  return getCachedSupabaseUser()?.email?.trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
}

function canSyncNow(): boolean {
  return (
    isSupabaseConfigured &&
    readAutoSyncPref() &&
    currentEngine === 'supabase_postgres' &&
    isOnline() &&
    isVerifiedSupabaseAuth()
  );
}

export function getCloudSyncSnapshot(): CloudSyncStatusSnapshot {
  const q = loadQueue();
  const online = isOnline();
  const autoSyncEnabled = readAutoSyncPref();
  const supabaseAuthenticated = isVerifiedSupabaseAuth();
  const staffAuthorized = supabaseAuthenticated && hasAnyStaffPrivilege();
  const pendingCount = computePendingCount(q);

  let state: CloudSyncStatusSnapshot['state'] = 'idle';
  if (!isSupabaseConfigured || !autoSyncEnabled || currentEngine !== 'supabase_postgres') {
    state = 'disabled';
  } else if (!online) {
    state = 'offline';
  } else if (!supabaseAuthenticated) {
    state = 'awaiting_auth';
  } else if (!staffAuthorized && currentStaffAccess.authenticated) {
    state = 'unauthorized';
  } else if (isSyncing) {
    state = 'syncing';
  } else if (q.lastError) {
    state = 'error';
  } else if (q.lastSyncedAt && pendingCount === 0) {
    state = 'synced';
  }

  return {
    online,
    engine: currentEngine,
    supabaseConfigured: isSupabaseConfigured,
    supabaseAuthenticated,
    supabaseEmail: getCachedSupabaseUser()?.email ?? null,
    staffAuthorized,
    staffRoles: currentStaffAccess.roles,
    autoSyncEnabled,
    state,
    pendingCount,
    lastSyncedAt: q.lastSyncedAt ?? null,
    lastError: q.lastError ?? null,
    realtimeListenerActive: Boolean(unsubscribeSnapshots),
  };
}

function emitStatus(): void {
  const snap = getCloudSyncSnapshot();
  statusSubscribers.forEach(cb => {
    try {
      cb(snap);
    } catch {
      // Ignore listener error
    }
  });
}

export function subscribeCloudSyncState(
  callback: (snapshot: CloudSyncStatusSnapshot) => void
): () => void {
  statusSubscribers.add(callback);
  callback(getCloudSyncSnapshot());
  return () => {
    statusSubscribers.delete(callback);
  };
}

export function setAutoCloudSyncEnabled(enabled: boolean): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUTO_SYNC_PREF_KEY, enabled ? 'true' : 'false');
    } catch {}
  }
  if (enabled) {
    void refreshCloudConnectionAndListeners();
    scheduleFlush(100);
  } else {
    teardownRealtimeListeners();
  }
  emitStatus();
}

export function updateCloudSyncEngine(engine: string): void {
  currentEngine = engine || 'supabase_postgres';
  if (currentEngine === 'supabase_postgres') {
    void refreshCloudConnectionAndListeners();
    scheduleFlush(150);
  } else {
    teardownRealtimeListeners();
  }
  emitStatus();
}

function scheduleFlush(delayMs = 1500): void {
  if (typeof window === 'undefined') return;
  if (flushTimer) {
    clearTimeout(flushTimer);
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushCloudSyncQueue();
  }, delayMs);
}

function enqueueMutation(input: CloudMutationInput): void {
  if (typeof window === 'undefined') return;
  const q = loadQueue();

  if (Array.isArray(input.upserts) && input.upserts.length > 0) {
    for (const item of input.upserts) {
      if (!item?.collection || !item?.record) continue;
      const docId = getRecordDocId(item.collection, item.record);
      if (docId) {
        q.upserts = q.upserts.filter(
          u => !(u.collection === item.collection && getRecordDocId(u.collection, u.record) === docId)
        );
        q.deletes = q.deletes.filter(
          d => !(d.collection === item.collection && d.id === docId)
        );
      }
      q.upserts.push({ collection: item.collection, record: item.record });
    }
  }

  if (Array.isArray(input.sessionPatches) && input.sessionPatches.length > 0) {
    for (const sp of input.sessionPatches) {
      if (!sp?.id) continue;
      const existingIdx = q.sessionPatches.findIndex(x => x.id === sp.id);
      if (existingIdx >= 0) {
        q.sessionPatches[existingIdx] = {
          id: sp.id,
          patch: { ...q.sessionPatches[existingIdx].patch, ...sp.patch },
          fallbackRecord: sp.fallbackRecord || q.sessionPatches[existingIdx].fallbackRecord,
        };
      } else {
        q.sessionPatches.push(sp);
      }
    }
  }

  if (Array.isArray(input.deletes) && input.deletes.length > 0) {
    for (const del of input.deletes) {
      if (!del?.collection || !del?.id) continue;
      const cleanId = String(del.id).trim();
      if (!cleanId) continue;
      q.upserts = q.upserts.filter(
        u => !(u.collection === del.collection && getRecordDocId(u.collection, u.record) === cleanId)
      );
      if (del.collection === 'sessions') {
        q.sessionPatches = q.sessionPatches.filter(sp => sp.id !== cleanId);
      }
      const exists = q.deletes.some(
        d => d.collection === del.collection && d.id === cleanId
      );
      if (!exists) {
        q.deletes.push({ collection: del.collection, id: cleanId });
      }
    }
  }

  if (Array.isArray(input.scopes) && input.scopes.length > 0) {
    for (const scope of input.scopes) {
      if (!q.dirtyScopes.includes(scope)) {
        q.dirtyScopes.push(scope);
      }
    }
  }

  saveQueue(q);
  emitStatus();
}

export function notifyCloudMutation(input: CloudMutationInput): void {
  if (typeof window === 'undefined') return;
  enqueueMutation(input);

  if (canSyncNow()) {
    scheduleFlush(input.immediate ? 400 : 1800);
  }
}

export async function commitCloudMutationOnline(input: CloudMutationInput): Promise<CloudCommitResult> {
  if (typeof window === 'undefined') {
    return { syncedOnline: false, queued: false };
  }
  enqueueMutation({ ...input, immediate: true });

  if (!canSyncNow()) {
    return { syncedOnline: false, queued: true };
  }

  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  let waitCount = 0;
  while (isSyncing && waitCount < 25) {
    await new Promise(r => setTimeout(r, 120));
    waitCount++;
  }

  const ok = await flushCloudSyncQueue();
  const snap = getCloudSyncSnapshot();
  return {
    syncedOnline: ok,
    queued: !ok,
    error: snap.lastError || undefined,
  };
}

function markPushed(col: SupabaseCollectionName): void {
  lastPushTimestampByCol.set(col, Date.now());
}

function mapScopeToCollection(scope: SyncScope): SupabaseCollectionName {
  if (scope === 'config' || scope === 'schoolProfile' || scope === 'dbConfig') {
    return 'cbt_configs';
  }
  return scope;
}

function canWriteCollectionToSupabase(
  colName: SupabaseCollectionName,
  op: 'upsert' | 'delete' = 'upsert'
): boolean {
  if (currentStaffAccess.isAdmin) return true;
  if (!hasAnyStaffPrivilege()) return false;

  if (op === 'delete') {
    if (
      colName === 'rooms' ||
      colName === 'classes' ||
      colName === 'subjects' ||
      colName === 'proctors' ||
      colName === 'students' ||
      colName === 'schedules'
    ) {
      return currentStaffAccess.isPanitia;
    }
    if (colName === 'questions') {
      return currentStaffAccess.isTeacher || currentStaffAccess.isPanitia;
    }
    return false;
  }

  switch (colName) {
    case 'rooms':
    case 'classes':
    case 'subjects':
    case 'proctors':
    case 'students':
      return currentStaffAccess.isPanitia;
    case 'questions':
    case 'schedules':
      return currentStaffAccess.isTeacher || currentStaffAccess.isPanitia;
    case 'broadcasts':
      return currentStaffAccess.isProctor || currentStaffAccess.isPanitia;
    case 'sessions':
      return currentStaffAccess.isProctor || currentStaffAccess.isTeacher || currentStaffAccess.isPanitia;
    default:
      return false;
  }
}

export async function flushCloudSyncQueue(): Promise<boolean> {
  if (!canSyncNow() || isSyncing) {
    emitStatus();
    return false;
  }

  const initialQ = loadQueue();
  if (computePendingCount(initialQ) === 0) {
    return true;
  }

  isSyncing = true;
  emitStatus();

  try {
    const batchWork = loadQueue();
    const pendingScopes = new Set<SyncScope>(batchWork.dirtyScopes);
    const pendingUpserts = [...batchWork.upserts];
    const pendingSessionPatches = [...batchWork.sessionPatches];
    const pendingDeletes = [...batchWork.deletes];

    saveQueue({
      dirtyScopes: [],
      upserts: [],
      sessionPatches: [],
      deletes: [],
      lastSyncedAt: batchWork.lastSyncedAt,
      lastError: null,
    });

    // 1. Deletes
    const deletesByCol = new Map<SupabaseCollectionName, string[]>();
    for (const del of pendingDeletes) {
      if (!canWriteCollectionToSupabase(del.collection, 'delete')) continue;
      const list = deletesByCol.get(del.collection) || [];
      list.push(del.id);
      deletesByCol.set(del.collection, list);
    }
    for (const [colName, ids] of deletesByCol.entries()) {
      markPushed(colName);
      await deleteDocsFromSupabase(colName, ids);
      markPushed(colName);
    }

    // 2. Targeted session patches
    if (canWriteCollectionToSupabase('sessions', 'upsert')) {
      for (const sp of pendingSessionPatches) {
        markPushed('sessions');
        await patchSessionInSupabase(sp.id, sp.patch, sp.fallbackRecord);
        markPushed('sessions');
      }
    }

    // 3. Explicit upserts
    const upsertsByCol = new Map<SupabaseCollectionName, any[]>();
    for (const item of pendingUpserts) {
      if (item.collection === 'sessions' && !currentStaffAccess.isAdmin) {
        if (currentStaffAccess.isProctor && item.record?.id) {
          markPushed('sessions');
          await patchSessionInSupabase(
            item.record.id,
            {
              status: item.record.status,
              unlockLog: item.record.unlockLog,
              lockCount: item.record.lockCount,
              violations: item.record.violations,
              lastSeenAt: item.record.lastSeenAt,
              lastSyncedAt: item.record.lastSyncedAt,
              connectionStatus: item.record.connectionStatus,
            },
            item.record
          );
          markPushed('sessions');
        }
        continue;
      }
      if (!canWriteCollectionToSupabase(item.collection, 'upsert')) continue;
      const list = upsertsByCol.get(item.collection) || [];
      list.push(item.record);
      upsertsByCol.set(item.collection, list);
    }
    for (const [colName, records] of upsertsByCol.entries()) {
      markPushed(colName);
      await upsertDocsToSupabase(colName, records);
      markPushed(colName);
    }

    if (
      currentStaffAccess.isAdmin &&
      (pendingScopes.has('staff_access') ||
        pendingScopes.has('teachers') ||
        pendingScopes.has('proctors') ||
        upsertsByCol.has('teachers') ||
        upsertsByCol.has('proctors') ||
        deletesByCol.has('teachers') ||
        deletesByCol.has('proctors'))
    ) {
      try {
        await syncStaffAccessDirectoryToSupabase();
      } catch (err) {
        console.warn('Gagal memperbarui direktori staff_access:', err);
      }
    }

    // 4. Bulk scope flushes
    const scopesWithoutStaffAccess = Array.from(pendingScopes).filter(
      s => s !== 'staff_access' && (s as string) !== 'local_passwords' && (s as string) !== 'admin_auth'
    );
    if (pendingScopes.has('staff_access') && currentStaffAccess.isAdmin) {
      await syncStaffAccessDirectoryToSupabase();
    }

    if (scopesWithoutStaffAccess.length > 0) {
      const hasConfigScopes =
        scopesWithoutStaffAccess.includes('config') ||
        scopesWithoutStaffAccess.includes('schoolProfile') ||
        scopesWithoutStaffAccess.includes('dbConfig');
      const allowedScopes = scopesWithoutStaffAccess.filter(s => {
        if (s === 'config' || s === 'schoolProfile' || s === 'dbConfig') {
          return currentStaffAccess.isAdmin;
        }
        return canWriteCollectionToSupabase(mapScopeToCollection(s), 'upsert');
      });

      if (allowedScopes.length > 0 || (currentStaffAccess.isAdmin && hasConfigScopes)) {
        const data = await fetchScopedBackupDataForSync(allowedScopes);

        for (const scope of allowedScopes) {
          if (scope === 'config' && data.config) {
            markPushed('cbt_configs');
            await saveConfigToSupabase('system', data.config);
          } else if (scope === 'schoolProfile' && data.schoolProfile) {
            markPushed('cbt_configs');
            await saveConfigToSupabase('schoolProfile', data.schoolProfile);
          } else if (scope === 'dbConfig' && data.dbConfig) {
            markPushed('cbt_configs');
            await saveConfigToSupabase('database', {
              ...data.dbConfig,
              password: '••••••••',
            });
          } else if (scope === 'sessions' && !currentStaffAccess.isAdmin) {
            const list = Array.isArray(data.sessions) ? (data.sessions as StudentExamSession[]) : [];
            const recentSessions = [...list]
              .sort((a, b) => (b.lastSyncedAt || b.startedAt || 0) - (a.lastSyncedAt || a.startedAt || 0))
              .slice(0, 20);
            for (const s of recentSessions) {
              if (!s?.id) continue;
              markPushed('sessions');
              if (currentStaffAccess.isProctor) {
                await patchSessionInSupabase(
                  s.id,
                  {
                    status: s.status,
                    unlockLog: s.unlockLog,
                    lockCount: s.lockCount,
                    violations: s.violations,
                    lastSeenAt: s.lastSeenAt,
                    lastSyncedAt: s.lastSyncedAt,
                    connectionStatus: s.connectionStatus,
                  },
                  s
                );
              } else if (currentStaffAccess.isTeacher) {
                await patchSessionInSupabase(s.id, {
                  essayCorrections: s.essayCorrections,
                  score: s.score,
                  totalPoints: s.totalPoints,
                  gradePercentage: s.gradePercentage,
                });
              }
            }
          } else {
            const colName = mapScopeToCollection(scope);
            const list = data[scope];
            if (Array.isArray(list) && list.length > 0) {
              markPushed(colName);
              await upsertDocsToSupabase(colName, list);
            }
          }
        }
      }
    }

    const afterQ = loadQueue();
    afterQ.lastSyncedAt = new Date().toISOString();
    afterQ.lastError = null;
    saveQueue(afterQ);
    emitStatus();

    if (computePendingCount(afterQ) > 0 && canSyncNow()) {
      scheduleFlush(1000);
    }
    return true;
  } catch (err: any) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const currentQ = loadQueue();
    for (const s of initialQ.dirtyScopes) {
      if (!currentQ.dirtyScopes.includes(s)) currentQ.dirtyScopes.push(s);
    }
    for (const u of initialQ.upserts) {
      const docId = getRecordDocId(u.collection, u.record);
      const alreadyQueued = docId
        ? currentQ.upserts.some(
            x => x.collection === u.collection && getRecordDocId(x.collection, x.record) === docId
          )
        : false;
      if (!alreadyQueued) currentQ.upserts.unshift(u);
    }
    for (const sp of initialQ.sessionPatches) {
      if (!currentQ.sessionPatches.some(x => x.id === sp.id)) {
        currentQ.sessionPatches.unshift(sp);
      }
    }
    for (const d of initialQ.deletes) {
      const alreadyQueued = currentQ.deletes.some(
        x => x.collection === d.collection && x.id === d.id
      );
      if (!alreadyQueued) currentQ.deletes.unshift(d);
    }
    currentQ.lastError = errMsg;
    saveQueue(currentQ);
    emitStatus();
    return false;
  } finally {
    isSyncing = false;
    emitStatus();
  }
}

const ALL_SYNC_ARRAY_COLS = [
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
] as const;

async function fetchScopedBackupDataForSync(scopes?: SyncScope[]): Promise<Record<string, any>> {
  await ensureCloudMirrorHydrated();
  if (shouldUseCloudMirrorForReads()) {
    return buildCloudMirrorBackupPayload().data;
  }

  const scopeSet = scopes ? new Set<string>(scopes) : null;
  const needMeta = !scopeSet || scopeSet.has('config') || scopeSet.has('schoolProfile') || scopeSet.has('dbConfig');
  const combined: Record<string, any> = {};

  if (needMeta) {
    const metaRes = await fetch('/api/db/backup?scope=meta');
    const metaJson = await parseApiJson<any>(metaRes, 'Gagal mengambil metadata snapshot lokal');
    const mData = metaJson?.data || {};
    if (mData.config) combined.config = mData.config;
    if (mData.schoolProfile) combined.schoolProfile = mData.schoolProfile;
    if (mData.dbConfig) combined.dbConfig = mData.dbConfig;
  }

  const targetCols = ALL_SYNC_ARRAY_COLS.filter(c => !scopeSet || scopeSet.has(c));
  for (const col of targetCols) {
    const collected: any[] = [];
    let offset = 0;
    let pageLimit = col === 'questions' || col === 'students' ? 60 : 200;
    let hasMore = true;

    while (hasMore) {
      const qs = new URLSearchParams({
        scope: col,
        offset: String(offset),
        limit: String(pageLimit),
      });
      const res = await fetch(`/api/db/backup?${qs.toString()}`);
      if (res.status === 413 && pageLimit > 10) {
        pageLimit = Math.max(10, Math.floor(pageLimit / 3));
        continue;
      }
      const part = await parseApiJson<any>(res, `Gagal mengambil snapshot ${col} lokal`);
      const list = Array.isArray(part?.data?.[col]) ? part.data[col] : [];
      collected.push(...list);
      hasMore = Boolean(part?.hasMore) && list.length > 0;
      offset += list.length;
    }

    combined[col] = collected;
  }

  return combined;
}

async function pushSyncMergeChunked(payload: {
  data: Record<string, any>;
  replacedCollections: string[];
  upsertCollections: string[];
}): Promise<string[]> {
  const { data, replacedCollections, upsertCollections } = payload;

  applySnapshotToCloudMirror(data, {
    replacedCollections,
    upsertCollections,
  });

  const replacedSet = new Set(replacedCollections);
  const upsertSet = new Set(upsertCollections);
  const chunks: Array<{ data: Record<string, any>; appendCollections: string[] }> = [];

  let currentMeta: Record<string, any> = {};
  for (const key of ['config', 'schoolProfile', 'dbConfig'] as const) {
    if (data[key] === undefined) continue;
    const candidate = { ...currentMeta, [key]: data[key] };
    if (Object.keys(currentMeta).length > 0 && estimateJsonByteSize(candidate) > SAFE_VERCEL_CHUNK_BYTES) {
      chunks.push({ data: currentMeta, appendCollections: [] });
      currentMeta = { [key]: data[key] };
    } else {
      currentMeta = candidate;
    }
  }
  if (Object.keys(currentMeta).length > 0) {
    chunks.push({ data: currentMeta, appendCollections: [] });
  }

  for (const col of ALL_SYNC_ARRAY_COLS) {
    const list = data[col];
    if (!Array.isArray(list)) continue;
    if (list.length === 0) {
      chunks.push({ data: { [col]: [] }, appendCollections: [] });
      continue;
    }
    const maxItems = col === 'questions' || col === 'students' ? 80 : 200;
    const batches = chunkArrayByBytes(list, SAFE_VERCEL_CHUNK_BYTES, maxItems);
    batches.forEach((batch, idx) => {
      chunks.push({
        data: { [col]: batch },
        appendCollections: idx > 0 ? [col] : [],
      });
    });
  }

  const updatedKeySet = new Set<string>();
  for (const chunk of chunks) {
    const cols = Object.keys(chunk.data);
    const chunkReplaced = cols.filter(c => replacedSet.has(c) && !chunk.appendCollections.includes(c));
    const chunkUpsert = Array.from(
      new Set([...cols.filter(c => upsertSet.has(c)), ...chunk.appendCollections])
    );
    const res = await fetch('/api/db/sync-merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: chunk.data,
        replacedCollections: chunkReplaced,
        upsertCollections: chunkUpsert,
        appendCollections: chunk.appendCollections,
      }),
    });
    if (res.ok) {
      const part = await tryParseJsonResponse<{ updatedKeys?: string[] }>(res);
      if (Array.isArray(part?.updatedKeys)) {
        part.updatedKeys.forEach(k => updatedKeySet.add(k));
      }
    }
  }

  return Array.from(updatedKeySet);
}

export async function forceFlushCloudSync(): Promise<boolean> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const ok = await flushCloudSyncQueue();
  if (canSyncNow()) {
    void refreshCloudConnectionAndListeners();
  }
  return ok;
}

function scheduleInboundMerge(): void {
  if (inboundMergeTimer) {
    clearTimeout(inboundMergeTimer);
  }
  inboundMergeTimer = setTimeout(() => {
    inboundMergeTimer = null;
    void applyInboundSnapshotsToLocal();
  }, 300);
}

async function applyInboundSnapshotsToLocal(): Promise<void> {
  if (pendingInboundCollections.size === 0 || isRestoringOrSeeding) return;

  const entries = Array.from(pendingInboundCollections.entries());
  pendingInboundCollections.clear();

  const patchData: Record<string, any> = {};
  const replacedCollections: string[] = [];
  const upsertCollections: string[] = [];
  const pendingQueue = loadQueue();
  const pendingScopeSet = new Set<string>(pendingQueue.dirtyScopes);

  for (const [colName, { docs, isInitial }] of entries) {
    const lastPush = lastPushTimestampByCol.get(colName) || 0;
    if (Date.now() - lastPush < ECHO_COOLDOWN_MS) {
      continue;
    }

    if (colName === 'cbt_configs') {
      const sys = docs.find(c => c.id === 'system' || c.configType === 'system')?.payload;
      const prof = docs.find(c => c.id === 'schoolProfile' || c.configType === 'schoolProfile')?.payload;
      const dbCfg = docs.find(c => c.id === 'database' || c.configType === 'database')?.payload;
      if (sys && !pendingScopeSet.has('config')) patchData.config = sys;
      if (prof && !pendingScopeSet.has('schoolProfile')) patchData.schoolProfile = prof;
      if (dbCfg && !pendingScopeSet.has('dbConfig')) patchData.dbConfig = dbCfg;
      continue;
    }

    if (pendingScopeSet.has(colName)) {
      continue;
    }

    const isRestrictedStaffCol =
      (colName === 'teachers' || (colName === 'proctors' && !currentStaffAccess.isAdmin && !currentStaffAccess.isPanitia)) &&
      !currentStaffAccess.isBootstrappedAdmin;

    if (docs.length > 0 && isRestrictedStaffCol) {
      patchData[colName] = docs;
      upsertCollections.push(colName);
    } else if (docs.length > 0 && !isRestrictedStaffCol) {
      patchData[colName] = docs;
      if (!isInitial && currentStaffAccess.isBootstrappedAdmin) {
        replacedCollections.push(colName);
      }
    } else if (docs.length === 0 && !isInitial && currentStaffAccess.isBootstrappedAdmin) {
      patchData[colName] = [];
      replacedCollections.push(colName);
    }
  }

  if (Object.keys(patchData).length === 0) return;

  try {
    const updatedKeys = await pushSyncMergeChunked({
      data: patchData,
      replacedCollections,
      upsertCollections,
    });
    if (updatedKeys.length === 0) return;

    const q = loadQueue();
    q.lastSyncedAt = new Date().toISOString();
    q.lastError = null;
    saveQueue(q);
    emitStatus();

    if (updatedKeys.includes('config')) {
      if (patchData.config) {
        window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: patchData.config }));
      } else {
        try {
          const cfgRes = await fetch('/api/config');
          const freshCfg = cfgRes.ok ? await tryParseJsonResponse(cfgRes) : null;
          if (freshCfg) {
            window.dispatchEvent(new CustomEvent('cbt_config_updated', { detail: freshCfg }));
          }
        } catch {}
      }
    }

    window.dispatchEvent(
      new CustomEvent('cbt_cloud_updated', {
        detail: { collections: updatedKeys },
      })
    );
  } catch (err) {
    console.warn('Gagal menerapkan pembaruan realtime Supabase ke cache lokal:', err);
  }
}

function teardownRealtimeListeners(): void {
  if (unsubscribeSnapshots) {
    try {
      unsubscribeSnapshots();
    } catch {}
    unsubscribeSnapshots = null;
  }
  if (serverRevisionTimer) {
    clearInterval(serverRevisionTimer);
    serverRevisionTimer = null;
  }
}

function startServerRevisionPoller(): void {
  if (serverRevisionTimer || typeof window === 'undefined') return;
  if (!hasAnyStaffPrivilege()) return;

  void (async () => {
    try {
      const res = await fetch('/api/db/revision');
      const data = res.ok ? await tryParseJsonResponse<any>(res) : null;
      if (typeof data?.revision === 'number') {
        lastObservedServerRevision = data.revision;
      }
    } catch {}
  })();

  serverRevisionTimer = setInterval(() => {
    if (!canSyncNow() || !hasAnyStaffPrivilege() || isSyncing || isRestoringOrSeeding) return;
    void (async () => {
      try {
        const res = await fetch(`/api/db/revision?since=${encodeURIComponent(String(lastObservedServerRevision))}`);
        const data = res.ok ? await tryParseJsonResponse<any>(res) : null;
        if (!data) return;
        const rev = Number(data?.revision) || 0;
        if (rev <= lastObservedServerRevision) return;

        lastObservedServerRevision = rev;
        const scopes = Array.isArray(data?.dirtyScopes) ? data.dirtyScopes : [];
        const changedSessionIds: string[] = Array.isArray(data?.changedSessionIds) ? data.changedSessionIds : [];
        const changedScheduleIds: string[] = Array.isArray(data?.changedScheduleIds) ? data.changedScheduleIds : [];

        const q = loadQueue();
        if (computePendingCount(q) > 0) return;

        if (
          scopes.includes('sessions') &&
          changedSessionIds.length > 0 &&
          (currentStaffAccess.isAdmin || currentStaffAccess.isProctor || currentStaffAccess.isTeacher)
        ) {
          const sRes = await fetch('/api/proctor/sessions');
          const allSessions = sRes.ok ? await tryParseJsonResponse<StudentExamSession[]>(sRes) : null;
          if (Array.isArray(allSessions)) {
            const changedSet = new Set(changedSessionIds);
            const matched = allSessions.filter(s => s?.id && changedSet.has(s.id));
            if (matched.length > 0) {
              notifyCloudMutation({
                sessionPatches: matched.map(s => ({
                  id: s.id,
                  patch: {
                    status: s.status,
                    unlockLog: s.unlockLog,
                    lockCount: s.lockCount,
                    violations: s.violations,
                    lastSeenAt: s.lastSeenAt,
                    lastSyncedAt: s.lastSyncedAt,
                    connectionStatus: s.connectionStatus,
                    score: s.score,
                    totalPoints: s.totalPoints,
                    gradePercentage: s.gradePercentage,
                  },
                  fallbackRecord: s,
                })),
              });
            }
          }
        }

        if (
          scopes.includes('broadcasts') &&
          (currentStaffAccess.isAdmin || currentStaffAccess.isProctor)
        ) {
          notifyCloudMutation({ scopes: ['broadcasts'] });
        }

        if (
          scopes.includes('schedules') &&
          changedScheduleIds.length > 0 &&
          (currentStaffAccess.isAdmin || currentStaffAccess.isTeacher)
        ) {
          const schRes = await fetch('/api/schedules');
          const allSch = schRes.ok ? await tryParseJsonResponse<any[]>(schRes) : null;
          if (Array.isArray(allSch)) {
            const schSet = new Set(changedScheduleIds);
            const matchedSch = allSch.filter(s => s?.id && schSet.has(s.id));
            if (matchedSch.length > 0) {
              notifyCloudMutation({
                upserts: matchedSch.map(record => ({ collection: 'schedules' as const, record })),
              });
            }
          }
        }
      } catch {
        // Ignore transient network errors
      }
    })();
  }, SERVER_REVISION_POLL_MS);
}

async function ensureSeedAndAttachListeners(): Promise<void> {
  if (!canSyncNow()) {
    teardownRealtimeListeners();
    emitStatus();
    return;
  }

  const user = getCachedSupabaseUser();
  const uid = user?.id || null;
  currentStaffAccess = await resolveCurrentSupabaseStaffAccess();
  emitStatus();

  if (!hasAnyStaffPrivilege()) {
    teardownRealtimeListeners();
    emitStatus();
    return;
  }

  if (uid && currentStaffAccess.isAdmin && seedCheckedForUid !== uid && !isRestoringOrSeeding) {
    seedCheckedForUid = uid;
    try {
      const exists = await checkSupabaseSeedExists();
      if (!exists && canSyncNow()) {
        isRestoringOrSeeding = true;
        isSyncing = true;
        emitStatus();
        const backupData = await fetchScopedBackupDataForSync();
        for (const col of [
          'cbt_configs',
          'staff_access',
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
        ] as SupabaseCollectionName[]) {
          markPushed(col);
        }
        const result = await syncAllCbtDataToSupabase({ data: backupData });
        const q = loadQueue();
        q.dirtyScopes = [];
        q.upserts = [];
        q.sessionPatches = [];
        q.deletes = [];
        q.lastSyncedAt = result.syncedAt;
        q.lastError = null;
        saveQueue(q);
      }
    } catch (err: any) {
      const q = loadQueue();
      q.lastError = err instanceof Error ? err.message : String(err);
      saveQueue(q);
    } finally {
      isRestoringOrSeeding = false;
      isSyncing = false;
      emitStatus();
    }
  }

  if (!unsubscribeSnapshots && canSyncNow() && hasAnyStaffPrivilege()) {
    try {
      unsubscribeSnapshots = subscribeSupabaseCollections({
        onCollectionSnapshot: (colName, docs, isInitial) => {
          pendingInboundCollections.set(colName, { docs, isInitial });
          scheduleInboundMerge();
        },
        onCollectionError: (colName, err) => {
          const msg = err instanceof Error ? err.message : String(err);
          const q = loadQueue();
          if (!q.lastError && !msg.toLowerCase().includes('permission')) {
            q.lastError = `Realtime ${colName}: ${msg}`;
            saveQueue(q);
            emitStatus();
          }
        },
      });
      startServerRevisionPoller();
      emitStatus();
    } catch (err) {
      console.warn('Tidak dapat memulai listener realtime Supabase:', err);
    }
  }
}

export async function pullAndMergeAuthorizedCloudData(): Promise<void> {
  const user = getCachedSupabaseUser();
  if (typeof window === 'undefined' || !navigator.onLine || !isSupabaseConfigured || !isSupabaseUserEmailVerified(user)) {
    return;
  }
  try {
    currentStaffAccess = await resolveCurrentSupabaseStaffAccess();
    const pulled = await pullAllCbtDataFromSupabase();
    const d = pulled?.data || {};
    const patchData: Record<string, any> = {};
    const upsertCollections: string[] = [];

    if (d.config) patchData.config = d.config;
    if (d.schoolProfile) patchData.schoolProfile = d.schoolProfile;
    if (d.dbConfig) patchData.dbConfig = d.dbConfig;

    for (const colName of [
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
    ] as const) {
      const list = d[colName];
      if (Array.isArray(list) && list.length > 0) {
        patchData[colName] = list;
        if (colName === 'teachers' || colName === 'proctors') {
          upsertCollections.push(colName);
        }
      }
    }

    if (Object.keys(patchData).length > 0) {
      await pushSyncMergeChunked({
        data: patchData,
        replacedCollections: [],
        upsertCollections,
      });
    }
  } catch (err) {
    console.warn('Sinkronisasi awal data staf dari Supabase dilewati:', err);
  }
}

export async function refreshCloudConnectionAndListeners(): Promise<void> {
  if (!started) return;
  await ensureCloudMirrorHydrated();
  try {
    const res = await fetch('/api/db/config');
    const data = res.ok ? await tryParseJsonResponse<any>(res) : null;
    if (data?.isServerless) {
      setServerlessRuntimeFlag(true);
    }
    if (data?.config?.engine) {
      currentEngine = data.config.engine;
    }
  } catch {
    // Keep existing engine setting
  }

  if (canSyncNow()) {
    await ensureSeedAndAttachListeners();
    await flushCloudSyncQueue();
  } else {
    teardownRealtimeListeners();
    emitStatus();
  }
}

export function startCloudSyncEngine(): () => void {
  if (typeof window === 'undefined' || started) {
    return () => {};
  }
  started = true;
  void ensureCloudMirrorHydrated();

  const handleOnline = () => {
    emitStatus();
    void refreshCloudConnectionAndListeners();
  };

  const handleOffline = () => {
    teardownRealtimeListeners();
    emitStatus();
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  unsubscribeAuth = subscribeSupabaseAuth(user => {
    invalidateCachedStaffAccess();
    if (!user) {
      seedCheckedForUid = null;
      currentStaffAccess = {
        authenticated: false,
        email: null,
        isBootstrappedAdmin: false,
        isAdmin: false,
        isTeacher: false,
        isProctor: false,
        isPanitia: false,
        roles: [],
      };
      teardownRealtimeListeners();
      emitStatus();
      return;
    }
    emitStatus();
    if (canSyncNow()) {
      void refreshCloudConnectionAndListeners();
    }
  });

  void refreshCloudConnectionAndListeners();

  return () => {
    started = false;
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
    if (unsubscribeAuth) {
      unsubscribeAuth();
      unsubscribeAuth = null;
    }
    teardownRealtimeListeners();
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (inboundMergeTimer) {
      clearTimeout(inboundMergeTimer);
      inboundMergeTimer = null;
    }
  };
}
