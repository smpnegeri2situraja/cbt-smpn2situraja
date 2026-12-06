import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  isSupabaseServerConfigured,
  loadSnapshotFromSupabase,
  migrateSnapshotToSupabaseWithVerification,
} from '../src/server/supabaseStore.ts';
import {
  computeSnapshotDigest,
  LEGACY_FIRESTORE_CONFIG,
  normalizeCanonicalSnapshot,
  pullSnapshotFromFirestoreRest,
  type CanonicalCbtSnapshotData,
} from '../src/utils/firestoreMigration.ts';
import { sanitizeEmailId } from '../src/utils/supabaseDb.ts';

function getArg(flag: string): string | undefined {
  const prefix = `${flag}=`;
  const match = process.argv.find(a => a.startsWith(prefix));
  if (match) return match.slice(prefix.length);
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function deriveStaffAccess(snapshot: CanonicalCbtSnapshotData) {
  const map = new Map<
    string,
    {
      email: string;
      role: 'admin' | 'guru' | 'pengawas' | 'panitia';
      roles: Array<'admin' | 'guru' | 'pengawas' | 'panitia'>;
      staffId?: string;
      name?: string;
      status: 'Aktif' | 'Nonaktif';
    }
  >();

  map.set(BOOTSTRAPPED_ADMIN_EMAIL, {
    email: BOOTSTRAPPED_ADMIN_EMAIL,
    role: 'admin',
    roles: ['admin', 'guru', 'pengawas'],
    staffId: 'adm-1',
    name: 'Administrator CBT',
    status: 'Aktif',
  });

  for (const t of snapshot.teachers || []) {
    const email = String(t.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) continue;
    const isPanitia = Boolean(t.isPanitia);
    map.set(email, {
      email,
      role: 'guru',
      roles: isPanitia ? ['guru', 'panitia', 'pengawas'] : ['guru'],
      staffId: t.id,
      name: t.name,
      status: t.status === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
    });
  }

  for (const p of snapshot.proctors || []) {
    const email = String(p.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) continue;
    if (!map.has(email)) {
      map.set(email, {
        email,
        role: 'pengawas',
        roles: ['pengawas'],
        staffId: p.id,
        name: p.name,
        status: 'Aktif',
      });
    }
  }

  for (const item of snapshot.staffAccess || []) {
    const email = String(item?.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || map.has(email)) continue;
    map.set(email, {
      email,
      role: item.role || 'guru',
      roles: Array.isArray(item.roles) && item.roles.length > 0 ? item.roles : [item.role || 'guru'],
      staffId: item.staffId,
      name: item.name,
      status: item.status === 'Nonaktif' ? 'Nonaktif' : 'Aktif',
    });
  }

  return Array.from(map.values()).map(entry => ({
    ...entry,
    id: sanitizeEmailId(entry.email),
  }));
}

async function runExportOnly(outPath: string) {
  if (!isSupabaseServerConfigured()) {
    console.warn('[export-only] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diatur; ekspor dilewati.');
    process.exit(0);
  }

  const pulled = await loadSnapshotFromSupabase();
  if (pulled.isEmpty) {
    console.warn('[export-only] Tabel Supabase masih kosong; file data lokal dipertahankan.');
    process.exit(0);
  }

  const snapshotPayload = {
    config: pulled.data.config,
    schoolProfile: pulled.data.schoolProfile,
    dbConfig: pulled.data.dbConfig,
    rooms: pulled.data.rooms,
    classes: pulled.data.classes,
    subjects: pulled.data.subjects,
    teachers: pulled.data.teachers,
    proctors: pulled.data.proctors,
    students: pulled.data.students,
    questions: pulled.data.questions,
    schedules: pulled.data.schedules,
    sessions: pulled.data.sessions,
    broadcasts: pulled.data.broadcasts,
    ...(pulled.adminAccount ? { adminAccount: pulled.adminAccount } : {}),
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(snapshotPayload, null, 2), 'utf-8');
  const digest = computeSnapshotDigest(pulled.data);
  console.log(
    `[export-only] Berhasil mengekspor snapshot Supabase -> ${outPath} (checksum=${digest.checksum}, students=${digest.counts.students}, questions=${digest.counts.questions}, sessions=${digest.counts.sessions})`
  );
}

async function main() {
  const exportOnly = hasFlag('--export-only');
  const defaultDbPath = path.resolve(process.cwd(), 'data', 'cbt_db.json');

  if (exportOnly) {
    const outPath = path.resolve(process.cwd(), getArg('--out') || defaultDbPath);
    await runExportOnly(outPath);
    return;
  }

  const source = (getArg('--source') || 'local').toLowerCase();
  const dryRun = hasFlag('--dry-run');
  const prune = hasFlag('--prune');

  let canonical: CanonicalCbtSnapshotData;
  let adminAccount: any = undefined;
  let sourceLabel = 'Local cbt_db.json';

  if (source === 'firestore') {
    const token = getArg('--token') || process.env.FIRESTORE_ACCESS_TOKEN || '';
    const projectId = getArg('--project') || LEGACY_FIRESTORE_CONFIG.projectId;
    const databaseId = getArg('--database') || LEGACY_FIRESTORE_CONFIG.databaseId;
    sourceLabel = `Firestore REST (${projectId}/${databaseId})`;
    canonical = await pullSnapshotFromFirestoreRest({
      bearerToken: token,
      projectId,
      databaseId,
    });
  } else if (source === 'json') {
    const filePath = getArg('--file');
    if (!filePath) {
      throw new Error('Sertakan --file=path/ke/backup.json untuk --source=json');
    }
    const resolved = path.resolve(process.cwd(), filePath);
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf-8'));
    adminAccount = raw.adminAccount || raw.data?.adminAccount;
    sourceLabel = `JSON Backup (${path.basename(resolved)})`;
    canonical = normalizeCanonicalSnapshot(raw);
  } else {
    const filePath = path.resolve(process.cwd(), getArg('--file') || defaultDbPath);
    if (!fs.existsSync(filePath)) {
      throw new Error(`File database lokal tidak ditemukan: ${filePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    adminAccount = raw.adminAccount || raw.data?.adminAccount;
    sourceLabel = `Local DB (${path.basename(filePath)})`;
    canonical = normalizeCanonicalSnapshot(raw);
  }

  const preDigest = computeSnapshotDigest(canonical);
  console.log(`[migrate] Sumber: ${sourceLabel}`);
  console.log(`[migrate] Pre-digest checksum: ${preDigest.checksum}`);
  console.log('[migrate] Pre-counts:', JSON.stringify(preDigest.counts));

  if (dryRun) {
    console.log('[migrate] Mode --dry-run aktif. Tidak ada perubahan yang ditulis ke Supabase.');
    return;
  }

  if (!isSupabaseServerConfigured()) {
    throw new Error('SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib diisi sebelum menjalankan migrasi.');
  }

  const staffAccessList = deriveStaffAccess(canonical);
  const report = await migrateSnapshotToSupabaseWithVerification(canonical, {
    sourceLabel,
    staffAccessList,
    adminAccount,
    pruneMissing: prune,
  });

  console.log('[migrate] Selesai:', JSON.stringify(report, null, 2));
  if (!report.integrityVerified) {
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error('[migrate] Gagal:', err?.message || err);
  process.exit(1);
});
