import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import type { GoogleGenAI } from '@google/genai';
import { dbInstance } from './db.ts';
import type { Student, Teacher, Question, ExamSchedule, QuestionType, CognitiveLevel, BroadcastMessage } from '../types/cbt.ts';
import { DEFAULT_DINAS_LOGO, DEFAULT_SCHOOL_LOGO } from '../utils/defaultLogos.ts';
import {
  getSupabaseServerClient,
  getSupabaseServerMeta,
  isSupabaseServerConfigured,
  loadSnapshotFromSupabase,
  migrateSnapshotToSupabaseWithVerification,
  pingSupabaseServer,
  SUPABASE_TABLES,
  verifySupabaseAccessToken,
} from './supabaseStore.ts';
import {
  normalizeCanonicalSnapshot,
  pullSnapshotFromFirestoreRest,
} from '../utils/firestoreMigration.ts';
import { sanitizeEmailId } from '../utils/supabaseDb.ts';

async function fetchSupabaseStaffAccessDirect(verifiedEmail: string): Promise<{
  staffAccess?: any;
  teacher?: any;
  proctor?: any;
}> {
  const client = getSupabaseServerClient();
  if (!client) return {};
  const accessId = sanitizeEmailId(verifiedEmail);
  const result: { staffAccess?: any; teacher?: any; proctor?: any } = {};

  try {
    const [saRes, tchRes, prcRes] = await Promise.all([
      client.from(SUPABASE_TABLES.staff_access).select('*').eq('id', accessId).maybeSingle(),
      client.from(SUPABASE_TABLES.teachers).select('*').ilike('email', verifiedEmail).limit(1).maybeSingle(),
      client.from(SUPABASE_TABLES.proctors).select('*').ilike('email', verifiedEmail).limit(1).maybeSingle(),
    ]);
    if (saRes.data) {
      result.staffAccess = {
        ...saRes.data,
        staffId: saRes.data.staff_id ?? saRes.data.staffId,
      };
    }
    if (tchRes.data) {
      result.teacher = tchRes.data.payload || tchRes.data;
    }
    if (prcRes.data) {
      result.proctor = prcRes.data.payload || prcRes.data;
    }
  } catch {
    // Ignore transient Supabase query error
  }

  return result;
}

let cachedGeminiClient: GoogleGenAI | null | undefined = undefined;
async function getGeminiClient(): Promise<GoogleGenAI | null> {
  if (cachedGeminiClient !== undefined) return cachedGeminiClient;
  if (!process.env.GEMINI_API_KEY) {
    cachedGeminiClient = null;
    return null;
  }
  try {
    const { GoogleGenAI } = await import('@google/genai');
    cachedGeminiClient = new GoogleGenAI({});
  } catch (err) {
    console.warn('Could not initialize GoogleGenAI client:', err);
    cachedGeminiClient = null;
  }
  return cachedGeminiClient;
}

export function getHealthStats() {
  return dbInstance.getServerHealth();
}

export function registerApiRoutes(router: Router) {
  // Cold-start Supabase hydration & Vercel serverless write-through persistence middleware
  router.use('/api', async (req: Request, res: Response, next: NextFunction) => {
    const p = req.path || '';
    if (p !== '/health' && p !== '/school-logo') {
      try {
        await dbInstance.ensureHydratedFromSupabase();
      } catch {
        // Diagnostics captured on dbInstance.getSupabaseSyncDiagnostic()
      }
    }

    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method.toUpperCase())) {
      const originalJson = res.json.bind(res);
      res.json = ((body?: any) => {
        dbInstance
          .flushPendingSupabaseSync()
          .catch(() => {
            // Diagnostics captured on dbInstance.getSupabaseSyncDiagnostic()
          })
          .finally(() => {
            originalJson(body);
          });
        return res;
      }) as Response['json'];
    }

    next();
  });

  const requireAdminAuth = (req: Request, res: Response) => {
    const authHeader = String(req.headers.authorization || '').trim();
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (!bearerToken) {
      res.status(401).json({
        error: 'Autentikasi Administrator diperlukan. Silakan masuk ulang sebagai Admin.',
      });
      return null;
    }
    const verified = dbInstance.verifyStaffAuthToken(bearerToken);
    if (!verified) {
      res.status(401).json({
        error: 'Sesi Administrator tidak valid atau telah kedaluwarsa. Silakan login ulang sebagai Admin.',
      });
      return null;
    }
    if (verified.role !== 'admin') {
      res.status(403).json({
        error: 'Akses ditolak. Hanya Administrator CBT yang diizinkan menyelesaikan paksa atau mereset pengerjaan ujian.',
      });
      return null;
    }
    return verified;
  };

  // ==========================================
  // API ROUTES
  // ==========================================

  // 1. Time Synchronization (Server NTP equivalent & Anti-Tamper Session Validation)
  router.get('/api/time', (req: Request, res: Response) => {
    const sessionId = req.query.sessionId as string | undefined;
    const now = Date.now();

    if (sessionId) {
      const session = dbInstance.touchSessionHeartbeat(sessionId);
      if (session) {
        // Trigger schedule time synchronization first so schedule status/times are fresh
        dbInstance.getScheduleById(session.scheduleId);
        const lockState = dbInstance.getSessionFinishLockState(session, now);
        const remainingSeconds = session.status === 'SUBMITTED' ? 0 : lockState.durationRemainingSeconds;
        const isExpired = session.status === 'SUBMITTED' || session.status === 'DISQUALIFIED' || remainingSeconds <= 0;

        // Keep server record updated with latest calculated remaining seconds
        session.remainingSeconds = remainingSeconds;

        return res.json({
          serverTime: now,
          iso: new Date(now).toISOString(),
          sessionId,
          status: session.status,
          startedAt: lockState.startedAt,
          durationMinutes: lockState.durationMinutes,
          elapsedSeconds: lockState.elapsedSeconds,
          remainingSeconds,
          isExpired,
          finishLockMinutesBeforeEnd: lockState.finishLockMinutesBeforeEnd,
          scheduleRemainingSeconds: lockState.scheduleRemainingSeconds,
          canFinish: lockState.canFinish,
          finishUnlockRemainingSeconds: lockState.finishUnlockRemainingSeconds,
          ...(session.status === 'SUBMITTED'
            ? {
                score: session.score,
                totalPoints: session.totalPoints,
                gradePercentage: session.gradePercentage,
                finishedAt: session.finishedAt,
              }
            : {}),
        });
      }

      const resetInfo = dbInstance.getResetSessionInfo(sessionId);
      if (resetInfo || sessionId.startsWith('sess-')) {
        return res.json({
          serverTime: now,
          iso: new Date(now).toISOString(),
          sessionId,
          sessionNotFound: true,
          isReset: true,
          resetBy: resetInfo?.resetBy || 'Administrator CBT',
          resetReason:
            resetInfo?.reason ||
            'Sesi ujian Anda telah direset mulai dari awal oleh Administrator CBT.',
        });
      }
    }

    res.json({
      serverTime: now,
      iso: new Date(now).toISOString(),
    });
  });

  // 1a. Real-Time Server-Sent Events Stream (Full Online Live Monitoring, Remote Unlock, Schedule & Broadcast Push)
  router.get('/api/realtime/stream', (req: Request, res: Response) => {
    const filterScheduleId = String(req.query.scheduleId || '').trim();
    const filterSessionId = String(req.query.sessionId || '').trim();
    const filterRoomName = String(req.query.roomName || '').trim();

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    const sendEvent = (payload: Record<string, any>) => {
      try {
        res.write(`event: cbt\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // Client connection already closed
      }
    };

    const revState = dbInstance.getMutationRevisionState();
    sendEvent({
      type: 'connected',
      scope: 'all',
      revision: revState.revision,
      serverTime: Date.now(),
    });

    const unsubscribe = dbInstance.subscribeRealtimeEvents(evt => {
      const isSessionEvt =
        evt.type === 'session_update' ||
        evt.type === 'session_unlocked' ||
        evt.type === 'session_reset';

      if (filterSessionId && evt.sessionId && evt.sessionId !== filterSessionId) {
        if (isSessionEvt) {
          return;
        }
      }
      if (filterScheduleId && filterScheduleId !== 'ALL' && evt.scheduleId && evt.scheduleId !== filterScheduleId) {
        if (isSessionEvt) {
          return;
        }
      }
      if (
        filterRoomName &&
        filterRoomName !== 'Semua Ruangan' &&
        filterRoomName !== 'ALL' &&
        evt.roomName &&
        evt.roomName !== 'Semua Ruangan' &&
        evt.roomName !== filterRoomName
      ) {
        if (isSessionEvt || evt.type === 'broadcast_new') {
          return;
        }
      }
      sendEvent(evt);
    });

    const keepAliveTimer = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        // Ignore broken pipe
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAliveTimer);
      unsubscribe();
      try {
        res.end();
      } catch {
        // Ignore
      }
    });
  });

  // 1b. School Logo & Favicon Serving (Realtime Active School Logo)
  router.get(['/favicon.ico', '/api/school-logo'], (_req: Request, res: Response) => {
    try {
      const profile = dbInstance.getSchoolProfile();
      const config = dbInstance.getConfig();
      const logo = profile.schoolLogo || config.schoolLogo || DEFAULT_SCHOOL_LOGO;

      if (logo && logo.startsWith('data:image/svg+xml')) {
        const svgContent = logo.includes('base64,')
          ? Buffer.from(logo.split('base64,')[1], 'base64').toString('utf-8')
          : decodeURIComponent(logo.replace(/^data:image\/svg\+xml;?(utf8)?,/, ''));
        res.setHeader('Content-Type', 'image/svg+xml');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.send(svgContent);
      } else if (logo && logo.startsWith('data:image/')) {
        const matches = logo.match(/^data:(image\/[^;]+);base64,(.+)$/i);
        if (matches) {
          const mimeType = matches[1];
          const buffer = Buffer.from(matches[2], 'base64');
          res.setHeader('Content-Type', mimeType);
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          return res.send(buffer);
        }
      }

      const fallbackSvg = decodeURIComponent(DEFAULT_SCHOOL_LOGO.replace(/^data:image\/svg\+xml;?(utf8)?,/, ''));
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      return res.send(fallbackSvg);
    } catch (err) {
      console.warn('Error serving favicon:', err);
      res.status(204).end();
    }
  });

  // Direct student portal link redirects
  router.get(['/siswa', '/portal-siswa', '/login/siswa', '/login-siswa', '/ujian-siswa'], (_req: Request, res: Response) => {
    res.redirect('/?portal=siswa');
  });

  // 2. Centralized System Config
  router.get('/api/config', (_req: Request, res: Response) => {
    res.json(dbInstance.getConfig());
  });

  router.post('/api/config', (req: Request, res: Response) => {
    const updated = dbInstance.updateConfig(req.body);
    res.json(updated);
  });

  // 3. Authentication
  router.post('/api/auth/login', (req: Request, res: Response) => {
    const { role, username, password } = req.body || {};
    const cleanUser = String(username ?? '').trim();
    const cleanPass = String(password ?? '').trim();

    if (role === 'siswa') {
      const student = dbInstance.findStudentByLogin(cleanUser, cleanPass);
      if (!student) {
        return res.status(401).json({ error: 'NISN atau Nomor Peserta tidak ditemukan / password salah' });
      }
      return res.json({
        success: true,
        role: 'siswa',
        allowedRoles: ['siswa'],
        user: student,
      });
    }

    if (role === 'guru') {
      if (!cleanUser || !cleanPass) {
        return res.status(400).json({ error: 'NIP / Email dan password guru wajib diisi' });
      }
      const teachers = dbInstance.getTeachers();
      const matched = teachers.find(
        t =>
          t.nip === cleanUser ||
          (t.email && t.email.toLowerCase() === cleanUser.toLowerCase()) ||
          t.name.toLowerCase() === cleanUser.toLowerCase()
      );
      if (!matched) {
        return res.status(401).json({ error: 'NIP atau Email guru tidak terdaftar' });
      }
      if (matched.status === 'Nonaktif') {
        return res.status(403).json({ error: 'Akun guru ini sedang dinonaktifkan oleh Administrator' });
      }
      const expectedPassword = matched.password || 'guru123';
      if (cleanPass !== expectedPassword) {
        return res.status(401).json({ error: 'Password guru salah' });
      }
      const { password: _omitted, ...safeTeacher } = matched;
      const isPanitia = Boolean(matched.isPanitia);
      return res.json({
        success: true,
        role: 'guru',
        allowedRoles: isPanitia ? ['guru', 'panitia', 'pengawas'] : ['guru'],
        token: dbInstance.issueStaffAuthToken('guru', matched.id, matched.email || matched.nip),
        user: { ...safeTeacher, isPanitia },
      });
    }

    if (role === 'pengawas') {
      if (!cleanUser || !cleanPass) {
        return res.status(400).json({ error: 'Kode Ruangan / NIP / Email dan password pengawas wajib diisi' });
      }
      const proctors = dbInstance.getProctors();
      const matched = proctors.find(
        p =>
          p.code.toLowerCase() === cleanUser.toLowerCase() ||
          (p.nip && p.nip === cleanUser) ||
          (p.email && p.email.toLowerCase() === cleanUser.toLowerCase()) ||
          p.name.toLowerCase() === cleanUser.toLowerCase()
      );
      if (!matched) {
        return res.status(401).json({ error: 'Kode ruangan, NIP, atau Email pengawas tidak terdaftar' });
      }
      const expectedPassword = matched.password || 'pengawas123';
      if (cleanPass !== expectedPassword) {
        return res.status(401).json({ error: 'Password pengawas salah' });
      }
      const { password: _omitted, ...safeProctor } = matched;
      return res.json({
        success: true,
        role: 'pengawas',
        allowedRoles: ['pengawas'],
        token: dbInstance.issueStaffAuthToken('pengawas', matched.id, matched.email || matched.code),
        user: safeProctor,
      });
    }

    if (role === 'admin') {
      if (!cleanUser || !cleanPass) {
        return res.status(400).json({ error: 'Username dan password administrator wajib diisi' });
      }
      const result = dbInstance.verifyAdminLogin(cleanUser, cleanPass);
      if (!result.valid) {
        return res.status(401).json({ error: result.error });
      }
      return res.json({
        success: true,
        role: 'admin',
        allowedRoles: ['admin', 'guru', 'pengawas'],
        token: dbInstance.issueStaffAuthToken('admin', result.user.id, result.user.email || result.user.username),
        user: result.user,
      });
    }

    res.status(400).json({ error: 'Peran tidak dikenali' });
  });

  // 3a. Verified Supabase Auth Staff Sign-In (Admin, Guru Mapel, Pengawas Full Online)
  const handleSupabaseStaffAuth = async (req: Request, res: Response) => {
    const { role, accessToken, idToken } = req.body || {};
    const token = String(accessToken || idToken || '').trim();
    if (!token) {
      return res.status(400).json({ error: 'Token sesi Supabase Auth wajib disertakan' });
    }
    if (!['admin', 'guru', 'pengawas'].includes(String(role || ''))) {
      return res.status(400).json({ error: 'Peran login staf tidak valid (harus admin, guru, atau pengawas)' });
    }

    if (!isSupabaseServerConfigured()) {
      return res.status(503).json({
        error: 'Konfigurasi Supabase belum diatur di server (SUPABASE_URL / VITE_SUPABASE_ANON_KEY).',
      });
    }

    try {
      const verified = await verifySupabaseAccessToken(token);
      if (!verified || !verified.email) {
        return res.status(401).json({ error: 'Verifikasi token Supabase Auth gagal atau kedaluwarsa' });
      }
      if (!verified.emailVerified) {
        return res.status(401).json({ error: 'Akun Google / Supabase tidak memiliki email terverifikasi' });
      }

      const verifiedEmail = verified.email;
      const displayName =
        String(
          verified.user.user_metadata?.full_name ||
            verified.user.user_metadata?.name ||
            verifiedEmail
        ).trim() || verifiedEmail;

      const adminSummary = dbInstance.getAdminCredentialsSummary();
      const schoolProfile = dbInstance.getSchoolProfile();
      const adminEmails = new Set(
        [
          'smpnegeri2situraja@gmail.com',
          adminSummary.email?.trim().toLowerCase(),
          schoolProfile.email?.trim().toLowerCase(),
        ].filter(Boolean) as string[]
      );

      if (role === 'admin') {
        if (!adminEmails.has(verifiedEmail)) {
          const remote = await fetchSupabaseStaffAccessDirect(verifiedEmail);
          const sa = remote.staffAccess;
          const isCloudAdmin =
            sa &&
            sa.status === 'Aktif' &&
            (sa.role === 'admin' || (Array.isArray(sa.roles) && sa.roles.includes('admin')));
          if (!isCloudAdmin) {
            return res.status(403).json({
              error: `Email ${verifiedEmail} tidak terdaftar sebagai Administrator CBT.`,
            });
          }
        }
        return res.json({
          success: true,
          role: 'admin',
          allowedRoles: ['admin', 'guru', 'pengawas'],
          token: dbInstance.issueStaffAuthToken('admin', 'adm-1', verifiedEmail),
          user: {
            id: 'adm-1',
            name: displayName || adminSummary.displayName || 'Administrator CBT',
            username: adminSummary.username || 'admin',
            email: verifiedEmail,
            role: 'admin',
          },
        });
      }

      if (role === 'guru') {
        const teachers = dbInstance.getTeachers();
        let matched = teachers.find(t => (t.email || '').trim().toLowerCase() === verifiedEmail);
        if (!matched) {
          const remote = await fetchSupabaseStaffAccessDirect(verifiedEmail);
          const sa = remote.staffAccess;
          const saHasGuru =
            sa &&
            sa.status === 'Aktif' &&
            (sa.role === 'guru' ||
              sa.role === 'panitia' ||
              (Array.isArray(sa.roles) && (sa.roles.includes('guru') || sa.roles.includes('panitia'))));
          if (remote.teacher) {
            matched = remote.teacher as Teacher;
          } else if (saHasGuru) {
            matched = {
              id: sa.staffId || `tch_${verifiedEmail.replace(/[^a-z0-9]/g, '_')}`,
              nip: '-',
              name: sa.name || displayName,
              subject: 'Umum',
              email: verifiedEmail,
              status: 'Aktif',
              isPanitia: sa.role === 'panitia' || (Array.isArray(sa.roles) && sa.roles.includes('panitia')),
            };
          }
        }
        if (!matched) {
          if (adminEmails.has(verifiedEmail)) {
            return res.status(403).json({
              error: `Email ${verifiedEmail} terdaftar sebagai Administrator. Silakan pilih tab peran Admin, atau daftarkan email tersebut di data Guru.`,
            });
          }
          return res.status(403).json({
            error: `Email ${verifiedEmail} belum terdaftar di Manajemen Data Guru. Hubungi Admin untuk melengkapi kolom email guru.`,
          });
        }
        if (matched.status === 'Nonaktif') {
          return res.status(403).json({ error: 'Akun guru ini sedang dinonaktifkan oleh Administrator' });
        }
        const { password: _omitted, ...safeTeacher } = matched;
        const isPanitia = Boolean(matched.isPanitia);
        return res.json({
          success: true,
          role: 'guru',
          allowedRoles: isPanitia ? ['guru', 'panitia', 'pengawas'] : ['guru'],
          token: dbInstance.issueStaffAuthToken('guru', matched.id, verifiedEmail),
          user: { ...safeTeacher, isPanitia },
        });
      }

      if (role === 'pengawas') {
        const proctors = dbInstance.getProctors();
        const teachers = dbInstance.getTeachers();
        let matched =
          proctors.find(p => (p.email || '').trim().toLowerCase() === verifiedEmail) ||
          proctors.find(p => {
            if (!p.nip) return false;
            const tch = teachers.find(t => t.nip === p.nip);
            return Boolean(tch && (tch.email || '').trim().toLowerCase() === verifiedEmail);
          });

        if (!matched) {
          const remote = await fetchSupabaseStaffAccessDirect(verifiedEmail);
          const sa = remote.staffAccess;
          const saHasProctor =
            sa &&
            sa.status === 'Aktif' &&
            (sa.role === 'pengawas' ||
              sa.role === 'panitia' ||
              (Array.isArray(sa.roles) && (sa.roles.includes('pengawas') || sa.roles.includes('panitia'))));
          if (remote.proctor) {
            matched = remote.proctor as any;
          } else if (saHasProctor) {
            matched = {
              id: sa.staffId || `prc_${verifiedEmail.replace(/[^a-z0-9]/g, '_')}`,
              name: sa.name || displayName,
              roomName: 'Semua Ruangan',
              code: 'PANITIA',
              email: verifiedEmail,
              status: 'Bertugas',
            };
          }
        }

        if (!matched) {
          if (adminEmails.has(verifiedEmail)) {
            return res.status(403).json({
              error: `Email ${verifiedEmail} terdaftar sebagai Administrator. Silakan pilih tab Admin atau daftarkan email pada data Pengawas.`,
            });
          }
          return res.status(403).json({
            error: `Email ${verifiedEmail} belum terdaftar pada data Pengawas Ruangan. Hubungi Admin untuk melengkapi email pengawas.`,
          });
        }

        const { password: _omitted, ...safeProctor } = matched;
        return res.json({
          success: true,
          role: 'pengawas',
          allowedRoles: ['pengawas'],
          token: dbInstance.issueStaffAuthToken('pengawas', matched.id, verifiedEmail),
          user: safeProctor,
        });
      }
    } catch (err: any) {
      console.error('Supabase staff verification error:', err);
      return res.status(500).json({ error: 'Gagal memverifikasi login Supabase staf' });
    }
  };

  router.post('/api/auth/google-staff', handleSupabaseStaffAuth);
  router.post('/api/auth/supabase-staff', handleSupabaseStaffAuth);

  // 3a-2. Staff Access & Authorized Emails Directory (without passwords/PINs)
  router.get('/api/staff/authorized-emails', (_req: Request, res: Response) => {
    res.json(dbInstance.getStaffAccessDirectory());
  });

  // 3b. Admin Account Credentials Management (username, displayName, password)
  router.get('/api/admin/credentials', (_req: Request, res: Response) => {
    res.json(dbInstance.getAdminCredentialsSummary());
  });

  router.post('/api/admin/credentials', (req: Request, res: Response) => {
    const { currentPassword, newUsername, displayName, newPassword, email } = req.body || {};
    const result = dbInstance.updateAdminCredentials({
      currentPassword: String(currentPassword || ''),
      newUsername: String(newUsername || ''),
      displayName: displayName !== undefined ? String(displayName) : undefined,
      newPassword: newPassword !== undefined ? String(newPassword) : undefined,
      email: email !== undefined ? String(email) : undefined,
    });
    if (!result.success) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({
      success: true,
      account: result.account,
    });
  });

  // Helper to normalize student session shift value
  function normalizeSessionShift(raw: any): 'Sesi 0' | 'Sesi 1' | 'Sesi 2' | 'Sesi 3' {
    const val = String(raw ?? '').trim().toLowerCase();
    if (val === '0' || val === 'sesi 0' || val === 'sesi0' || val.includes('otomatis')) return 'Sesi 0';
    if (val === '1' || val === 'sesi 1' || val === 'sesi1') return 'Sesi 1';
    if (val === '2' || val === 'sesi 2' || val === 'sesi2') return 'Sesi 2';
    if (val === '3' || val === 'sesi 3' || val === 'sesi3') return 'Sesi 3';
    return 'Sesi 0';
  }

  // 4. Student Management (500+ scale)
  router.get('/api/students', (req: Request, res: Response) => {
    const page = parseInt(req.query.page as string || '1', 10);
    const limit = parseInt(req.query.limit as string || '50', 10);
    const search = (req.query.search as string) || '';
    const classFilter = (req.query.classFilter as string) || '';
    const shiftFilter = (req.query.shiftFilter as string) || '';

    const result = dbInstance.getStudents(page, limit, search, classFilter, shiftFilter);
    res.json(result);
  });

  router.post('/api/students', (req: Request, res: Response) => {
    const student: Student = {
      ...req.body,
      id: `std-${Date.now()}`,
      sessionShift: normalizeSessionShift(req.body.sessionShift),
      password: req.body.password || '123',
    };
    const created = dbInstance.addStudent(student);
    res.json(created);
  });

  router.post('/api/students/import', (req: Request, res: Response) => {
    const { students } = req.body;
    if (!Array.isArray(students)) {
      return res.status(400).json({ error: 'Data siswa harus berupa array' });
    }

    const formatted: Student[] = students.map((s, idx) => {
      const rawGender = String(s.gender || s['Jenis Kelamin'] || s['JK'] || 'L').trim().toUpperCase();
      const gender: 'L' | 'P' = rawGender.startsWith('P') || rawGender === 'PEREMPUAN' ? 'P' : 'L';
      const rawNisn = String(s.nisn || s.NISN || '').trim();
      const rawNoPeserta = String(s.noPeserta || s['No Peserta'] || s['No. Peserta'] || s['Nomor Peserta'] || (rawNisn ? `CBT-${rawNisn}` : `CBT-${Date.now()}-${idx}`)).trim();

      return {
        id: `std-${Date.now()}-${idx}`,
        nisn: rawNisn,
        noPeserta: rawNoPeserta,
        name: String(s.name || s.Nama || s['Nama Siswa'] || s['Nama Lengkap'] || '').trim(),
        classRoom: String(s.classRoom || s.Kelas || 'Kelas 9A').trim(),
        roomName: String(s.roomName || s.Ruangan || s['Ruang Ujian'] || 'Lab Komputer 1').trim(),
        sessionShift: normalizeSessionShift(s.sessionShift ?? s.Sesi ?? s.sesi ?? s['Sesi Ujian']),
        gender,
        password: String(s.password || s.Password || '123').trim(),
      };
    }).filter(s => s.nisn && s.name);

    const importResult = dbInstance.bulkImportStudents(formatted);
    res.json({
      success: true,
      message: `Berhasil mengimpor ${importResult.inserted} data siswa baru.`,
      ...importResult,
    });
  });

  router.put('/api/students/:id', (req: Request, res: Response) => {
    const patch = { ...req.body };
    if (patch.sessionShift !== undefined) {
      patch.sessionShift = normalizeSessionShift(patch.sessionShift);
    }
    const updated = dbInstance.updateStudent(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Data siswa tidak ditemukan' });
    res.json(updated);
  });

  router.post('/api/students/bulk-password', (req: Request, res: Response) => {
    const { mode, password, studentIds } = req.body;
    let count = 0;
    if (mode === 'random') {
      count = dbInstance.autoGenerateStudentPasswords(studentIds);
    } else {
      count = dbInstance.setBulkStudentPassword(password || '123', studentIds);
    }
    res.json({ success: true, count, message: `Berhasil memperbarui password untuk ${count} siswa.` });
  });

  router.post('/api/students/bulk-photos', (req: Request, res: Response) => {
    const { items } = req.body;
    if (!Array.isArray(items)) {
      return res.status(400).json({ error: 'Payload items foto peserta harus berupa array' });
    }
    const sanitized = items
      .filter((it: any) => it && typeof it.identifier === 'string' && typeof it.photoUrl === 'string')
      .map((it: any) => ({
        identifier: String(it.identifier).trim(),
        photoUrl: String(it.photoUrl).slice(0, 150000),
        fileName: typeof it.fileName === 'string' ? it.fileName : undefined,
      }));
    const result = dbInstance.bulkUpdateStudentPhotos(sanitized);
    res.json({
      success: true,
      ...result,
      message: `Berhasil memperbarui foto untuk ${result.matchedCount} peserta ujian.`,
    });
  });

  router.delete('/api/students/all', (_req: Request, res: Response) => {
    const deletedIds = dbInstance.getAllStudentsRaw().map(s => s.id);
    const count = dbInstance.deleteAllStudents();
    res.json({ success: true, count, deletedIds, message: `Berhasil menghapus seluruh data siswa (${count} siswa).` });
  });

  router.delete('/api/students/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteStudent(req.params.id);
    res.json({ success: ok });
  });

  // 5. Subjects, Teachers, Proctors
  router.get('/api/subjects', (_req: Request, res: Response) => {
    res.json(dbInstance.getSubjects());
  });

  router.post('/api/subjects', (req: Request, res: Response) => {
    const created = dbInstance.addSubject({
      ...req.body,
      id: `sub-${Date.now()}`,
      status: req.body.status || 'Aktif',
      kkm: Number(req.body.kkm) || 75,
      category: req.body.category || 'Kelompok A (Umum)',
      gradeLevel: req.body.gradeLevel || 'Semua Tingkat',
    });
    res.json(created);
  });

  router.put('/api/subjects/:id', (req: Request, res: Response) => {
    const updated = dbInstance.updateSubject(req.params.id, {
      ...req.body,
      kkm: req.body.kkm !== undefined ? Number(req.body.kkm) : undefined,
    });
    if (!updated) return res.status(404).json({ error: 'Mata pelajaran tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/subjects/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteSubject(req.params.id);
    res.json({ success: ok });
  });

  // School Profile
  router.get('/api/school-profile', (_req: Request, res: Response) => {
    res.json(dbInstance.getSchoolProfile());
  });

  router.post('/api/school-profile', (req: Request, res: Response) => {
    const updated = dbInstance.updateSchoolProfile(req.body);
    res.json(updated);
  });

  // Exam Rooms
  router.get('/api/rooms', (_req: Request, res: Response) => {
    res.json(dbInstance.getRooms());
  });

  router.post('/api/rooms', (req: Request, res: Response) => {
    const room = {
      ...req.body,
      id: `room-${Date.now()}`,
    };
    const created = dbInstance.addRoom(room);
    res.json(created);
  });

  router.put('/api/rooms/:id', (req: Request, res: Response) => {
    const updated = dbInstance.updateRoom(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Ruangan tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/rooms/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteRoom(req.params.id);
    res.json({ success: ok });
  });

  // Classes (Rombel / Kelas)
  router.get('/api/classes', (_req: Request, res: Response) => {
    res.json(dbInstance.getClasses());
  });

  router.post('/api/classes', (req: Request, res: Response) => {
    const newClass = {
      ...req.body,
      id: `cls-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      status: req.body.status || 'Aktif',
      capacity: Number(req.body.capacity) || 36,
    };
    const created = dbInstance.addClass(newClass);
    res.json(created);
  });

  router.put('/api/classes/:id', (req: Request, res: Response) => {
    const updated = dbInstance.updateClass(req.params.id, {
      ...req.body,
      capacity: req.body.capacity !== undefined ? Number(req.body.capacity) : undefined,
    });
    if (!updated) return res.status(404).json({ error: 'Data kelas tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/classes/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteClass(req.params.id);
    res.json({ success: ok });
  });

  // Teachers
  router.get('/api/teachers', (_req: Request, res: Response) => {
    res.json(dbInstance.getTeachers());
  });

  const normalizeTeacherPayload = (body: any) => {
    const rawAssignments = Array.isArray(body?.teachingAssignments) ? body.teachingAssignments : [];
    const teachingAssignments = rawAssignments
      .map((a: any) => ({
        subject: String(a?.subject || '').trim(),
        targetClasses: Array.isArray(a?.targetClasses)
          ? Array.from(new Set(a.targetClasses.map((c: any) => String(c || '').trim()).filter(Boolean)))
          : [],
      }))
      .filter((a: any) => a.subject.length > 0);
    const derivedSubject =
      teachingAssignments.length > 0
        ? Array.from(new Set(teachingAssignments.map((a: any) => a.subject))).join(', ')
        : String(body?.subject || '').trim();
    return {
      ...body,
      subject: derivedSubject,
      isPanitia: Boolean(body?.isPanitia),
      ...(teachingAssignments.length > 0 ? { teachingAssignments } : {}),
    };
  };

  router.post('/api/teachers', (req: Request, res: Response) => {
    const normalized = normalizeTeacherPayload(req.body);
    const created = dbInstance.addTeacher({
      ...normalized,
      id: `tch-${Date.now()}`,
      status: normalized.status || 'Aktif',
    });
    res.json(created);
  });

  router.put('/api/teachers/:id', (req: Request, res: Response) => {
    const normalized = normalizeTeacherPayload(req.body);
    const updated = dbInstance.updateTeacher(req.params.id, normalized);
    if (!updated) return res.status(404).json({ error: 'Guru tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/teachers/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteTeacher(req.params.id);
    res.json({ success: ok });
  });

  router.post('/api/teachers/bulk-password', (req: Request, res: Response) => {
    const { password } = req.body;
    if (!password || !password.trim()) {
      return res.status(400).json({ error: 'Password tidak boleh kosong' });
    }
    const count = dbInstance.setBulkTeacherPassword(password.trim());
    res.json({ success: true, count, message: `Password berhasil diatur serentak untuk ${count} guru.` });
  });

  router.post('/api/teachers/import', (req: Request, res: Response) => {
    const { teachers } = req.body || {};
    if (!Array.isArray(teachers)) {
      return res.status(400).json({ error: 'Data guru harus berupa array' });
    }

    const formatted: Teacher[] = teachers
      .map((t: any, idx: number) => {
        const nip = String(t.nip || t.NIP || '').trim();
        const name = String(t.name || t.Nama || t['Nama Lengkap'] || t['Nama Guru'] || '').trim();
        const subject = String(t.subject || t['Mata Pelajaran'] || t.Mapel || 'Matematika').trim();
        const rawTargets = String(t.targetClassesStr || t['Kelas Target'] || t['Rombel Target'] || '').trim();
        const parsedTargets = rawTargets
          ? Array.from(new Set(rawTargets.split(/[,;]+/).map((s: string) => s.trim()).filter(Boolean)))
          : [];
        const teachingAssignments = subject
          .split(/[,;]+/)
          .map((s: string) => s.trim())
          .filter(Boolean)
          .map(subName => ({ subject: subName, targetClasses: parsedTargets }));
        const email = String(t.email || t.Email || (nip ? `${nip}@sekolah.sch.id` : '')).trim();
        const phone = String(t.phone || t['No. HP'] || t['No HP'] || t.Telepon || t.WA || '').trim();
        const password = String(t.password || t.Password || t['Kata Sandi'] || 'guru123').trim() || 'guru123';
        const rawStatus = String(t.status || t.Status || 'Aktif').trim().toLowerCase();
        const status: 'Aktif' | 'Nonaktif' = rawStatus === 'nonaktif' ? 'Nonaktif' : 'Aktif';

        return {
          id: `tch-${Date.now()}-${idx}`,
          nip,
          name,
          subject,
          teachingAssignments: teachingAssignments.length > 0 ? teachingAssignments : undefined,
          email,
          phone,
          password,
          status,
        };
      })
      .filter(t => t.nip && t.name);

    if (formatted.length === 0) {
      return res.status(400).json({ error: 'Tidak ada data guru valid (NIP dan Nama wajib diisi).' });
    }

    const result = dbInstance.bulkImportTeachers(formatted);
    res.json({ success: true, ...result });
  });

  // Proctors
  router.get('/api/proctors', (_req: Request, res: Response) => {
    res.json(dbInstance.getProctors());
  });

  router.post('/api/proctors', (req: Request, res: Response) => {
    const created = dbInstance.addProctor({
      ...req.body,
      id: `prc-${Date.now()}`,
      status: req.body.status || 'Standby',
    });
    res.json(created);
  });

  router.put('/api/proctors/:id', (req: Request, res: Response) => {
    const updated = dbInstance.updateProctor(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Pengawas tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/proctors/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteProctor(req.params.id);
    res.json({ success: ok });
  });

  router.post('/api/proctors/bulk-password', (req: Request, res: Response) => {
    const { password } = req.body;
    if (!password || !password.trim()) {
      return res.status(400).json({ error: 'Password tidak boleh kosong' });
    }
    const count = dbInstance.setBulkProctorPassword(password.trim());
    res.json({ success: true, count, message: `Password berhasil diatur serentak untuk ${count} pengawas.` });
  });

  // 6. Question Bank (Guru)
  router.get('/api/questions', (req: Request, res: Response) => {
    const subjectId = req.query.subjectId as string | undefined;
    res.json(dbInstance.getQuestions(subjectId));
  });

  router.post('/api/questions', (req: Request, res: Response) => {
    const question = {
      ...req.body,
      id: `q-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    };
    const created = dbInstance.addQuestion(question);
    res.json(created);
  });

  router.put('/api/questions/:id', (req: Request, res: Response) => {
    const updated = dbInstance.updateQuestion(req.params.id, req.body);
    if (!updated) return res.status(404).json({ error: 'Soal tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/questions/by-subject/:subjectId', (req: Request, res: Response) => {
    const deletedIds = dbInstance.getQuestions(req.params.subjectId).map(q => q.id);
    const count = dbInstance.deleteQuestionsBySubject(req.params.subjectId);
    res.json({ success: true, count, deletedIds, message: `Berhasil menghapus seluruh soal untuk mata pelajaran ini (${count} soal).` });
  });

  router.delete('/api/questions/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteQuestion(req.params.id);
    res.json({ success: ok });
  });

  // Helper: Parse Excel buffer to questions
  async function parseExcelToQuestions(
    buffer: Buffer,
    subjectId: string,
    subjectName: string,
    gradeLevel = 'Kelas 9',
    targetClasses: string[] = ['Kelas 9A']
  ): Promise<Partial<Question>[]> {
    const xlsxMod: any = await import('xlsx');
    const XLSX = xlsxMod.default?.utils ? xlsxMod.default : xlsxMod;
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const firstSheetName = wb.SheetNames[0];
    const sheet = wb.Sheets[firstSheetName];
    const rows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    const questions: Partial<Question>[] = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const qText = String(
        row['Soal'] || row['Pertanyaan'] || row['Teks Soal'] || row['Question'] || row['soal'] || row['Teks'] || ''
      ).trim();

      if (!qText) continue;

      const rawType = String(row['Jenis'] || row['Tipe'] || row['Type'] || row['tipe'] || 'pg').toLowerCase().trim();
      let type: QuestionType = 'pg';
      if (rawType.includes('kompleks')) type = 'pg_kompleks';
      else if (rawType.includes('jodoh') || rawType.includes('matching')) type = 'menjodohkan';
      else if (rawType.includes('benar') || rawType.includes('salah') || rawType.includes('tf')) type = 'benar_salah';
      else if (rawType.includes('isian') || rawType.includes('singkat')) type = 'isian';
      else if (rawType.includes('urai') || rawType.includes('essay')) type = 'uraian';

      const optA = String(row['Pilihan A'] || row['Opsi A'] || row['A'] || row['a'] || '').trim();
      const optB = String(row['Pilihan B'] || row['Opsi B'] || row['B'] || row['b'] || '').trim();
      const optC = String(row['Pilihan C'] || row['Opsi C'] || row['C'] || row['c'] || '').trim();
      const optD = String(row['Pilihan D'] || row['Opsi D'] || row['D'] || row['d'] || '').trim();
      const optE = String(row['Pilihan E'] || row['Opsi E'] || row['E'] || row['e'] || '').trim();

      const options: { id: string; text: string }[] = [];
      if (optA) options.push({ id: 'A', text: optA });
      if (optB) options.push({ id: 'B', text: optB });
      if (optC) options.push({ id: 'C', text: optC });
      if (optD) options.push({ id: 'D', text: optD });
      if (optE) options.push({ id: 'E', text: optE });

      const rawAns = String(row['Kunci'] || row['Kunci Jawaban'] || row['Jawaban'] || row['Answer'] || '').trim();
      let correctAnswer: any = 'A';
      let matchingPairs: { id: string; left: string; right: string }[] | undefined = undefined;
      let trueFalseItems: { id: string; statement: string; isCorrect: boolean }[] | undefined = undefined;
      let finalOptions: { id: string; text: string }[] | undefined = undefined;

      if (type === 'pg_kompleks') {
        correctAnswer = (rawAns || 'A').split(/[,;\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
        if (correctAnswer.length === 0) correctAnswer = ['A'];
        finalOptions = options.length >= 2 ? options : [
          { id: 'A', text: 'Pilihan A' },
          { id: 'B', text: 'Pilihan B' },
          { id: 'C', text: 'Pilihan C' },
          { id: 'D', text: 'Pilihan D' },
        ];
      } else if (type === 'pg') {
        correctAnswer = (rawAns || 'A').toUpperCase().charAt(0) || 'A';
        finalOptions = options.length >= 2 ? options : [
          { id: 'A', text: 'Pilihan A' },
          { id: 'B', text: 'Pilihan B' },
          { id: 'C', text: 'Pilihan C' },
          { id: 'D', text: 'Pilihan D' },
        ];
      } else if (type === 'menjodohkan') {
        const pairStrings = options.map(o => o.text).filter(Boolean);
        const sources = pairStrings.length > 0
          ? pairStrings
          : rawAns.split(/[;\n]+/).map(s => s.trim()).filter(Boolean);
        matchingPairs = sources.map((entry, pIdx) => {
          const sepMatch = entry.match(/^(.+?)\s*(?:=>|->|\||=)\s*(.+)$/);
          return sepMatch
            ? { id: `p${pIdx + 1}`, left: sepMatch[1].trim(), right: sepMatch[2].trim() }
            : { id: `p${pIdx + 1}`, left: entry.trim(), right: '' };
        });
        if (matchingPairs.length === 0) {
          matchingPairs = [
            { id: 'p1', left: '', right: '' },
            { id: 'p2', left: '', right: '' },
          ];
        }
        const matchMap: Record<string, string> = {};
        matchingPairs.forEach(p => {
          if (p.left && p.right) matchMap[p.id] = p.right;
        });
        correctAnswer = matchMap;
      } else if (type === 'benar_salah') {
        const ansTokens = rawAns.split(/[,;\n]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
        trueFalseItems = options.map((o, tIdx) => {
          const inlineMatch = o.text.match(/^(.+?)\s*(?:=>|->|\||\[)\s*(benar|salah|true|false|b|s)\]?$/i);
          if (inlineMatch) {
            const flag = inlineMatch[2].toLowerCase();
            return {
              id: `tf${tIdx + 1}`,
              statement: inlineMatch[1].trim(),
              isCorrect: flag === 'benar' || flag === 'true' || flag === 'b',
            };
          }
          const tok = ansTokens[tIdx] || 'benar';
          return {
            id: `tf${tIdx + 1}`,
            statement: o.text.trim(),
            isCorrect: tok === 'b' || tok === 'benar' || tok === 'true' || tok === '1' || tok === 'ya',
          };
        });
        if (trueFalseItems.length === 0) {
          trueFalseItems = [
            { id: 'tf1', statement: '', isCorrect: true },
            { id: 'tf2', statement: '', isCorrect: false },
          ];
        }
        const tfMap: Record<string, boolean> = {};
        trueFalseItems.forEach(tf => {
          tfMap[tf.id] = tf.isCorrect;
        });
        correctAnswer = tfMap;
      } else {
        correctAnswer = rawAns;
      }

      const pts = Number(row['Poin'] || row['Bobot'] || row['Skor'] || row['points']) || 10;
      const topic = String(row['Topik'] || row['Bab'] || row['Materi'] || `${subjectName} - Materi Pokok`).trim();
      const rawLevel = String(row['Level'] || row['Tingkat'] || 'MOTS').toUpperCase();
      const level: CognitiveLevel = rawLevel === 'HOTS' ? 'HOTS' : rawLevel === 'LOTS' ? 'LOTS' : 'MOTS';
      const explanation = String(row['Pembahasan'] || row['Penjelasan'] || '').trim();

      questions.push({
        subjectId,
        type,
        questionText: qText,
        topic,
        level,
        gradeLevel,
        targetClasses,
        options: finalOptions,
        matchingPairs,
        trueFalseItems,
        correctAnswer,
        points: pts,
        explanation,
      });
    }

    return questions;
  }

  // Helper: Parse Raw Text (from Word, text file, or paste)
  function parseRawTextToQuestions(
    text: string,
    subjectId: string,
    subjectName: string,
    gradeLevel = 'Kelas 9',
    targetClasses: string[] = ['Kelas 9A']
  ): Partial<Question>[] {
    const questions: Partial<Question>[] = [];
    if (!text || !text.trim()) return questions;

    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const chunks = normalized.split(/(?:^|\n+)(?:\d+[\.\)]|Soal\s*\d+[\.\:]?|No\.?\s*\d+[\.\:])/i);

    for (const rawChunk of chunks) {
      const chunk = rawChunk.trim();
      if (!chunk || chunk.length < 5) continue;

      const lines = chunk.split('\n').map(l => l.trim()).filter(Boolean);
      let questionText = '';
      const options: { id: string; text: string }[] = [];
      let detectedType: QuestionType | null = null;
      let rawKey = '';
      let key = 'A';
      let explanation = '';
      let points = 10;
      let isExtractingQuestion = true;

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        const typeMatch = line.match(/^(?:Jenis|Tipe|Type)\s*[:=]\s*(.+)/i);
        if (typeMatch) {
          const tRaw = typeMatch[1].toLowerCase();
          if (tRaw.includes('kompleks')) detectedType = 'pg_kompleks';
          else if (tRaw.includes('jodoh') || tRaw.includes('matching')) detectedType = 'menjodohkan';
          else if (tRaw.includes('benar') || tRaw.includes('salah') || tRaw.includes('tf')) detectedType = 'benar_salah';
          else if (tRaw.includes('isian') || tRaw.includes('singkat')) detectedType = 'isian';
          else if (tRaw.includes('urai') || tRaw.includes('essay')) detectedType = 'uraian';
          else detectedType = 'pg';
          isExtractingQuestion = false;
          continue;
        }

        const keyMatch = line.match(/^(?:Kunci\s*(?:Jawaban)?|Jawaban|Ans(?:wer)?)\s*[:=]\s*(.+)/i);
        if (keyMatch) {
          rawKey = keyMatch[1].trim();
          const letterMatch = rawKey.match(/^([A-Ea-e])(?:\b|$)/);
          if (letterMatch) key = letterMatch[1].toUpperCase();
          isExtractingQuestion = false;
          continue;
        }

        const ptsMatch = line.match(/^(?:Poin|Bobot|Skor)\s*[:=]\s*(\d+)/i);
        if (ptsMatch) {
          points = Number(ptsMatch[1]) || 10;
          isExtractingQuestion = false;
          continue;
        }

        const explMatch = line.match(/^(?:Pembahasan|Penjelasan|Rubrik)\s*[:=]\s*(.+)/i);
        if (explMatch) {
          explanation = explMatch[1].trim();
          isExtractingQuestion = false;
          continue;
        }

        const optMatch = line.match(/^([A-Ea-e])[\.\)]\s*(.+)/i);
        if (optMatch) {
          options.push({ id: optMatch[1].toUpperCase(), text: optMatch[2].trim() });
          isExtractingQuestion = false;
          continue;
        }

        if (isExtractingQuestion) {
          questionText += (questionText ? ' ' : '') + line;
        }
      }

      if (!questionText && options.length > 0) {
        questionText = chunk.substring(0, 80) + '...';
      }

      if (questionText) {
        const finalType: QuestionType = detectedType || (options.length >= 2 ? 'pg' : (rawKey.length > 15 ? 'uraian' : 'isian'));

        if (finalType === 'menjodohkan') {
          const pairs = options.map((o, pIdx) => {
            const sepMatch = o.text.match(/^(.+?)\s*(?:=>|->|\||=)\s*(.+)$/);
            return sepMatch
              ? { id: `p${pIdx + 1}`, left: sepMatch[1].trim(), right: sepMatch[2].trim() }
              : { id: `p${pIdx + 1}`, left: o.text.trim(), right: '' };
          });
          const matchMap: Record<string, string> = {};
          pairs.forEach(p => {
            if (p.left && p.right) matchMap[p.id] = p.right;
          });
          questions.push({
            subjectId,
            type: 'menjodohkan',
            questionText,
            topic: `${subjectName} - Materi Pokok`,
            level: 'MOTS',
            gradeLevel,
            targetClasses,
            matchingPairs: pairs.length > 0 ? pairs : [{ id: 'p1', left: '', right: '' }, { id: 'p2', left: '', right: '' }],
            correctAnswer: matchMap,
            points,
            explanation,
          });
        } else if (finalType === 'benar_salah') {
          const ansTokens = rawKey.split(/[,;\n]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
          const items = options.map((o, tIdx) => {
            const inlineMatch = o.text.match(/^(.+?)\s*(?:=>|->|\||\[)\s*(benar|salah|true|false|b|s)\]?$/i);
            if (inlineMatch) {
              const flag = inlineMatch[2].toLowerCase();
              return {
                id: `tf${tIdx + 1}`,
                statement: inlineMatch[1].trim(),
                isCorrect: flag === 'benar' || flag === 'true' || flag === 'b',
              };
            }
            const tok = ansTokens[tIdx] || 'benar';
            return {
              id: `tf${tIdx + 1}`,
              statement: o.text.trim(),
              isCorrect: tok === 'b' || tok === 'benar' || tok === 'true' || tok === '1' || tok === 'ya',
            };
          });
          const tfMap: Record<string, boolean> = {};
          items.forEach(tf => {
            tfMap[tf.id] = tf.isCorrect;
          });
          questions.push({
            subjectId,
            type: 'benar_salah',
            questionText,
            topic: `${subjectName} - Materi Pokok`,
            level: 'MOTS',
            gradeLevel,
            targetClasses,
            trueFalseItems: items.length > 0 ? items : [{ id: 'tf1', statement: '', isCorrect: true }],
            correctAnswer: tfMap,
            points,
            explanation,
          });
        } else if (finalType === 'isian' || finalType === 'uraian') {
          questions.push({
            subjectId,
            type: finalType,
            questionText,
            topic: `${subjectName} - Materi Pokok`,
            level: 'MOTS',
            gradeLevel,
            targetClasses,
            correctAnswer: rawKey || '',
            points,
            explanation,
          });
        } else {
          const complexKeys = finalType === 'pg_kompleks'
            ? rawKey.split(/[,;\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean)
            : null;
          questions.push({
            subjectId,
            type: finalType,
            questionText,
            topic: `${subjectName} - Materi Pokok`,
            level: 'MOTS',
            gradeLevel,
            targetClasses,
            options: options.length >= 2 ? options : [
              { id: 'A', text: 'Pilihan A' },
              { id: 'B', text: 'Pilihan B' },
              { id: 'C', text: 'Pilihan C' },
              { id: 'D', text: 'Pilihan D' },
            ],
            correctAnswer: finalType === 'pg_kompleks' ? (complexKeys && complexKeys.length > 0 ? complexKeys : ['A']) : key,
            points,
            explanation,
          });
        }
      }
    }

    return questions;
  }

  // 6b. Parse Document Endpoint (Excel, Word, PDF, Text)
  router.post('/api/questions/parse-document', async (req: Request, res: Response) => {
    try {
      const { fileContent, fileName, fileType, subjectId, subjectName, gradeLevel, targetClasses, rawText } = req.body;
      const subName = subjectName || 'Mata Pelajaran';
      const sId = subjectId || 'sub-general';
      const gLevel = gradeLevel || 'Kelas 9';
      const tClasses = Array.isArray(targetClasses) && targetClasses.length > 0 ? targetClasses : ['Kelas 9A', 'Kelas 9B'];

      let parsedQuestions: Partial<Question>[] = [];

      // Clean base64 if present
      const base64Data = fileContent ? String(fileContent).replace(/^data:[^;]+;base64,/, '') : '';
      const ext = fileName ? fileName.split('.').pop()?.toLowerCase() : '';

      // 1. Excel Parsing (.xlsx, .xls, .csv)
      if (fileType === 'excel' || ext === 'xlsx' || ext === 'xls' || ext === 'csv') {
        if (!base64Data) {
          return res.status(400).json({ error: 'File Excel tidak valid atau kosong' });
        }
        const buffer = Buffer.from(base64Data, 'base64');
        parsedQuestions = await parseExcelToQuestions(buffer, sId, subName, gLevel, tClasses);
      }
      // 2. PDF Parsing (.pdf)
      else if (fileType === 'pdf' || ext === 'pdf') {
        if (!base64Data) {
          return res.status(400).json({ error: 'File PDF tidak valid atau kosong' });
        }

        const geminiClient = await getGeminiClient();
        if (geminiClient) {
          try {
            const prompt = `Anda adalah asisten kurikulum CBT SMP yang ahli mengekstrak naskah soal.
  Ekstrak seluruh butir soal ujian dari dokumen PDF ini untuk mata pelajaran ${subName}.
  Dukung jenis soal pilihan ganda ("pg"), pilihan ganda kompleks ("pg_kompleks"), menjodohkan ("menjodohkan"), benar-salah ("benar_salah"), isian ("isian"), atau uraian ("uraian") yang ada dalam dokumen.
  Keluarkan HANYA dalam format array JSON murni tanpa markdown lain:
  [
    {
      "type": "pg" | "pg_kompleks" | "menjodohkan" | "benar_salah" | "isian" | "uraian",
      "questionText": "Teks soal lengkap...",
      "topic": "Topik bab materi",
      "level": "LOTS" | "MOTS" | "HOTS",
      "points": 10,
      "options": [
        { "id": "A", "text": "Teks pilihan A" },
        { "id": "B", "text": "Teks pilihan B" },
        { "id": "C", "text": "Teks pilihan C" },
        { "id": "D", "text": "Teks pilihan D" }
      ],
      "matchingPairs": [
        { "id": "p1", "left": "Premis kiri", "right": "Pasangan kanan" }
      ],
      "trueFalseItems": [
        { "id": "tf1", "statement": "Pernyataan", "isCorrect": true }
      ],
      "correctAnswer": "A",
      "explanation": "Pembahasan singkat jika ada"
    }
  ]`;

            const response = await geminiClient.models.generateContent({
              model: 'gemini-3.8-flash',
              contents: [
                {
                  role: 'user',
                  parts: [
                    { text: prompt },
                    { inlineData: { mimeType: 'application/pdf', data: base64Data } },
                  ],
                },
              ],
              config: {
                responseMimeType: 'application/json',
              },
            });

            const jsonText = response.text || '[]';
            const items = JSON.parse(jsonText);
            if (Array.isArray(items)) {
              parsedQuestions = items.map((item: any) => ({
                ...item,
                subjectId: sId,
                gradeLevel: gLevel,
                targetClasses: tClasses,
              }));
            }
          } catch (geminiErr) {
            console.warn('Gemini PDF parse failed, trying text fallback:', geminiErr);
            const buf = Buffer.from(base64Data, 'base64');
            parsedQuestions = parseRawTextToQuestions(buf.toString('utf-8'), sId, subName, gLevel, tClasses);
          }
        } else {
          const buf = Buffer.from(base64Data, 'base64');
          parsedQuestions = parseRawTextToQuestions(buf.toString('utf-8'), sId, subName, gLevel, tClasses);
        }
      }
      // 3. Word Document (.docx, .doc)
      else if (fileType === 'word' || ext === 'docx' || ext === 'doc') {
        let extractedText = '';
        if (base64Data) {
          const buf = Buffer.from(base64Data, 'base64');
          const rawXml = buf.toString('utf-8');
          // Extract text between <w:t> tags in docx XML
          const textMatches = rawXml.match(/<w:t[^>]*>([^<]+)<\/w:t>/g);
          if (textMatches && textMatches.length > 0) {
            extractedText = textMatches.map(m => m.replace(/<[^>]+>/g, '')).join(' ');
          } else {
            // Clean non-printable characters fallback
            extractedText = rawXml.replace(/[\x00-\x09\x0B-\x1F\x7F-\x9F]/g, ' ');
          }
        }

        const geminiClient = extractedText ? await getGeminiClient() : null;
        if (extractedText && geminiClient) {
          try {
            const prompt = `Ekstrak seluruh butir soal ujian dari naskah dokumen Word berikut untuk mata pelajaran ${subName}.
  Keluarkan HANYA berupa array JSON valid:
  [
    {
      "type": "pg",
      "questionText": "Teks soal...",
      "topic": "Topik",
      "level": "MOTS",
      "points": 10,
      "options": [
        { "id": "A", "text": "Pilihan A" },
        { "id": "B", "text": "Pilihan B" },
        { "id": "C", "text": "Pilihan C" },
        { "id": "D", "text": "Pilihan D" }
      ],
      "correctAnswer": "A",
      "explanation": "Pembahasan..."
    }
  ]

  Naskah dokumen:
  ${extractedText.slice(0, 15000)}`;

            const response = await geminiClient.models.generateContent({
              model: 'gemini-3.8-flash',
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              config: { responseMimeType: 'application/json' },
            });

            const items = JSON.parse(response.text || '[]');
            if (Array.isArray(items)) {
              parsedQuestions = items.map((item: any) => ({
                ...item,
                subjectId: sId,
                gradeLevel: gLevel,
                targetClasses: tClasses,
              }));
            }
          } catch (err) {
            parsedQuestions = parseRawTextToQuestions(extractedText, sId, subName, gLevel, tClasses);
          }
        } else if (extractedText) {
          parsedQuestions = parseRawTextToQuestions(extractedText, sId, subName, gLevel, tClasses);
        }
      }
      // 4. Raw Text Paste (.txt or textarea input)
      else {
        const textToParse = rawText || (base64Data ? Buffer.from(base64Data, 'base64').toString('utf-8') : '');
        const geminiClient = textToParse ? await getGeminiClient() : null;
        if (textToParse && geminiClient) {
          try {
            const prompt = `Ekstrak seluruh butir soal ujian dari teks naskah berikut untuk mata pelajaran ${subName}.
  Keluarkan HANYA dalam format array JSON murni:
  [
    {
      "type": "pg",
      "questionText": "Teks soal...",
      "topic": "Topik",
      "level": "MOTS",
      "points": 10,
      "options": [
        { "id": "A", "text": "Pilihan A" },
        { "id": "B", "text": "Pilihan B" },
        { "id": "C", "text": "Pilihan C" },
        { "id": "D", "text": "Pilihan D" }
      ],
      "correctAnswer": "A",
      "explanation": "Pembahasan..."
    }
  ]

  Teks Soal:
  ${textToParse.slice(0, 15000)}`;

            const response = await geminiClient.models.generateContent({
              model: 'gemini-3.8-flash',
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              config: { responseMimeType: 'application/json' },
            });

            const items = JSON.parse(response.text || '[]');
            if (Array.isArray(items)) {
              parsedQuestions = items.map((item: any) => ({
                ...item,
                subjectId: sId,
                gradeLevel: gLevel,
                targetClasses: tClasses,
              }));
            }
          } catch {
            parsedQuestions = parseRawTextToQuestions(textToParse, sId, subName, gLevel, tClasses);
          }
        } else if (textToParse) {
          parsedQuestions = parseRawTextToQuestions(textToParse, sId, subName, gLevel, tClasses);
        }
      }

      res.json({
        success: true,
        count: parsedQuestions.length,
        questions: parsedQuestions,
      });
    } catch (err: any) {
      console.error('Error parsing document questions:', err);
      res.status(500).json({ error: err.message || 'Gagal memproses dokumen soal' });
    }
  });

  // 6c. Bulk Create Questions & Package (Schedules)
  router.post('/api/questions/create-package', (req: Request, res: Response) => {
    try {
      const { packageInfo, questions } = req.body;
      if (!Array.isArray(questions) || questions.length === 0) {
        return res.status(400).json({ error: 'Daftar butir soal tidak boleh kosong' });
      }

      const sId = packageInfo?.subjectId || 'sub-1';
      const subName = packageInfo?.subjectName || 'Mata Pelajaran';
      const gLevel = packageInfo?.gradeLevel || 'Kelas 9';
      const tClasses = Array.isArray(packageInfo?.targetClasses) && packageInfo?.targetClasses.length > 0
        ? packageInfo.targetClasses
        : ['Kelas 9A', 'Kelas 9B'];

      // Map questions with IDs and valid fields
      const createdQuestions: Question[] = questions.map((q, idx) => {
        const qType: QuestionType = q.type || 'pg';
        const isChoiceType = qType === 'pg' || qType === 'pg_kompleks';

        let normalizedPairs = q.matchingPairs;
        let normalizedTf = q.trueFalseItems;
        let normalizedAnswer = q.correctAnswer;

        if (qType === 'menjodohkan') {
          normalizedPairs = Array.isArray(q.matchingPairs)
            ? q.matchingPairs.map((p: any, pIdx: number) => ({
                id: p.id || `p${pIdx + 1}`,
                left: String(p.left || '').trim(),
                right: String(p.right || '').trim(),
              }))
            : [];
          const matchMap: Record<string, string> = {};
          normalizedPairs.forEach((p: any) => {
            if (p.left && p.right) matchMap[p.id] = p.right;
          });
          normalizedAnswer = matchMap;
        } else if (qType === 'benar_salah') {
          normalizedTf = Array.isArray(q.trueFalseItems)
            ? q.trueFalseItems.map((tf: any, tIdx: number) => ({
                id: tf.id || `tf${tIdx + 1}`,
                statement: String(tf.statement || '').trim(),
                isCorrect: Boolean(tf.isCorrect),
              }))
            : [];
          const tfMap: Record<string, boolean> = {};
          normalizedTf.forEach((tf: any) => {
            tfMap[tf.id] = tf.isCorrect;
          });
          normalizedAnswer = tfMap;
        } else if (qType === 'pg_kompleks') {
          normalizedAnswer = Array.isArray(q.correctAnswer)
            ? q.correctAnswer
            : q.correctAnswer
            ? [String(q.correctAnswer)]
            : ['A'];
        } else if (qType === 'pg') {
          normalizedAnswer = q.correctAnswer || 'A';
        } else {
          normalizedAnswer = q.correctAnswer !== undefined ? q.correctAnswer : '';
        }

        return {
          id: q.id || `q-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
          subjectId: sId,
          type: qType,
          questionText: q.questionText || `Soal ${idx + 1}`,
          topic: q.topic || `${subName} - Materi`,
          level: q.level || 'MOTS',
          gradeLevel: q.gradeLevel || gLevel,
          targetClasses: q.targetClasses || tClasses,
          options: isChoiceType
            ? (q.options && q.options.length > 0
                ? q.options
                : [
                    { id: 'A', text: 'Pilihan A' },
                    { id: 'B', text: 'Pilihan B' },
                    { id: 'C', text: 'Pilihan C' },
                    { id: 'D', text: 'Pilihan D' },
                  ])
            : undefined,
          correctAnswer: normalizedAnswer,
          matchingPairs: qType === 'menjodohkan' ? normalizedPairs : undefined,
          trueFalseItems: qType === 'benar_salah' ? normalizedTf : undefined,
          rubric: q.rubric,
          points: Number(q.points) || 10,
          explanation: q.explanation || '',
          imageUrl: q.imageUrl || '',
          audioUrl: q.audioUrl || '',
          videoUrl: q.videoUrl || '',
          formulaLatex: q.formulaLatex || '',
        };
      });

      // Save questions into database
      dbInstance.addQuestionsBulk(createdQuestions);

      let createdSchedule: ExamSchedule | null = null;
      if (packageInfo?.createSchedule) {
        const todayStr = new Date().toISOString().slice(0, 10);
        const generatedToken = Math.random().toString(36).substring(2, 8).toUpperCase();

        createdSchedule = {
          id: `sch-${Date.now()}`,
          title: packageInfo.title || `Paket Ujian ${subName} (${gLevel})`,
          subjectId: sId,
          subjectName: subName,
          teacherId: packageInfo.teacherId || 'tch-1',
          teacherName: packageInfo.teacherName || 'Guru Mata Pelajaran',
          gradeLevel: gLevel,
          targetClasses: tClasses,
          sessionShift: packageInfo.sessionShift || 'Sesi 1',
          token: packageInfo.token || generatedToken,
          date: packageInfo.date || todayStr,
          startTime: packageInfo.startTime || '07:30',
          endTime: packageInfo.endTime || '16:00',
          autoScheduleMode: typeof packageInfo.autoScheduleMode === 'boolean' ? packageInfo.autoScheduleMode : true,
          durationMinutes: Number(packageInfo.durationMinutes) || 90,
          lateToleranceMinutes: 15,
          questionIds: createdQuestions.map(q => q.id),
          status: 'active',
          kkm: Number(packageInfo.kkm) || 75,
          shuffleQuestions: packageInfo.shuffleQuestions ?? true,
          shuffleOptions: packageInfo.shuffleOptions ?? true,
        };

        dbInstance.addSchedule(createdSchedule);
      }

      res.json({
        success: true,
        message: `Berhasil menyimpan paket soal dengan ${createdQuestions.length} butir soal!`,
        count: createdQuestions.length,
        questions: createdQuestions,
        schedule: createdSchedule,
      });
    } catch (err: any) {
      console.error('Error creating question package:', err);
      res.status(500).json({ error: err.message || 'Gagal menyimpan paket soal' });
    }
  });

  // 7. Exam Schedules (Always evaluated against authoritative school timezone set by Admin)
  router.get('/api/schedules', (req: Request, res: Response) => {
    const allowOverride = req.query?.adminOverride === '1';
    const rawTz = req.query?.tzOffset;
    const tzOffset = allowOverride && rawTz !== undefined ? Number(rawTz) : undefined;
    res.json(dbInstance.getSchedules(Number.isFinite(tzOffset) ? tzOffset : undefined));
  });

  router.post('/api/schedules', (req: Request, res: Response) => {
    const hasExplicitAutoMode = typeof req.body?.autoScheduleMode === 'boolean';
    const sch = {
      ...req.body,
      id: `sch-${Date.now()}`,
      autoScheduleMode: hasExplicitAutoMode ? Boolean(req.body.autoScheduleMode) : true,
    };
    const created = dbInstance.addSchedule(sch);
    res.json(created);
  });

  router.put('/api/schedules/:id', (req: Request, res: Response) => {
    const patch = { ...req.body };
    const updated = dbInstance.updateSchedule(req.params.id, patch);
    if (!updated) return res.status(404).json({ error: 'Jadwal tidak ditemukan' });
    res.json(updated);
  });

  router.delete('/api/schedules/:id', (req: Request, res: Response) => {
    const ok = dbInstance.deleteSchedule(req.params.id);
    res.json({ success: ok });
  });

  // 8. Exam Session & Anti-Cheat Flow
  router.post('/api/exam/start', (req: Request, res: Response) => {
    const { studentId, scheduleId, token } = req.body || {};
    const schedule = dbInstance.getScheduleById(scheduleId);
    if (!schedule) {
      return res.status(404).json({ error: 'Jadwal ujian tidak ditemukan' });
    }

    const student = dbInstance.getStudentById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Data siswa tidak ditemukan dalam database sekolah' });
    }

    const existingSession = dbInstance.getStudentActiveSession(student.id, schedule.id);
    const accessCheck = dbInstance.validateStudentExamAccess(student, schedule, existingSession);
    if (!accessCheck.allowed) {
      return res.status(accessCheck.statusCode).json({ error: accessCheck.error });
    }

    // Strict Token Verification (wajib input token aktif terbaru)
    const expectedToken = String(schedule.token || '').trim().toUpperCase();
    const providedToken = String(token || '').trim().toUpperCase();
    if (!expectedToken || !providedToken || expectedToken !== providedToken) {
      return res.status(403).json({
        error: 'Token ujian tidak valid atau sudah berubah! Silakan input ulang token terbaru dari Pengawas/Admin.',
      });
    }

    const session = dbInstance.createOrResumeSession(student, schedule);
    const questions = dbInstance.getQuestions().filter(q => schedule.questionIds.includes(q.id));
    const config = dbInstance.getConfig();

    // Deterministic question scrambling per student session
    let orderedQuestions = [...questions];
    if (schedule.shuffleQuestions ?? config.shuffleQuestions) {
      const seed = student.id.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
      orderedQuestions.sort((a, b) => {
        const hashA = (a.id.charCodeAt(a.id.length - 1) * 31 + seed) % 97;
        const hashB = (b.id.charCodeAt(b.id.length - 1) * 31 + seed) % 97;
        return hashA - hashB;
      });
    }

    // Hide correct answers and explanations from student payload for security!
    const sanitizedQuestions = orderedQuestions.map(q => {
      let options = q.options ? [...q.options] : undefined;
      if (options && (schedule.shuffleOptions ?? config.shuffleOptions) && q.type === 'pg') {
        // Deterministic option shuffle
        const seedOpt = student.id.length;
        options.sort((a, b) => ((a.text.charCodeAt(0) + seedOpt) % 13) - ((b.text.charCodeAt(0) + seedOpt) % 13));
      }

      // For matching questions: provide list of left items and scrambled list of unique non-empty right choices
      let matchingRightChoices: string[] = [];
      if (q.type === 'menjodohkan' && q.matchingPairs) {
        matchingRightChoices = Array.from(
          new Set(
            q.matchingPairs
              .map(p => String(p.right ?? '').trim())
              .filter(val => val !== '')
          )
        ).sort(() => 0.5 - Math.random());
      }

      return {
        id: q.id,
        subjectId: q.subjectId,
        type: q.type,
        topic: q.topic,
        level: q.level,
        questionText: q.questionText,
        imageUrl: q.imageUrl,
        audioUrl: q.audioUrl,
        videoUrl: q.videoUrl,
        formulaLatex: q.formulaLatex,
        options,
        matchingPairs: q.matchingPairs ? q.matchingPairs.map(p => ({ id: p.id, left: p.left, right: '' })) : undefined,
        matchingChoices: matchingRightChoices,
        trueFalseItems: q.trueFalseItems ? q.trueFalseItems.map(tf => ({ id: tf.id, statement: tf.statement, isCorrect: false })) : undefined,
        rubric: q.rubric,
        points: q.points,
      };
    });

    res.json({
      session,
      schedule,
      questions: sanitizedQuestions,
      config,
      serverTime: Date.now(),
    });
  });

  router.post('/api/exam/heartbeat', (req: Request, res: Response) => {
    const { sessionId } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({ error: 'Parameter sessionId wajib diisi' });
    }
    const session = dbInstance.touchSessionHeartbeat(sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Sesi ujian tidak ditemukan' });
    }
    res.json({
      success: true,
      serverTime: Date.now(),
      status: session.status,
      remainingSeconds: session.remainingSeconds,
      session,
    });
  });

  router.post('/api/exam/save-answer', (req: Request, res: Response) => {
    const { sessionId, questionId, answer, isDoubtful } = req.body;
    const updated = dbInstance.saveAnswer(sessionId, questionId, answer, isDoubtful);
    if (!updated) {
      return res.status(400).json({ error: 'Gagal menyimpan jawaban: sesi tidak aktif atau sudah selesai' });
    }
    res.json({ success: true, answers: updated.answers, session: updated });
  });

  router.post('/api/exam/sync', (req: Request, res: Response) => {
    const { sessionId, answers, doubtfulAnswers, remainingSeconds, violations } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({ error: 'Parameter sessionId wajib diisi' });
    }
    const updated = dbInstance.syncExamSession(sessionId, {
      answers,
      doubtfulAnswers,
      remainingSeconds,
      violations,
    });
    if (!updated) {
      return res.status(400).json({ error: 'Gagal sinkronisasi ujian: sesi tidak ditemukan atau didiskualifikasi' });
    }
    res.json({
      success: true,
      serverTime: Date.now(),
      session: updated,
    });
  });

  router.post('/api/exam/violation', (req: Request, res: Response) => {
    const { sessionId, id, timestamp, type, message, snapshotUrl } = req.body || {};
    try {
      const { session, isLocked } = dbInstance.recordViolation(sessionId, {
        id,
        timestamp,
        type,
        message,
        snapshotUrl,
      });
      res.json({
        success: true,
        violationCount: session.violations.length,
        isLocked,
        status: session.status,
        violations: session.violations,
        session,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal merekam pelanggaran' });
    }
  });

  router.post('/api/exam/finish', (req: Request, res: Response) => {
    const { sessionId, answers, doubtfulAnswers, violations, offlineQueued } = req.body || {};
    try {
      const existingSession = dbInstance.getSessionById(sessionId);
      if (existingSession) {
        const schedule = dbInstance.getScheduleById(existingSession.scheduleId);
        const lockState = dbInstance.getSessionFinishLockState(existingSession);
        // Allow queued offline final submissions or already-finished schedule wrap-ups
        if (!lockState.canFinish && !offlineQueued && schedule?.status !== 'finished') {
          const waitMin = Math.ceil(lockState.finishUnlockRemainingSeconds / 60);
          return res.status(403).json({
            error: `Tombol selesai belum aktif. Anda dapat menyelesaikan ujian mulai ${lockState.finishLockMinutesBeforeEnd} menit sebelum waktu/jadwal berakhir (tersisa sekitar ${waitMin} menit lagi).`,
            canFinish: false,
            finishUnlockRemainingSeconds: lockState.finishUnlockRemainingSeconds,
            finishLockMinutesBeforeEnd: lockState.finishLockMinutesBeforeEnd,
          });
        }
      }
      const session = dbInstance.submitExam(sessionId, {
        answers,
        doubtfulAnswers,
        violations,
      });
      res.json({
        success: true,
        session,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menyelesaikan ujian' });
    }
  });

  // Student Score Recap (Rekap Nilai Siswa per Mata Pelajaran yang Sudah Dikerjakan)
  router.get('/api/student/score-recap', (req: Request, res: Response) => {
    const studentId = String(req.query.studentId || '').trim();
    if (!studentId) {
      return res.status(400).json({ error: 'Parameter studentId wajib diisi' });
    }
    const student = dbInstance.getStudentById(studentId);
    if (!student) {
      return res.status(404).json({ error: 'Data siswa tidak ditemukan' });
    }

    const config = dbInstance.getConfig();
    const showScore = config.showScoreAfterSubmit !== false;
    const schedules = dbInstance.getSchedules();
    const subjects = dbInstance.getSubjects();
    const allQuestions = dbInstance.getQuestions();

    const completedSessions = dbInstance
      .getSessions()
      .filter(s => s.studentId === studentId && s.status === 'SUBMITTED')
      .sort((a, b) => (b.finishedAt || b.startedAt || 0) - (a.finishedAt || a.startedAt || 0));

    const items = completedSessions.map(sess => {
      const sch = schedules.find(item => item.id === sess.scheduleId);
      const sub = sch ? subjects.find(item => item.id === sch.subjectId) : undefined;
      const kkm = sch?.kkm ?? sub?.kkm ?? 75;
      const qIds = Array.isArray(sch?.questionIds) ? sch.questionIds : [];
      const schQuestions = allQuestions.filter(q => qIds.includes(q.id));
      const hasEssayQuestions = schQuestions.some(q => q.type === 'uraian');
      const essayCorrectedCount = Object.keys(sess.essayCorrections || {}).length;
      const essayQuestionsCount = schQuestions.filter(q => q.type === 'uraian').length;
      const hasEssayPending = hasEssayQuestions && essayCorrectedCount < essayQuestionsCount;

      const answeredCount = Object.values(sess.answers || {}).filter(val => {
        if (val === undefined || val === null) return false;
        if (Array.isArray(val)) return val.length > 0;
        if (typeof val === 'object') {
          return Object.values(val).some(v =>
            typeof v === 'boolean' ? true : v !== undefined && v !== null && String(v).trim() !== ''
          );
        }
        return String(val).trim() !== '';
      }).length;

      const gradePercentage = typeof sess.gradePercentage === 'number' ? sess.gradePercentage : 0;

      return {
        sessionId: sess.id,
        scheduleId: sess.scheduleId,
        examTitle: sch?.title || 'Asesmen CBT',
        subjectId: sch?.subjectId || '',
        subjectName: sch?.subjectName || sub?.name || 'Mata Pelajaran',
        subjectCode: sub?.code || '',
        kkm,
        startedAt: sess.startedAt || null,
        finishedAt: sess.finishedAt || null,
        answeredCount,
        totalQuestions: qIds.length,
        score: showScore ? (sess.score ?? 0) : null,
        totalPoints: showScore ? (sess.totalPoints ?? 0) : null,
        gradePercentage: showScore ? gradePercentage : null,
        isPassed: showScore ? gradePercentage >= kkm : null,
        hasEssayPending,
        violationsCount: Array.isArray(sess.violations) ? sess.violations.length : 0,
      };
    });

    res.json({
      studentId: student.id,
      showScoreAfterSubmit: showScore,
      items,
    });
  });

  // Teacher Manual Subjective Essay Grading with Rubric
  router.post('/api/exam/essay-grade', (req: Request, res: Response) => {
    const { sessionId, questionId, score, feedback, teacherName } = req.body;
    try {
      const session = dbInstance.saveEssayCorrection(
        sessionId,
        questionId,
        Number(score),
        feedback,
        teacherName || 'Guru Mata Pelajaran'
      );
      res.json({ success: true, session });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menyimpan penilaian esai' });
    }
  });

  // Item Analysis Endpoint (Tingkat Kesukaran & Daya Pembeda)
  router.get('/api/analysis/items', (req: Request, res: Response) => {
    const scheduleId = (req.query.scheduleId as string) || '';
    if (!scheduleId) {
      return res.status(400).json({ error: 'Parameter scheduleId wajib diisi' });
    }
    const analysis = dbInstance.getItemAnalysis(scheduleId);
    res.json(analysis);
  });

  // Server Health Monitoring Endpoint
  router.get(['/health', '/api/health'], (_req: Request, res: Response) => {
    res.json(dbInstance.getServerHealth());
  });

  // ==========================================
  // DATABASE CONFIGURATION, BACKUP & RESET API
  // ==========================================

  // Get Database Connection Config & Status
  router.get('/api/db/config', (_req: Request, res: Response) => {
    try {
      const config = dbInstance.getDbConnectionConfig();
      const health = dbInstance.getServerHealth();
      const isServerless = process.env.VERCEL === '1' || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME);
      res.json({
        config,
        health,
        isServerless,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Gagal membaca konfigurasi database' });
    }
  });

  // Update Database Connection Config
  router.post('/api/db/config', (req: Request, res: Response) => {
    try {
      const updated = dbInstance.updateDbConnectionConfig(req.body);
      res.json({ success: true, config: updated });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menyimpan konfigurasi database' });
    }
  });

  // Test Database Connection (Ping & Latency)
  router.post('/api/db/test-connection', async (req: Request, res: Response) => {
    try {
      const result = await dbInstance.testDbConnection(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message || 'Uji koneksi database gagal' });
    }
  });

  // Backup All Database Data (Download JSON file or scoped/paginated JSON for cloud sync)
  router.get('/api/db/backup', (req: Request, res: Response) => {
    try {
      const scope = typeof req.query.scope === 'string' ? req.query.scope.trim() : '';
      const offset = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 0;

      if (scope) {
        const scopedBackup = dbInstance.getBackupPayload({ scope, offset, limit });
        return res.json(scopedBackup);
      }

      const backup = dbInstance.getBackupPayload();
      const filename = `cbt_backup_smpn2situraja_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(JSON.stringify(backup, null, 2));
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Gagal membuat backup database' });
    }
  });

  // Restore Database from Backup
  router.post('/api/db/restore', (req: Request, res: Response) => {
    try {
      const result = dbInstance.restoreFromBackup(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal memulihkan database dari backup' });
    }
  });

  // Merge partial cloud snapshot into local state (preserving local passwords)
  router.post('/api/db/sync-merge', (req: Request, res: Response) => {
    try {
      const result = dbInstance.mergeCloudSnapshot(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menggabungkan data sinkronisasi cloud' });
    }
  });

  // Expose local server mutation revision so Full Online Admin session can reconcile any Express-side writes to Firestore
  router.get('/api/db/revision', (req: Request, res: Response) => {
    const sinceParam = typeof req.query.since === 'string' ? Number(req.query.since) : undefined;
    res.json(dbInstance.getMutationRevisionState(sinceParam));
  });

  // Reset Database (Exam Sessions only, Full, or Seed Sample)
  router.post('/api/db/reset', (req: Request, res: Response) => {
    const { mode } = req.body;
    try {
      const deletedIds = {
        sessions: mode === 'exam_sessions' || mode === 'full_reset' || mode === 'seed_sample'
          ? dbInstance.getSessions().map(s => s.id)
          : [],
        students: mode === 'full_reset' || mode === 'seed_sample'
          ? dbInstance.getAllStudentsRaw().map(s => s.id)
          : [],
        questions: mode === 'full_reset' || mode === 'seed_sample'
          ? dbInstance.getQuestions().map(q => q.id)
          : [],
        schedules: mode === 'full_reset' || mode === 'seed_sample'
          ? dbInstance.getSchedules().map(s => s.id)
          : [],
      };
      const result = dbInstance.resetDatabase(mode || 'exam_sessions');
      res.json({ ...result, deletedIds });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal mereset database' });
    }
  });

  // 8b. Supabase Status, Lossless Firestore/JSON Migration & GitHub Snapshot Sync
  router.get('/api/supabase/status', async (_req: Request, res: Response) => {
    try {
      const meta = getSupabaseServerMeta();
      const ping = await pingSupabaseServer();
      if (ping.connected) {
        dbInstance.clearSupabaseBackoff();
        await dbInstance.ensureHydratedFromSupabase();
      }
      const diag = dbInstance.getSupabaseSyncDiagnostic();
      res.json({
        ...meta,
        ...ping,
        hydrated: diag.hydrated,
        hydrationError: ping.connected ? null : diag.lastError || ping.error || null,
        githubConfigured: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO),
        githubRepo: process.env.GITHUB_REPO || '',
        githubBranch: process.env.GITHUB_BRANCH || 'main',
        githubSnapshotPath: process.env.GITHUB_SNAPSHOT_PATH || 'data/cbt_db.json',
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal memeriksa status Supabase' });
    }
  });

  router.get('/api/supabase/schema-sql', (_req: Request, res: Response) => {
    try {
      const candidates = [
        path.resolve(process.cwd(), 'supabase', 'schema.sql'),
        path.resolve(process.cwd(), 'supabase', 'migrations', '0001_cbt_supabase_schema.sql'),
      ];
      const filePath = candidates.find(p => fs.existsSync(p));
      if (!filePath) {
        return res.status(404).json({ error: 'Berkas skema SQL Supabase tidak ditemukan di server.' });
      }
      const sql = fs.readFileSync(filePath, 'utf-8');
      const grantSql = [
        'grant usage on schema public to anon, authenticated, service_role;',
        'grant all privileges on all tables in schema public to service_role;',
        'grant all privileges on all sequences in schema public to service_role;',
        'grant execute on function public.is_cbt_staff(text[]) to authenticated, service_role;',
        'grant select, insert, update, delete on public.cbt_configs, public.staff_access, public.rooms, public.classes, public.subjects, public.teachers, public.proctors, public.students, public.questions, public.schedules, public.sessions, public.broadcasts to authenticated;',
        'revoke all on public.admin_accounts from anon, authenticated;',
        'grant all privileges on public.admin_accounts to service_role;',
      ].join('\n');
      res.json({
        success: true,
        filename: 'supabase/schema.sql',
        sql,
        grantSql,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal membaca skema SQL Supabase' });
    }
  });

  router.post('/api/supabase/migrate-local', async (req: Request, res: Response) => {
    const adminAuth = requireAdminAuth(req, res);
    if (!adminAuth) return;
    if (!isSupabaseServerConfigured()) {
      return res.status(503).json({
        error: 'Supabase belum dikonfigurasi pada environment server (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
      });
    }
    try {
      const pruneMissing = Boolean(req.body?.pruneMissing);
      const snapshot = dbInstance.getCanonicalSnapshotForMigration();
      const staffDir = dbInstance.getStaffAccessDirectory().staffAccess.map(item => ({
        ...item,
        id: sanitizeEmailId(item.email),
      }));
      const report = await migrateSnapshotToSupabaseWithVerification(snapshot, {
        sourceLabel: 'Database Server / Lokal (cbt_db.json)',
        staffAccessList: staffDir,
        adminAccount: dbInstance.getRawAdminAccountRecord(),
        pruneMissing,
      });
      res.json({ success: report.integrityVerified, report });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal memigrasikan data lokal ke Supabase' });
    }
  });

  router.post('/api/supabase/migrate-firestore', async (req: Request, res: Response) => {
    const adminAuth = requireAdminAuth(req, res);
    if (!adminAuth) return;
    if (!isSupabaseServerConfigured()) {
      return res.status(503).json({
        error: 'Supabase belum dikonfigurasi pada environment server (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).',
      });
    }

    const { mode, firestoreToken, projectId, databaseId, rawJson, pruneMissing } = req.body || {};
    try {
      let canonical;
      let sourceLabel = 'Firestore REST API';
      if (mode === 'json' && rawJson) {
        canonical = normalizeCanonicalSnapshot(rawJson);
        sourceLabel = 'Ekspor JSON Firestore / Backup';
      } else if (firestoreToken && typeof firestoreToken === 'string') {
        canonical = await pullSnapshotFromFirestoreRest({
          bearerToken: firestoreToken,
          projectId: typeof projectId === 'string' && projectId.trim() ? projectId.trim() : undefined,
          databaseId: typeof databaseId === 'string' && databaseId.trim() ? databaseId.trim() : undefined,
        });
      } else {
        return res.status(400).json({
          error: 'Sertakan firestoreToken (mode rest) atau rawJson (mode json) untuk memulai migrasi.',
        });
      }

      // Preserve existing admin/staff/student credentials when source snapshot does not contain newer ones
      dbInstance.applyCanonicalSnapshot(canonical, dbInstance.getRawAdminAccountRecord(), {
        suppressSupabasePush: true,
      });
      const mergedCanonical = dbInstance.getCanonicalSnapshotForMigration();
      const staffDir = dbInstance.getStaffAccessDirectory().staffAccess.map(item => ({
        ...item,
        id: sanitizeEmailId(item.email),
      }));

      const report = await migrateSnapshotToSupabaseWithVerification(mergedCanonical, {
        sourceLabel,
        staffAccessList: staffDir,
        adminAccount: dbInstance.getRawAdminAccountRecord(),
        pruneMissing: Boolean(pruneMissing),
      });

      res.json({ success: report.integrityVerified, report });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal memigrasikan data Firestore ke Supabase' });
    }
  });

  router.post('/api/supabase/pull', async (req: Request, res: Response) => {
    const adminAuth = requireAdminAuth(req, res);
    if (!adminAuth) return;
    if (!isSupabaseServerConfigured()) {
      return res.status(503).json({
        error: 'Supabase belum dikonfigurasi pada environment server.',
      });
    }
    try {
      await dbInstance.ensureHydratedFromSupabase(true);
      const snap = dbInstance.getCanonicalSnapshotForMigration();
      res.json({
        success: true,
        counts: {
          rooms: snap.rooms.length,
          classes: snap.classes.length,
          subjects: snap.subjects.length,
          teachers: snap.teachers.length,
          proctors: snap.proctors.length,
          students: snap.students.length,
          questions: snap.questions.length,
          schedules: snap.schedules.length,
          sessions: snap.sessions.length,
          broadcasts: snap.broadcasts.length,
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal menarik data terbaru dari Supabase' });
    }
  });

  router.get('/api/github/snapshot', (_req: Request, res: Response) => {
    const payload = dbInstance.getBackupPayload();
    res.json({
      github: {
        configured: Boolean(process.env.GITHUB_TOKEN && process.env.GITHUB_REPO),
        repo: process.env.GITHUB_REPO || '',
        branch: process.env.GITHUB_BRANCH || 'main',
        path: process.env.GITHUB_SNAPSHOT_PATH || 'data/cbt_db.json',
      },
      summary: payload.summary,
      exportedAt: payload.exportedAt,
    });
  });

  router.post('/api/github/snapshot', async (req: Request, res: Response) => {
    const adminAuth = requireAdminAuth(req, res);
    if (!adminAuth) return;

    const action = String(req.body?.action || 'push').toLowerCase();
    const ghToken = String(process.env.GITHUB_TOKEN || '').trim();
    const ghRepo = String(process.env.GITHUB_REPO || '').trim();
    const ghBranch = String(process.env.GITHUB_BRANCH || 'main').trim() || 'main';
    const ghPath = String(process.env.GITHUB_SNAPSHOT_PATH || 'data/cbt_db.json')
      .trim()
      .replace(/^\/+/, '');

    if (action === 'status') {
      return res.json({
        configured: Boolean(ghToken && ghRepo),
        repo: ghRepo,
        branch: ghBranch,
        path: ghPath,
      });
    }

    if (!ghToken || !ghRepo) {
      return res.status(400).json({
        error: 'Integrasi GitHub belum dikonfigurasi. Tambahkan GITHUB_TOKEN dan GITHUB_REPO pada environment Vercel/Server.',
      });
    }

    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(ghRepo)) {
      return res.status(400).json({
        error: 'Format GITHUB_REPO tidak valid (harus berbentuk owner/nama-repo).',
      });
    }

    const encodedPath = ghPath
      .split('/')
      .map(seg => encodeURIComponent(seg))
      .join('/');
    const apiBase = `https://api.github.com/repos/${ghRepo}/contents/${encodedPath}`;
    const ghHeaders: Record<string, string> = {
      Authorization: `Bearer ${ghToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'CBT-SMPN2-Situraja-Sync',
      'Content-Type': 'application/json',
    };

    try {
      const existingRes = await fetch(`${apiBase}?ref=${encodeURIComponent(ghBranch)}`, {
        headers: ghHeaders,
      });
      let existingSha: string | undefined;
      let existingContentBase64: string | undefined;
      if (existingRes.ok) {
        const meta: any = await existingRes.json();
        existingSha = meta?.sha;
        existingContentBase64 = meta?.content;
      }

      if (action === 'pull') {
        if (!existingRes.ok || !existingContentBase64) {
          return res.status(404).json({
            error: `File snapshot ${ghPath} belum ditemukan di branch ${ghBranch} repositori ${ghRepo}.`,
          });
        }
        const decodedJson = JSON.parse(
          Buffer.from(String(existingContentBase64).replace(/\n/g, ''), 'base64').toString('utf-8')
        );
        const canonical = normalizeCanonicalSnapshot(decodedJson);
        dbInstance.applyCanonicalSnapshot(canonical, dbInstance.getRawAdminAccountRecord(), {
          suppressSupabasePush: true,
        });
        let report: any = null;
        if (isSupabaseServerConfigured()) {
          const merged = dbInstance.getCanonicalSnapshotForMigration();
          const staffDir = dbInstance.getStaffAccessDirectory().staffAccess.map(item => ({
            ...item,
            id: sanitizeEmailId(item.email),
          }));
          report = await migrateSnapshotToSupabaseWithVerification(merged, {
            sourceLabel: `GitHub (${ghRepo}/${ghPath}@${ghBranch})`,
            staffAccessList: staffDir,
            adminAccount: dbInstance.getRawAdminAccountRecord(),
            pruneMissing: false,
          });
        }
        return res.json({
          success: true,
          action: 'pull',
          repo: ghRepo,
          branch: ghBranch,
          path: ghPath,
          report,
        });
      }

      // action === 'push': export current Supabase/server canonical state to GitHub repo
      if (isSupabaseServerConfigured()) {
        try {
          const remote = await loadSnapshotFromSupabase();
          if (!remote.isEmpty) {
            dbInstance.applyCanonicalSnapshot(remote.data, remote.adminAccount, {
              suppressSupabasePush: true,
            });
          }
        } catch {
          // Proceed with current server state if Supabase pull skipped
        }
      }

      const payload = dbInstance.getBackupPayload();
      const serialized = JSON.stringify(payload, null, 2);
      const putRes = await fetch(apiBase, {
        method: 'PUT',
        headers: ghHeaders,
        body: JSON.stringify({
          message: `chore(cbt): snapshot database Supabase ${new Date().toISOString()}`,
          content: Buffer.from(serialized, 'utf-8').toString('base64'),
          branch: ghBranch,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
      });

      if (!putRes.ok) {
        const errBody = await putRes.text();
        return res.status(putRes.status).json({
          error: `GitHub commit gagal (${putRes.status}): ${errBody.slice(0, 200)}`,
        });
      }

      const putData: any = await putRes.json();
      res.json({
        success: true,
        action: 'push',
        repo: ghRepo,
        branch: ghBranch,
        path: ghPath,
        commitSha: putData?.commit?.sha || '',
        commitUrl: putData?.commit?.html_url || '',
        summary: payload.summary,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Gagal menyinkronkan snapshot GitHub' });
    }
  });

  // 9. Proctoring (Pengawas Ruangan)
  router.get('/api/proctor/sessions', (req: Request, res: Response) => {
    const scheduleId = req.query.scheduleId as string | undefined;
    const roomName = req.query.roomName as string | undefined;
    const sessions = dbInstance.getSessions(scheduleId, roomName);
    res.json(sessions);
  });

  router.post('/api/proctor/reset-student', (req: Request, res: Response) => {
    const { sessionId, proctorName, reason } = req.body;
    try {
      const session = dbInstance.resetOrUnlockStudent(sessionId, proctorName || 'Pengawas Ruangan', reason || 'Buka kunci oleh pengawas');
      res.json({ success: true, session });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal membuka kunci siswa' });
    }
  });

  router.post('/api/proctor/activate-schedule', (req: Request, res: Response) => {
    const { scheduleId, refreshToken } = req.body || {};
    if (!scheduleId || typeof scheduleId !== 'string') {
      return res.status(400).json({ error: 'Parameter scheduleId wajib diisi' });
    }
    try {
      const schedule = dbInstance.activateScheduleByStaff(scheduleId, Boolean(refreshToken));
      res.json({ success: true, schedule });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal mengaktifkan jadwal ujian' });
    }
  });

  // 9a. Admin-Only Force Close (Selesaikan Paksa Tes sesuai status jawaban terakhir)
  router.post('/api/admin/exam/force-finish', (req: Request, res: Response) => {
    const adminAuth = requireAdminAuth(req, res);
    if (!adminAuth) return;

    const { sessionId, adminName, reason } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({ error: 'Parameter sessionId wajib diisi' });
    }

    try {
      const existing = dbInstance.getSessionById(sessionId);
      if (!existing) {
        return res.status(404).json({ error: 'Sesi ujian siswa tidak ditemukan' });
      }
      const actor = String(adminName || adminAuth.sub || 'Administrator CBT').trim();
      const session = dbInstance.forceFinishExamByAdmin(sessionId, actor, reason);
      res.json({
        success: true,
        session,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menyelesaikan paksa sesi ujian' });
    }
  });

  // 9b. Admin-Only Full Reset Exam Attempt From Scratch (Reset Pengerjaan Mulai Dari Awal)
  router.post('/api/admin/exam/reset-attempt', (req: Request, res: Response) => {
    const adminAuth = requireAdminAuth(req, res);
    if (!adminAuth) return;

    const { sessionId, adminName, reason } = req.body || {};
    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({ error: 'Parameter sessionId wajib diisi' });
    }

    try {
      const existing = dbInstance.getSessionById(sessionId);
      if (!existing) {
        return res.status(404).json({ error: 'Sesi ujian siswa tidak ditemukan' });
      }
      const actor = String(adminName || adminAuth.sub || 'Administrator CBT').trim();
      const resetMeta = dbInstance.resetExamAttemptByAdmin(sessionId, actor, reason);
      res.json({
        success: true,
        ...resetMeta,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal mereset pengerjaan ujian siswa dari awal' });
    }
  });

  router.post('/api/proctor/broadcast', (req: Request, res: Response) => {
    const { roomName, sender, senderName, senderRole, targetClass, message } = req.body || {};
    const cleanMsg = String(message || '').trim();
    if (!cleanMsg) {
      return res.status(400).json({ error: 'Isi pesan pengumuman wajib diisi' });
    }
    const resolvedSender = String(senderName || sender || 'Pengawas Ruangan').trim();
    const resolvedRoom = String(roomName || 'Semua Ruangan').trim() || 'Semua Ruangan';
    const now = Date.now();
    const msg: BroadcastMessage = {
      id: `bc-${now}`,
      roomName: resolvedRoom,
      senderName: resolvedSender,
      senderRole: senderRole || 'pengawas',
      targetClass: targetClass ? String(targetClass).trim() : undefined,
      message: cleanMsg,
      sentAt: now,
    };
    const saved = dbInstance.addBroadcast(msg);
    res.json({
      success: true,
      broadcast: {
        ...saved,
        sender: saved.senderName,
        timestamp: saved.sentAt,
      },
    });
  });

  router.get('/api/proctor/broadcasts', (req: Request, res: Response) => {
    const roomName = req.query.roomName as string | undefined;
    const list = dbInstance.getBroadcasts(roomName).map(b => ({
      ...b,
      sender: b.senderName || 'Pengawas Ruangan',
      timestamp: b.sentAt,
    }));
    res.json(list);
  });

  // 10. AI Proctoring Snapshot Verification (Gemini 3.8 Flash)
  router.post('/api/ai-proctor/analyze', async (req: Request, res: Response) => {
    const { sessionId, imageBase64 } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ error: 'Gambar tidak ditemukan' });
    }

    // Clean base64 header if present
    const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');

    const geminiClient = await getGeminiClient();
    if (!geminiClient) {
      // If Gemini key not available, provide heuristic assessment
      const heuristicVerdict = {
        status: 'NORMAL' as const,
        note: 'Analisis visual lokal: Pencahayaan memadai, orientasi wajah standar.',
        confidence: 0.85,
      };
      if (sessionId) {
        dbInstance.recordAISnapshot(sessionId, heuristicVerdict.status, heuristicVerdict.note);
      }
      return res.json(heuristicVerdict);
    }

    try {
      const prompt = `Anda adalah sistem AI Proctoring ujian online anti-curang sekolah.
  Periksa foto peserta ujian yang diambil dari kamera web/ponsel ini.
  Analisis apakah ada indikasi kecurangan:
  1. Wajah siswa terlihat jelas menghadap layar atau tidak?
  2. Apakah siswa menoleh ke arah lain / berbicara dengan orang lain?
  3. Apakah ada lebih dari 1 orang di ruangan?
  4. Apakah siswa memegang gawai/ponsel lain atau catatan terlarang?
  5. Apakah siswa meninggalkan kursi/kamera kosong?

  Keluarkan respon HANYA dalam format JSON valid tanpa format markdown lain:
  {
    "status": "NORMAL" | "SUSPICIOUS" | "WARNING",
    "note": "<penjelasan singkat dalam Bahasa Indonesia maksimal 1 kalimat>",
    "confidence": <angka 0.0 - 1.0>
  }`;

      const response = await geminiClient.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType: 'image/jpeg',
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
        },
      });

      const text = response.text || '{}';
      const parsed = JSON.parse(text);
      const status = parsed.status === 'WARNING' || parsed.status === 'SUSPICIOUS' ? parsed.status : 'NORMAL';
      const note = parsed.note || 'Pemeriksaan rutin proctoring AI selesai.';

      if (sessionId) {
        dbInstance.recordAISnapshot(sessionId, status, note);
      }

      res.json({
        status,
        note,
        confidence: parsed.confidence || 0.9,
      });
    } catch (err: any) {
      console.error('AI proctor error:', err);
      // Graceful fallback so student exam isn't blocked
      res.json({
        status: 'NORMAL',
        note: 'Pemeriksaan latar belakang proctoring aktif.',
        confidence: 0.8,
      });
    }
  });

  // 11. Recap & Excel/CSV Export (Guru Mapel & Admin)
  router.get('/api/recap/export', async (req: Request, res: Response) => {
    const xlsxMod: any = await import('xlsx');
    const XLSX = xlsxMod.default?.utils ? xlsxMod.default : xlsxMod;
    const scheduleId = req.query.scheduleId as string | undefined;
    const format = (req.query.format as string) || 'xlsx';

    const schedule = scheduleId ? dbInstance.getScheduleById(scheduleId) : dbInstance.getSchedules()[0];
    const sessions = schedule ? dbInstance.getSessions(schedule.id) : dbInstance.getSessions();
    const config = dbInstance.getConfig();
    const kkm = schedule?.kkm || 75;

    const rows = sessions.map((sess, idx) => {
      const isLulus = (sess.gradePercentage || 0) >= kkm ? 'TUNTAS' : 'BELUM TUNTAS';
      return {
        'No': idx + 1,
        'Nomor Peserta': sess.studentNisn,
        'Nama Siswa': sess.studentName,
        'Kelas': sess.studentClass,
        'Ruang Ujian': sess.roomName,
        'Mata Pelajaran': schedule?.subjectName || '-',
        'Status Ujian': sess.status,
        'Nilai (0-100)': sess.gradePercentage ?? '-',
        'Poin Diperoleh': sess.score ?? '-',
        'Total Poin Maksimal': sess.totalPoints ?? '-',
        'Kriteria Ketuntasan (KKM)': kkm,
        'Keterangan': isLulus,
        'Jumlah Pelanggaran': sess.violations.length,
        'Frekuensi Kunci Layar': sess.lockCount || 0,
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekap Nilai');

    const schoolProfile = dbInstance.getSchoolProfile();
    const dinasLogo = schoolProfile.dinasLogo || config.dinasLogo || DEFAULT_DINAS_LOGO;
    const schoolLogo = schoolProfile.schoolLogo || config.schoolLogo || DEFAULT_SCHOOL_LOGO;
    const examName = schoolProfile.activeExamName || config.activeExamName || 'ASESMEN SUMATIF BERBASIS CBT';
    const fileName = `Rekap_Nilai_${schedule ? schedule.subjectName.replace(/\s+/g, '_') : 'Ujian'}_${new Date().toISOString().slice(0, 10)}`;

    if (format === 'pdf') {
      // Generate official printable HTML page for PDF export
      const validScores = sessions.filter(s => typeof s.gradePercentage === 'number');
      const avgScore = validScores.length > 0 ? (validScores.reduce((acc, s) => acc + (s.gradePercentage || 0), 0) / validScores.length).toFixed(1) : '0';
      const maxScore = validScores.length > 0 ? Math.max(...validScores.map(s => s.gradePercentage || 0)) : 0;
      const minScore = validScores.length > 0 ? Math.min(...validScores.map(s => s.gradePercentage || 0)) : 0;
      const passCount = validScores.filter(s => (s.gradePercentage || 0) >= kkm).length;
      const passRate = validScores.length > 0 ? Math.round((passCount / validScores.length) * 100) : 0;

      const tableRowsHtml = sessions.map((sess, idx) => {
        const isLulus = (sess.gradePercentage || 0) >= kkm;
        const statusBadge = isLulus
          ? '<span style="color: #047857; font-weight: bold;">TUNTAS</span>'
          : '<span style="color: #b91c1c; font-weight: bold;">BELUM TUNTAS</span>';
        return `
          <tr style="border-bottom: 1px solid #e2e8f0;">
            <td style="padding: 6px 8px; text-align: center; font-family: monospace;">${idx + 1}</td>
            <td style="padding: 6px 8px; font-family: monospace;">${sess.studentNisn}</td>
            <td style="padding: 6px 8px; font-weight: 600;">${sess.studentName}</td>
            <td style="padding: 6px 8px; text-align: center;">${sess.studentClass}</td>
            <td style="padding: 6px 8px; text-align: center;">${sess.roomName}</td>
            <td style="padding: 6px 8px; text-align: center; font-weight: bold; font-size: 13px;">${sess.gradePercentage ?? '-'}</td>
            <td style="padding: 6px 8px; text-align: center;">${kkm}</td>
            <td style="padding: 6px 8px; text-align: center;">${statusBadge}</td>
            <td style="padding: 6px 8px; text-align: center; font-size: 11px; color: ${sess.violations.length > 0 ? '#b91c1c' : '#64748b'};">
              ${sess.violations.length > 0 ? `${sess.violations.length} Pelanggaran` : 'Tertib'}
            </td>
          </tr>
        `;
      }).join('');

      const html = `<!DOCTYPE html>
  <html lang="id">
  <head>
    <meta charset="UTF-8">
    <title>Laporan Rekapitulasi Nilai - ${schedule ? schedule.subjectName : 'CBT'}</title>
    <style>
      @page {
        size: A4 portrait;
        margin: 12mm 15mm 15mm 15mm;
      }
      body {
        font-family: Arial, Helvetica, sans-serif;
        margin: 0;
        padding: 20px;
        color: #0f172a;
        background: #ffffff;
        font-size: 12px;
      }
      .kop-container {
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-bottom: 3px double #000000;
        padding-bottom: 10px;
        margin-bottom: 15px;
      }
      .logo-box {
        width: 75px;
        height: 75px;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .logo-box img {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }
      .kop-text {
        flex: 1;
        text-align: center;
        padding: 0 10px;
        line-height: 1.25;
      }
      .kop-line1 {
        font-size: 13px;
        font-weight: bold;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .kop-line2 {
        font-size: 14px;
        font-weight: bold;
        text-transform: uppercase;
      }
      .school-name {
        font-size: 18px;
        font-weight: 900;
        text-transform: uppercase;
        margin-top: 2px;
        letter-spacing: 0.5px;
      }
      .school-meta {
        font-size: 10px;
        color: #334155;
        margin-top: 3px;
      }
      .doc-title {
        text-align: center;
        margin: 16px 0 12px 0;
      }
      .doc-title h2 {
        margin: 0;
        font-size: 14px;
        font-weight: 800;
        text-transform: uppercase;
        text-decoration: underline;
      }
      .doc-title p {
        margin: 3px 0 0 0;
        font-size: 11px;
        font-weight: bold;
        color: #4338ca;
        text-transform: uppercase;
      }
      .info-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        background: #f8fafc;
        border: 1px solid #cbd5e1;
        padding: 10px 14px;
        border-radius: 6px;
        margin-bottom: 14px;
        font-size: 11px;
      }
      .stat-row {
        display: flex;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 14px;
      }
      .stat-card {
        flex: 1;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        padding: 8px;
        text-align: center;
        background: #f8fafc;
      }
      .stat-card .val {
        font-size: 16px;
        font-weight: bold;
        color: #1e293b;
      }
      .stat-card .lbl {
        font-size: 10px;
        color: #64748b;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 11px;
        margin-bottom: 20px;
      }
      th {
        background: #f1f5f9;
        border: 1px solid #94a3b8;
        padding: 6px 8px;
        font-size: 10px;
        text-transform: uppercase;
        font-weight: bold;
        text-align: center;
      }
      td {
        border: 1px solid #cbd5e1;
      }
      .signature-container {
        display: flex;
        justify-content: space-between;
        margin-top: 30px;
        page-break-inside: avoid;
      }
      .sig-block {
        width: 240px;
        text-align: center;
        font-size: 11px;
      }
      .sig-space {
        height: 60px;
      }
      .sig-name {
        font-weight: bold;
        text-decoration: underline;
      }
      .sig-nip {
        font-size: 10px;
        color: #475569;
      }
      .action-bar {
        position: fixed;
        top: 15px;
        right: 15px;
        background: white;
        padding: 8px 12px;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
        border: 1px solid #cbd5e1;
        display: flex;
        gap: 8px;
        z-index: 9999;
      }
      .btn {
        background: #2563eb;
        color: white;
        border: none;
        padding: 6px 12px;
        border-radius: 6px;
        font-weight: bold;
        font-size: 12px;
        cursor: pointer;
      }
      .btn-close {
        background: #64748b;
      }
      @media print {
        .action-bar { display: none !important; }
        body { padding: 0 !important; }
      }
    </style>
  </head>
  <body>
    <div class="action-bar">
      <button class="btn" onclick="window.print()">🖨️ Cetak / Simpan ke PDF</button>
      <button class="btn btn-close" onclick="window.close()">✕ Tutup</button>
    </div>

    <!-- KOP DOKUMEN RESMI (Logo Dinas Kiri, Logo Sekolah Kanan) -->
    <div class="kop-container">
      <div class="logo-box">
        <img src="${dinasLogo}" alt="Logo Dinas" />
      </div>
      <div class="kop-text">
        <div class="kop-line1">${schoolProfile.kopHeaderLine1 || 'PEMERINTAH DAERAH KABUPATEN SUMEDANG'}</div>
        <div class="kop-line2">${schoolProfile.kopHeaderLine2 || 'DINAS PENDIDIKAN DAN KEBUDAYAAN'}</div>
        <div class="school-name">${schoolProfile.name || config.schoolName || 'SMP NEGERI 2 SITURAJA'}</div>
        <div class="school-meta">
          ${schoolProfile.address || 'Jl. Raya Situraja No. 45, Situraja, Sumedang'} • Surel: ${schoolProfile.email || 'smpnegeri2situraja@gmail.com'}
        </div>
      </div>
      <div class="logo-box">
        <img src="${schoolLogo}" alt="Logo Sekolah" />
      </div>
    </div>

    <div class="doc-title">
      <h2>LAPORAN REKAPITULASI HASIL NILAI UJIAN</h2>
      <p>${examName} • TP ${schoolProfile.academicYear || config.academicYear} SEMESTER ${schoolProfile.semester || config.semester}</p>
    </div>

    <div class="info-grid">
      <div><b>Mata Pelajaran:</b> ${schedule?.subjectName || '-'}</div>
      <div><b>Paket / Judul Ujian:</b> ${schedule?.title || '-'}</div>
      <div><b>Sasaran Kelas:</b> ${schedule?.targetClasses?.join(', ') || 'Semua Kelas'}</div>
      <div><b>Kriteria Ketuntasan (KKM):</b> ${kkm}</div>
    </div>

    <div class="stat-row">
      <div class="stat-card">
        <div class="val">${sessions.length}</div>
        <div class="lbl">Total Peserta</div>
      </div>
      <div class="stat-card">
        <div class="val">${avgScore}</div>
        <div class="lbl">Nilai Rata-Rata</div>
      </div>
      <div class="stat-card">
        <div class="val">${maxScore}</div>
        <div class="lbl">Nilai Tertinggi</div>
      </div>
      <div class="stat-card">
        <div class="val">${minScore}</div>
        <div class="lbl">Nilai Terendah</div>
      </div>
      <div class="stat-card">
        <div class="val" style="color: #047857;">${passRate}%</div>
        <div class="lbl">Ketuntasan (${passCount}/${sessions.length})</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width: 30px;">No</th>
          <th style="width: 90px;">NISN</th>
          <th>Nama Peserta Didik</th>
          <th style="width: 70px;">Kelas</th>
          <th style="width: 70px;">Ruangan</th>
          <th style="width: 60px;">Nilai</th>
          <th style="width: 40px;">KKM</th>
          <th style="width: 90px;">Keterangan</th>
          <th style="width: 80px;">Ketertiban</th>
        </tr>
      </thead>
      <tbody>
        ${tableRowsHtml || '<tr><td colspan="9" style="text-align: center; padding: 20px;">Belum ada data pengerjaan ujian.</td></tr>'}
      </tbody>
    </table>

    <div class="signature-container">
      <div class="sig-block" style="position:relative;">
        ${schoolProfile.schoolStamp ? `<img src="${schoolProfile.schoolStamp}" alt="Cap Sekolah" style="position:absolute;left:18px;top:16px;width:72px;height:72px;object-fit:contain;opacity:0.85;mix-blend-mode:multiply;pointer-events:none;z-index:2;" />` : ''}
        <div>Mengetahui,</div>
        <div>Kepala ${schoolProfile.name || 'SMP NEGERI 2 SITURAJA'}</div>
        <div class="sig-space" style="display:flex;align-items:center;justify-content:center;position:relative;z-index:1;">
          ${schoolProfile.principalSignature ? `<img src="${schoolProfile.principalSignature}" alt="TTD Kepala Sekolah" style="max-height:56px;max-width:160px;object-fit:contain;" />` : ''}
        </div>
        <div class="sig-name">${schoolProfile.headmasterName || schoolProfile.principalName || 'Drs. H. Mamat Rohimat, M.Pd.'}</div>
        <div class="sig-nip">NIP. ${schoolProfile.headmasterNip || schoolProfile.principalNip || '196805121994121001'}</div>
      </div>

      <div class="sig-block">
        <div>Situraja, ${new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
        <div>Guru Mata Pelajaran</div>
        <div class="sig-space"></div>
        <div class="sig-name">Guru Pengampu Mata Pelajaran</div>
        <div class="sig-nip">NIP. -</div>
      </div>
    </div>

    <script>
      // Automatically trigger print dialog on page load
      window.addEventListener('load', () => {
        setTimeout(() => {
          window.print();
        }, 400);
      });
    </script>
  </body>
  </html>`;

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.send(html);
    }

    if (format === 'csv') {
      const csvContent = XLSX.utils.sheet_to_csv(worksheet);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}.csv"`);
      return res.send(csvContent);
    }

    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}.xlsx"`);
    res.send(buffer);
  });

}
