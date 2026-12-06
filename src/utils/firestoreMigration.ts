import type {
  BroadcastMessage,
  ClassRoomGroup,
  DatabaseConnectionConfig,
  ExamRoom,
  ExamSchedule,
  Proctor,
  Question,
  SchoolProfile,
  Student,
  StudentExamSession,
  Subject,
  SystemConfig,
  Teacher,
} from '../types/cbt.ts';

export const LEGACY_FIRESTORE_CONFIG = {
  projectId: 'folkloric-plateau-ppthm',
  databaseId: 'ai-studio-cbtsmartguardsmp-eec2fce8-31bf-4861-8ee1-8be815cf67fe',
};

export const MIGRATION_COLLECTIONS = [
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
] as const;

export type MigrationCollectionName = (typeof MIGRATION_COLLECTIONS)[number];

export interface CanonicalCbtSnapshotData {
  config?: SystemConfig;
  schoolProfile?: SchoolProfile;
  dbConfig?: DatabaseConnectionConfig;
  staffAccess?: any[];
  rooms: ExamRoom[];
  classes: ClassRoomGroup[];
  subjects: Subject[];
  teachers: Teacher[];
  proctors: Proctor[];
  students: Student[];
  questions: Question[];
  schedules: ExamSchedule[];
  sessions: StudentExamSession[];
  broadcasts: BroadcastMessage[];
}

export interface MigrationVerificationSummary {
  sourceLabel: string;
  migratedAt: string;
  latencyMs: number;
  integrityVerified: boolean;
  countsBefore: Record<string, number>;
  countsAfter: Record<string, number>;
  checksumBefore: string;
  checksumAfter: string;
  rowCounts: Array<{ table: string; expected: number; actual: number; match: boolean }>;
  warnings: string[];
  mismatches: Array<{ table: string; expected: number; actual: number; missingIds: string[] }>;
}

/**
 * Decode nilai field REST API Firestore secara rekursif menjadi tipe JS/JSON standar.
 */
export function decodeFirestoreValue(field: any): any {
  if (!field || typeof field !== 'object') return undefined;
  if ('stringValue' in field) return String(field.stringValue);
  if ('booleanValue' in field) return Boolean(field.booleanValue);
  if ('integerValue' in field) return Number(field.integerValue);
  if ('doubleValue' in field) return Number(field.doubleValue);
  if ('timestampValue' in field) return String(field.timestampValue);
  if ('nullValue' in field) return null;
  if ('bytesValue' in field) return String(field.bytesValue);
  if ('referenceValue' in field) return String(field.referenceValue);
  if ('geoPointValue' in field) return field.geoPointValue;
  if ('arrayValue' in field) {
    return Array.isArray(field.arrayValue?.values)
      ? field.arrayValue.values.map((item: any) => decodeFirestoreValue(item))
      : [];
  }
  if ('mapValue' in field) {
    const out: Record<string, any> = {};
    const fields = field.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      const decoded = decodeFirestoreValue(v);
      if (decoded !== undefined) out[k] = decoded;
    }
    return out;
  }
  return undefined;
}

export function decodeFirestoreRestDocument(docJson: any): Record<string, any> | null {
  if (!docJson || typeof docJson !== 'object') return null;
  if (!docJson.fields || typeof docJson.fields !== 'object') return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    if (k === 'updatedAt' || k === 'updatedBy' || k === 'authorizedEmails') continue;
    const decoded = decodeFirestoreValue(v);
    if (decoded !== undefined) out[k] = decoded;
  }
  if (!out.id && typeof docJson.name === 'string') {
    const segs = docJson.name.split('/');
    out.id = segs[segs.length - 1];
  }
  return out;
}

async function fetchFirestoreCollectionRest(params: {
  projectId: string;
  databaseId: string;
  collectionName: string;
  bearerToken: string;
}): Promise<Record<string, any>[]> {
  const { projectId, databaseId, collectionName, bearerToken } = params;
  const docs: Record<string, any>[] = [];
  let pageToken = '';
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(collectionName)}`;

  while (true) {
    const url = new URL(baseUrl);
    url.searchParams.set('pageSize', '300');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      if (res.status === 404) break;
      throw new Error(`Firestore REST (${collectionName}) HTTP ${res.status}: ${txt.slice(0, 220)}`);
    }
    const body: any = await res.json();
    const list = Array.isArray(body?.documents) ? body.documents : [];
    for (const rawDoc of list) {
      const decoded = decodeFirestoreRestDocument(rawDoc);
      if (decoded) docs.push(decoded);
    }
    if (!body?.nextPageToken) break;
    pageToken = String(body.nextPageToken);
  }

  return docs;
}

/**
 * Mengambil seluruh data dari Firestore project legacy melalui Firestore REST API.
 */
export async function pullSnapshotFromFirestoreRest(options: {
  bearerToken: string;
  projectId?: string;
  databaseId?: string;
}): Promise<CanonicalCbtSnapshotData> {
  const projectId = options.projectId || LEGACY_FIRESTORE_CONFIG.projectId;
  const databaseId = options.databaseId || LEGACY_FIRESTORE_CONFIG.databaseId;
  const bearerToken = String(options.bearerToken || '').trim().replace(/^Bearer\s+/i, '');
  if (!bearerToken) {
    throw new Error('Token OAuth Bearer Firestore wajib diisi untuk migrasi langsung dari REST API.');
  }

  const fetched = await Promise.all(
    MIGRATION_COLLECTIONS.map(col =>
      fetchFirestoreCollectionRest({
        projectId,
        databaseId,
        collectionName: col,
        bearerToken,
      })
    )
  );

  const byCol = new Map<string, any[]>();
  MIGRATION_COLLECTIONS.forEach((col, i) => byCol.set(col, fetched[i] || []));

  const cfgs = byCol.get('cbt_configs') || [];
  const sysCfg = cfgs.find(c => c.id === 'system' || c.configType === 'system')?.payload;
  const profileCfg = cfgs.find(c => c.id === 'schoolProfile' || c.configType === 'schoolProfile')?.payload;
  const dbCfg = cfgs.find(c => c.id === 'database' || c.configType === 'database')?.payload;

  return normalizeCanonicalSnapshot({
    config: sysCfg,
    schoolProfile: profileCfg,
    dbConfig: dbCfg,
    staffAccess: byCol.get('staff_access') || [],
    rooms: (byCol.get('rooms') || []) as ExamRoom[],
    classes: (byCol.get('classes') || []) as ClassRoomGroup[],
    subjects: (byCol.get('subjects') || []) as Subject[],
    teachers: (byCol.get('teachers') || []) as Teacher[],
    proctors: (byCol.get('proctors') || []) as Proctor[],
    students: (byCol.get('students') || []) as Student[],
    questions: (byCol.get('questions') || []) as Question[],
    schedules: (byCol.get('schedules') || []) as ExamSchedule[],
    sessions: (byCol.get('sessions') || []) as StudentExamSession[],
    broadcasts: (byCol.get('broadcasts') || []) as BroadcastMessage[],
  });
}

/**
 * Normalisasi berbagai format export/backup (JSON backup, Firestore raw dump, dsb.) ke skema kanonik CBT.
 */
export function normalizeCanonicalSnapshot(rawInput: any): CanonicalCbtSnapshotData {
  const root = rawInput?.data && typeof rawInput.data === 'object' ? rawInput.data : rawInput || {};

  const decodeList = (key: string): any[] => {
    const val = root[key];
    if (!Array.isArray(val)) return [];
    return val
      .map(item => {
        if (item && typeof item === 'object' && item.fields && !item.id) {
          return decodeFirestoreRestDocument(item);
        }
        return item;
      })
      .filter(Boolean);
  };

  let config = root.config;
  let schoolProfile = root.schoolProfile;
  let dbConfig = root.dbConfig;

  if (Array.isArray(root.cbt_configs)) {
    const cfgs = decodeList('cbt_configs');
    config = config || cfgs.find(c => c.id === 'system' || c.configType === 'system')?.payload;
    schoolProfile =
      schoolProfile || cfgs.find(c => c.id === 'schoolProfile' || c.configType === 'schoolProfile')?.payload;
    dbConfig = dbConfig || cfgs.find(c => c.id === 'database' || c.configType === 'database')?.payload;
  }

  return {
    config: config && typeof config === 'object' ? config : undefined,
    schoolProfile: schoolProfile && typeof schoolProfile === 'object' ? schoolProfile : undefined,
    dbConfig: dbConfig && typeof dbConfig === 'object' ? dbConfig : undefined,
    staffAccess: Array.isArray(root.staffAccess)
      ? root.staffAccess
      : Array.isArray(root.staff_access)
      ? decodeList('staff_access')
      : [],
    rooms: decodeList('rooms'),
    classes: decodeList('classes'),
    subjects: decodeList('subjects'),
    teachers: decodeList('teachers'),
    proctors: decodeList('proctors'),
    students: decodeList('students'),
    questions: decodeList('questions'),
    schedules: decodeList('schedules'),
    sessions: decodeList('sessions'),
    broadcasts: decodeList('broadcasts'),
  };
}

export function computeSnapshotDigest(snapshot: CanonicalCbtSnapshotData): {
  counts: Record<string, number>;
  checksum: string;
} {
  const counts: Record<string, number> = {
    cbt_configs: (snapshot.config ? 1 : 0) + (snapshot.schoolProfile ? 1 : 0) + (snapshot.dbConfig ? 1 : 0),
    rooms: snapshot.rooms.length,
    classes: snapshot.classes.length,
    subjects: snapshot.subjects.length,
    teachers: snapshot.teachers.length,
    proctors: snapshot.proctors.length,
    students: snapshot.students.length,
    questions: snapshot.questions.length,
    schedules: snapshot.schedules.length,
    sessions: snapshot.sessions.length,
    broadcasts: snapshot.broadcasts.length,
  };

  const summaryTuple = [
    `cfg:${counts.cbt_configs}`,
    `r:${counts.rooms}:${snapshot.rooms.map(x => x.id).sort().join(',')}`,
    `c:${counts.classes}:${snapshot.classes.map(x => x.id).sort().join(',')}`,
    `sb:${counts.subjects}:${snapshot.subjects.map(x => x.id).sort().join(',')}`,
    `t:${counts.teachers}:${snapshot.teachers.map(x => x.id).sort().join(',')}`,
    `p:${counts.proctors}:${snapshot.proctors.map(x => x.id).sort().join(',')}`,
    `st:${counts.students}:${snapshot.students.map(x => x.id).sort().join(',')}`,
    `q:${counts.questions}:${snapshot.questions.map(x => x.id).sort().join(',')}`,
    `sc:${counts.schedules}:${snapshot.schedules.map(x => x.id).sort().join(',')}`,
    `ss:${counts.sessions}:${snapshot.sessions.map(x => x.id).sort().join(',')}`,
    `bc:${counts.broadcasts}:${snapshot.broadcasts.map(x => x.id).sort().join(',')}`,
  ].join('|');

  let h1 = 2166136261;
  for (let i = 0; i < summaryTuple.length; i++) {
    h1 ^= summaryTuple.charCodeAt(i);
    h1 = Math.imul(h1, 16777619);
  }

  return {
    counts,
    checksum: `cbt-${(h1 >>> 0).toString(16).padStart(8, '0')}`,
  };
}
