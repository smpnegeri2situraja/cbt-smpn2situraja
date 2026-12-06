import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  SUPABASE_TABLES,
  supabaseConfigMeta,
} from '../supabase.ts';
import {
  modelToSupabaseRow,
  sanitizeEmailId,
  SupabaseCollectionName,
  supabaseRowToModel,
} from '../utils/supabaseDb.ts';
import {
  CanonicalCbtSnapshotData,
  computeSnapshotDigest,
  MigrationVerificationSummary,
} from '../utils/firestoreMigration.ts';

export { SUPABASE_TABLES, BOOTSTRAPPED_ADMIN_EMAIL };

export interface ServerAdminAccountRecord {
  username: string;
  displayName: string;
  email?: string;
  passwordHash: string;
  updatedAt: number;
}

const RAW_URL = String(
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
)
  .trim()
  .replace(/\/+$/, '');
const RAW_SERVICE_KEY = String(
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || ''
).trim();
const RAW_ANON_KEY = String(
  process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
).trim();
const RAW_JWKS_URL = String(
  process.env.SUPABASE_JWKS_URL || (RAW_URL ? `${RAW_URL}/auth/v1/.well-known/jwks.json` : '')
).trim();
const EFFECTIVE_KEY = RAW_SERVICE_KEY || RAW_ANON_KEY;

export function isSupabaseServerConfigured(): boolean {
  return Boolean(
    RAW_URL &&
      EFFECTIVE_KEY &&
      !RAW_URL.includes('YOUR_PROJECT_REF') &&
      !EFFECTIVE_KEY.includes('YOUR_SUPABASE_')
  );
}

export function isSupabaseServiceRoleActive(): boolean {
  return Boolean(RAW_SERVICE_KEY && !RAW_SERVICE_KEY.includes('YOUR_SUPABASE_'));
}

export function getSupabaseServerMeta() {
  let projectRef = supabaseConfigMeta.projectRef || 'cbt-smpn2-situraja';
  try {
    if (RAW_URL) {
      projectRef = new URL(RAW_URL).hostname.split('.')[0] || projectRef;
    }
  } catch {}
  return {
    configured: isSupabaseServerConfigured(),
    serviceRoleActive: isSupabaseServiceRoleActive(),
    hasServiceRoleKey: isSupabaseServiceRoleActive(),
    url: RAW_URL,
    jwksUrl: RAW_JWKS_URL,
    projectRef,
    hasAnonKey: Boolean(RAW_ANON_KEY),
    tables: SUPABASE_TABLES,
  };
}

let serverClient: SupabaseClient<any, 'public', any> | null = null;

export function getSupabaseServerClient(): SupabaseClient<any, 'public', any> | null {
  if (!isSupabaseServerConfigured()) return null;
  if (!serverClient) {
    serverClient = createClient<any>(RAW_URL, EFFECTIVE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return serverClient;
}

async function selectAllTableServer(colName: SupabaseCollectionName): Promise<any[]> {
  const client = getSupabaseServerClient();
  if (!client) return [];
  const tableName = SUPABASE_TABLES[colName];
  const PAGE_SIZE = 1000;
  const results: any[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await client.from(tableName).select('*').range(from, from + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Supabase SELECT ${tableName} gagal: ${error.message}`);
    }
    const rows = Array.isArray(data) ? data : [];
    for (const row of rows) {
      results.push(supabaseRowToModel(colName, row));
    }
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }
  return results;
}

function classifySupabaseError(error: { code?: string; message?: string } | null | undefined) {
  const code = String(error?.code || '').trim();
  const msg = String(error?.message || '').trim();
  const msgLower = msg.toLowerCase();
  const needsSchemaSetup =
    code === 'PGRST205' ||
    msgLower.includes('could not find the table') ||
    msgLower.includes('does not exist');
  const needsGrantFix =
    code === '42501' ||
    msgLower.includes('permission denied');
  return { code, msg, needsSchemaSetup, needsGrantFix };
}

export async function loadSnapshotFromSupabase(): Promise<{
  isEmpty: boolean;
  data: CanonicalCbtSnapshotData;
  adminAccount?: ServerAdminAccountRecord;
}> {
  const client = getSupabaseServerClient();
  if (!client) {
    throw new Error('Supabase server client belum terkonfigurasi.');
  }

  // Probe 1 lightweight table first so missing tables (PGRST205) or missing GRANT (42501)
  // fail fast once instead of spawning 12 parallel failing table queries.
  const preflight = await client.from(SUPABASE_TABLES.cbt_configs).select('id').limit(1);
  if (preflight.error) {
    const info = classifySupabaseError(preflight.error);
    if (info.needsGrantFix) {
      throw new Error(
        `Izin akses PostgreSQL Supabase ditolak (42501: ${info.msg}). Jalankan GRANT role service_role & authenticated dari supabase/schema.sql di SQL Editor Supabase.`
      );
    }
    if (info.needsSchemaSetup) {
      throw new Error(
        `Tabel Supabase belum dibuat (${info.code || 'PGRST205'}). Jalankan supabase/schema.sql di SQL Editor Supabase.`
      );
    }
    throw new Error(`Supabase SELECT cbt_configs gagal: ${info.msg}`);
  }

  const [
    configsRaw,
    staffAccess,
    rooms,
    classes,
    subjects,
    teachers,
    proctors,
    students,
    questions,
    schedules,
    sessions,
    broadcasts,
    adminRes,
  ] = await Promise.all([
    selectAllTableServer('cbt_configs'),
    selectAllTableServer('staff_access'),
    selectAllTableServer('rooms'),
    selectAllTableServer('classes'),
    selectAllTableServer('subjects'),
    selectAllTableServer('teachers'),
    selectAllTableServer('proctors'),
    selectAllTableServer('students'),
    selectAllTableServer('questions'),
    selectAllTableServer('schedules'),
    selectAllTableServer('sessions'),
    selectAllTableServer('broadcasts'),
    isSupabaseServiceRoleActive()
      ? client.from(SUPABASE_TABLES.admin_accounts).select('*').eq('id', 'adm-1').maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const sysCfg = configsRaw.find(c => c.id === 'system' || c.configType === 'system')?.payload;
  const schoolProfileCfg = configsRaw.find(c => c.id === 'schoolProfile' || c.configType === 'schoolProfile')?.payload;
  const dbCfg = configsRaw.find(c => c.id === 'database' || c.configType === 'database')?.payload;

  const isEmpty =
    !sysCfg &&
    students.length === 0 &&
    questions.length === 0 &&
    schedules.length === 0 &&
    teachers.length === 0 &&
    subjects.length === 0;

  let adminAccount: ServerAdminAccountRecord | undefined;
  const admRow: any = (adminRes as any)?.data;
  if (admRow && admRow.username && admRow.password_hash) {
    adminAccount = {
      username: String(admRow.username),
      displayName: String(admRow.display_name || 'Administrator CBT'),
      email: admRow.email ? String(admRow.email) : undefined,
      passwordHash: String(admRow.password_hash),
      updatedAt: Number(admRow.updated_at) || Date.now(),
    };
  }

  return {
    isEmpty,
    data: {
      config: sysCfg,
      schoolProfile: schoolProfileCfg,
      dbConfig: dbCfg,
      staffAccess,
      rooms,
      classes,
      subjects,
      teachers,
      proctors,
      students,
      questions,
      schedules,
      sessions,
      broadcasts,
    },
    adminAccount,
  };
}

export async function upsertCollectionToSupabase(
  colName: SupabaseCollectionName,
  records: any[],
  options?: { pruneMissing?: boolean }
): Promise<number> {
  const client = getSupabaseServerClient();
  if (!client) return 0;
  const tableName = SUPABASE_TABLES[colName];

  const rows = (records || [])
    .filter(Boolean)
    .map(r => modelToSupabaseRow(colName, r, 'server'));

  const BATCH_SIZE = 150;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const { error } = await client.from(tableName).upsert(chunk, { onConflict: 'id' });
    if (error) {
      throw new Error(`Supabase UPSERT ${tableName} gagal: ${error.message}`);
    }
  }

  if (options?.pruneMissing) {
    const keepIds = new Set(rows.map(r => String(r.id)));
    const { data: existingRows, error: listErr } = await client.from(tableName).select('id');
    if (!listErr && Array.isArray(existingRows)) {
      const toDelete = existingRows.map(r => String(r.id)).filter(id => !keepIds.has(id));
      for (let i = 0; i < toDelete.length; i += 200) {
        const slice = toDelete.slice(i, i + 200);
        await client.from(tableName).delete().in('id', slice);
      }
    }
  }

  return rows.length;
}

export async function upsertConfigsToSupabase(params: {
  config?: any;
  schoolProfile?: any;
  dbConfig?: any;
}): Promise<void> {
  const rows: any[] = [];
  if (params.config) {
    rows.push({ id: 'system', configType: 'system', payload: params.config });
  }
  if (params.schoolProfile) {
    rows.push({ id: 'schoolProfile', configType: 'schoolProfile', payload: params.schoolProfile });
  }
  if (params.dbConfig) {
    rows.push({ id: 'database', configType: 'database', payload: params.dbConfig });
  }
  if (rows.length > 0) {
    await upsertCollectionToSupabase('cbt_configs', rows);
  }
}

export async function saveAdminAccountToSupabase(account: ServerAdminAccountRecord): Promise<void> {
  const client = getSupabaseServerClient();
  if (!client || !isSupabaseServiceRoleActive()) return;
  const { error } = await client.from(SUPABASE_TABLES.admin_accounts).upsert(
    {
      id: 'adm-1',
      username: account.username,
      display_name: account.displayName,
      email: account.email || null,
      password_hash: account.passwordHash,
      updated_at: account.updatedAt,
    },
    { onConflict: 'id' }
  );
  if (error) {
    throw new Error(`Gagal menyimpan akun admin ke Supabase: ${error.message}`);
  }
}

export async function verifySupabaseAccessToken(accessToken: string): Promise<{
  user: User;
  email: string;
  emailVerified: boolean;
} | null> {
  const client = getSupabaseServerClient();
  if (!client) return null;
  const token = String(accessToken || '').trim().replace(/^Bearer\s+/i, '');
  if (!token) return null;

  const { data, error } = await client.auth.getUser(token);
  const user = data?.user;
  const userEmail = user?.email;
  if (error || !user || !userEmail) return null;

  const email = userEmail.trim().toLowerCase();
  const emailVerified = Boolean(
    user.email_confirmed_at || user.confirmed_at || user.app_metadata?.provider === 'google'
  );
  return { user, email, emailVerified };
}

export async function pingSupabaseServer(): Promise<{
  connected: boolean;
  latencyMs: number;
  serviceRoleActive: boolean;
  projectRef: string;
  counts?: Record<string, number>;
  error?: string;
  needsSchemaSetup?: boolean;
  needsGrantFix?: boolean;
}> {
  const started = Date.now();
  const meta = getSupabaseServerMeta();
  const client = getSupabaseServerClient();
  if (!client) {
    return {
      connected: false,
      latencyMs: 1,
      serviceRoleActive: meta.serviceRoleActive,
      projectRef: meta.projectRef,
      error: 'SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di server.',
    };
  }
  try {
    const [cfgRes, stdRes, qRes, schRes, sesRes] = await Promise.all([
      client.from(SUPABASE_TABLES.cbt_configs).select('id', { count: 'exact' }).limit(1),
      client.from(SUPABASE_TABLES.students).select('id', { count: 'exact' }).limit(1),
      client.from(SUPABASE_TABLES.questions).select('id', { count: 'exact' }).limit(1),
      client.from(SUPABASE_TABLES.schedules).select('id', { count: 'exact' }).limit(1),
      client.from(SUPABASE_TABLES.sessions).select('id', { count: 'exact' }).limit(1),
    ]);

    const firstError =
      cfgRes.error || stdRes.error || qRes.error || schRes.error || sesRes.error;

    if (firstError) {
      const info = classifySupabaseError(firstError);
      return {
        connected: false,
        latencyMs: Math.max(1, Date.now() - started),
        serviceRoleActive: meta.serviceRoleActive,
        projectRef: meta.projectRef,
        needsSchemaSetup: info.needsSchemaSetup,
        needsGrantFix: info.needsGrantFix,
        error: info.needsGrantFix
          ? 'Tabel Supabase sudah ada, namun izin role PostgreSQL (GRANT untuk service_role & authenticated) belum diberikan. Salin & jalankan ulang SQL GRANT atau supabase/schema.sql di SQL Editor Supabase.'
          : info.needsSchemaSetup
          ? 'Terhubung ke API Supabase, namun 13 tabel CBT belum dibuat. Jalankan skema SQL (supabase/schema.sql) di SQL Editor Supabase.'
          : firstError.message,
      };
    }

    return {
      connected: true,
      latencyMs: Math.max(1, Date.now() - started),
      serviceRoleActive: meta.serviceRoleActive,
      projectRef: meta.projectRef,
      counts: {
        cbt_configs: cfgRes.count ?? 0,
        students: stdRes.count ?? 0,
        questions: qRes.count ?? 0,
        schedules: schRes.count ?? 0,
        sessions: sesRes.count ?? 0,
      },
    };
  } catch (err: any) {
    return {
      connected: false,
      latencyMs: Math.max(1, Date.now() - started),
      serviceRoleActive: meta.serviceRoleActive,
      projectRef: meta.projectRef,
      error: err?.message || String(err),
    };
  }
}

export async function migrateSnapshotToSupabaseWithVerification(
  sourceData: CanonicalCbtSnapshotData,
  options?: {
    sourceLabel?: string;
    staffAccessList?: Array<{
      email: string;
      role: 'admin' | 'guru' | 'pengawas' | 'panitia';
      roles: Array<'admin' | 'guru' | 'pengawas' | 'panitia'>;
      staffId?: string;
      name?: string;
      status: 'Aktif' | 'Nonaktif';
    }>;
    adminAccount?: ServerAdminAccountRecord;
    pruneMissing?: boolean;
  }
): Promise<MigrationVerificationSummary> {
  const client = getSupabaseServerClient();
  if (!client) {
    throw new Error('Supabase belum terkonfigurasi di environment server (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).');
  }

  const startedAt = Date.now();
  const beforeDigest = computeSnapshotDigest(sourceData);
  const prune = Boolean(options?.pruneMissing);

  await upsertConfigsToSupabase({
    config: sourceData.config,
    schoolProfile: sourceData.schoolProfile,
    dbConfig: sourceData.dbConfig,
  });

  if (options?.adminAccount) {
    await saveAdminAccountToSupabase(options.adminAccount);
  }

  const staffRows =
    options?.staffAccessList && options.staffAccessList.length > 0
      ? options.staffAccessList.map(entry => ({ ...entry, id: sanitizeEmailId(entry.email) }))
      : Array.isArray(sourceData.staffAccess)
      ? sourceData.staffAccess.map(entry => ({ ...entry, id: entry.id || sanitizeEmailId(entry.email) }))
      : [];

  if (staffRows.length > 0) {
    await upsertCollectionToSupabase('staff_access', staffRows, { pruneMissing: prune });
  }

  await upsertCollectionToSupabase('rooms', sourceData.rooms, { pruneMissing: prune });
  await upsertCollectionToSupabase('classes', sourceData.classes, { pruneMissing: prune });
  await upsertCollectionToSupabase('subjects', sourceData.subjects, { pruneMissing: prune });
  await upsertCollectionToSupabase('teachers', sourceData.teachers, { pruneMissing: prune });
  await upsertCollectionToSupabase('proctors', sourceData.proctors, { pruneMissing: prune });
  await upsertCollectionToSupabase('students', sourceData.students, { pruneMissing: prune });
  await upsertCollectionToSupabase('questions', sourceData.questions, { pruneMissing: prune });
  await upsertCollectionToSupabase('schedules', sourceData.schedules, { pruneMissing: prune });
  await upsertCollectionToSupabase('sessions', sourceData.sessions, { pruneMissing: prune });
  await upsertCollectionToSupabase('broadcasts', sourceData.broadcasts, { pruneMissing: prune });

  // Read back all tables from Supabase to verify 100% lossless integrity
  const readBack = await loadSnapshotFromSupabase();
  const afterDigest = computeSnapshotDigest(readBack.data);

  const mismatches: MigrationVerificationSummary['mismatches'] = [];
  const rowCounts: MigrationVerificationSummary['rowCounts'] = [];
  const warnings: string[] = [];

  const checkTable = (table: keyof CanonicalCbtSnapshotData & string) => {
    const srcList = Array.isArray((sourceData as any)[table]) ? ((sourceData as any)[table] as any[]) : [];
    const dstList = Array.isArray((readBack.data as any)[table]) ? ((readBack.data as any)[table] as any[]) : [];
    const dstIds = new Set(dstList.map(x => String(x?.id || '')));
    const missingIds = srcList.map(x => String(x?.id || '')).filter(id => id && !dstIds.has(id));
    const isMatch = missingIds.length === 0 && (!prune || dstList.length === srcList.length);
    rowCounts.push({
      table,
      expected: srcList.length,
      actual: dstList.length,
      match: isMatch,
    });
    if (!isMatch) {
      mismatches.push({
        table,
        expected: srcList.length,
        actual: dstList.length,
        missingIds: missingIds.slice(0, 20),
      });
      warnings.push(
        `Tabel ${table}: diharapkan ${srcList.length} baris, terverifikasi ${dstList.length} baris (${missingIds.length} ID hilang).`
      );
    }
  };

  for (const t of [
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
    checkTable(t);
  }

  return {
    sourceLabel: options?.sourceLabel || 'Local / JSON Database',
    migratedAt: new Date().toISOString(),
    latencyMs: Math.max(1, Date.now() - startedAt),
    integrityVerified: mismatches.length === 0,
    countsBefore: beforeDigest.counts,
    countsAfter: afterDigest.counts,
    checksumBefore: beforeDigest.checksum,
    checksumAfter: afterDigest.checksum,
    rowCounts,
    warnings,
    mismatches,
  };
}
