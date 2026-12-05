export type Role = 'siswa' | 'guru' | 'pengawas' | 'panitia' | 'admin';

export type QuestionType =
  | 'pg' // Pilihan Ganda (Single Choice)
  | 'pg_kompleks' // Pilihan Ganda Kompleks (Multiple Choice)
  | 'menjodohkan' // Menjodohkan (Matching)
  | 'isian' // Isian Singkat (Short Answer / Fill in blank)
  | 'benar_salah' // Benar - Salah (True / False)
  | 'uraian'; // Uraian / Essay

export type CognitiveLevel = 'LOTS' | 'MOTS' | 'HOTS';

export interface MatchingPair {
  id: string;
  left: string; // Premis / Soal kiri
  right: string; // Pasangan jawaban kanan
}

export interface TrueFalseStatement {
  id: string;
  statement: string;
  isCorrect: boolean; // true = Benar, false = Salah
}

export interface EssayRubricCriteria {
  criteria: string;
  points: number;
}

export interface Question {
  id: string;
  subjectId: string;
  type: QuestionType;
  questionText: string;
  topic?: string; // Kategori bab / topik
  level?: CognitiveLevel; // LOTS / MOTS / HOTS
  targetClasses?: string[]; // Tujuan kelas / rombel sesuai keadaan data sekolah (misal: ['Kelas 9A', 'Kelas 9B'])
  gradeLevel?: string; // Tingkat / Jenjang kelas (misal: 'Kelas 9', 'Kelas 8', 'Kelas 7', atau 'Semua Kelas')
  imageUrl?: string;
  audioUrl?: string; // Format kaya audio (misal: listening test)
  videoUrl?: string; // Format kaya video embed
  formulaLatex?: string; // Rumus matematika LaTeX
  options?: {
    id: string;
    text: string;
    imageUrl?: string;
  }[];
  // For PG: single option id (e.g. 'A').
  // For PG Kompleks: array of ids (e.g. ['A', 'C']).
  // For Isian: string / alternative string.
  // For Menjodohkan: Record<string, string> (left id -> right text/id).
  // For Benar-Salah: Record<string, boolean> (statement id -> boolean).
  correctAnswer: any;
  matchingPairs?: MatchingPair[];
  matchingChoices?: string[];
  trueFalseItems?: TrueFalseStatement[];
  rubric?: EssayRubricCriteria[];
  explanation?: string;
  points: number;
}

export interface Student {
  id: string;
  nisn: string;
  noPeserta: string;
  name: string;
  classRoom: string;
  roomName: string;
  sessionShift?: 'Sesi 0' | 'Sesi 1' | 'Sesi 2' | 'Sesi 3' | string; // Sesi 0 = Jadwal Otomatis, Sesi 1/2/3 = Sistem Sesi Manual
  password?: string;
  gender: 'L' | 'P';
  photoUrl?: string;
}

export interface SessionTimeSetting {
  sessionKey: 'Sesi 1' | 'Sesi 2' | 'Sesi 3';
  label: string;
  startTime: string;
  endTime: string;
}

export interface ClassRoomGroup {
  id: string;
  name: string; // e.g. 'Kelas 9A'
  gradeLevel: 'Kelas 7' | 'Kelas 8' | 'Kelas 9' | string;
  homeroomTeacher?: string; // Wali Kelas
  roomName?: string; // Ruang Ujian / Kelas
  capacity?: number;
  academicYear?: string;
  status?: 'Aktif' | 'Nonaktif';
}

export interface ExamSchedule {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  gradeLevel?: string; // Tingkat / Jenjang kelas (misal: 'Kelas 9', 'Kelas 8', 'Kelas 7', atau 'Semua Tingkat')
  targetClasses: string[]; // Rombel sasaran (misal: ['Kelas 9A', 'Kelas 9B'])
  sessionShift?: 'Sesi 0' | 'Sesi 1' | 'Sesi 2' | 'Sesi 3' | 'Gelombang 1' | 'Gelombang 2';
  token: string;
  date: string; // Tanggal mulai pelaksanaan (YYYY-MM-DD)
  startTime: string; // Jam mulai (HH:mm)
  endDate?: string; // Tanggal selesai pelaksanaan (YYYY-MM-DD)
  endTime: string; // Jam selesai (HH:mm)
  autoScheduleMode?: boolean; // Otomatis aktif sesuai jam/tanggal atau manual override
  durationMinutes: number;
  lateToleranceMinutes?: number; // Toleransi keterlambatan login (menit)
  finishLockMinutesBeforeEnd?: number; // Override batas waktu pengaktifan tombol Selesai sebelum durasi/jadwal berakhir (menit, 0 = selalu aktif)
  questionIds: string[];
  status: 'draft' | 'active' | 'finished';
  kkm: number;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
}

export interface SystemConfig {
  schoolName: string;
  academicYear: string;
  semester: 'Ganjil' | 'Genap';
  maxViolations: number;
  lockscreenStrict: boolean;
  aiProctoringEnabled: boolean;
  aiProctoringIntervalSec: number;
  allowMobile: boolean;
  showScoreAfterSubmit: boolean;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  blockCopyPaste: boolean;
  blockRightClick: boolean;
  autoSubmitOnTimeUp: boolean;
  defaultLateToleranceMinutes: number;
  finishLockMinutesBeforeEnd?: number; // Menit sebelum durasi/jadwal berakhir tombol Selesai diaktifkan (0 = langsung aktif)
  activeSessionShifts: string[];
  gradeLevels?: string[];
  useSessionSystem?: boolean; // true = Menggunakan Sistem Sesi (Jadwal Manual), false = Jadwal Otomatis (Sesi tidak berlaku)
  sessionSchedules?: SessionTimeSetting[]; // Pengaturan jam setiap sesi (Sesi 1, Sesi 2, Sesi 3)
  tokenAutoRotate?: boolean; // Ubah token otomatis secara berkala saat ada jadwal aktif
  tokenRefreshIntervalMinutes?: number; // Interval perubahan token otomatis (menit)
  tokenNextChangeAt?: number; // Timestamp (ms) jadwal perubahan token berikutnya
  timezoneOffsetMinutes?: number; // Selisih zona waktu browser lokal terhadap UTC (menit, WIB = -420)
  schoolLogo?: string;
  dinasLogo?: string;
  activeExamName?: string;
}

export interface ViolationRecord {
  id: string;
  type:
    | 'TAB_SWITCH'
    | 'WINDOW_BLUR'
    | 'FULLSCREEN_EXIT'
    | 'SHORTCUT_BLOCKED'
    | 'AI_PROCTOR_SUSPICIOUS'
    | 'DEVTOOLS_ATTEMPT';
  message: string;
  timestamp: number;
  snapshotUrl?: string;
}

export interface EssayCorrection {
  questionId: string;
  score: number;
  feedback: string;
  correctedBy: string;
  correctedAt: number;
}

export interface StudentExamSession {
  id: string;
  scheduleId: string;
  studentId: string;
  studentNisn: string;
  studentName: string;
  studentClass: string;
  roomName: string;
  sessionShift?: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'LOCKED' | 'SUBMITTED' | 'DISQUALIFIED';
  startedAt?: number;
  finishedAt?: number;
  remainingSeconds: number;
  answers: Record<string, any>; // questionId -> answer
  doubtfulAnswers: Record<string, boolean>; // ragu-ragu
  essayCorrections?: Record<string, EssayCorrection>; // Manual grading for essays
  violations: ViolationRecord[];
  lockCount: number;
  unlockLog: {
    unlockedAt: number;
    unlockedBy: string;
    reason: string;
  }[];
  score?: number;
  totalPoints?: number;
  gradePercentage?: number;
  aiSnapshots: {
    timestamp: number;
    status: 'NORMAL' | 'SUSPICIOUS' | 'WARNING';
    note: string;
  }[];
  lastSeenAt?: number;
  lastSyncedAt?: number;
  connectionStatus?: 'ONLINE' | 'OFFLINE';
}

export interface TeacherSubjectAssignment {
  subject: string;
  targetClasses: string[]; // Rombel / kelas target dari mata pelajaran ini
}

export interface Teacher {
  id: string;
  nip: string;
  name: string;
  subject: string;
  teachingAssignments?: TeacherSubjectAssignment[];
  email: string;
  phone?: string;
  status?: 'Aktif' | 'Nonaktif';
  isPanitia?: boolean;
  password?: string;
}

export interface Proctor {
  id: string;
  name: string;
  roomName: string;
  code: string;
  nip?: string;
  email?: string;
  pin?: string;
  phone?: string;
  status?: 'Standby' | 'Bertugas' | 'Selesai';
  password?: string;
}

export interface BroadcastMessage {
  id: string;
  message: string;
  roomName: string;
  senderName?: string;
  senderRole?: Role;
  targetClass?: string;
  sentAt: number;
}

export interface ExamRoom {
  id: string;
  code: string;
  name: string;
  capacity: number;
  computerCount: number;
  serverHost?: string;
  proctorName?: string;
  sessionCount: number;
  status: 'Siap' | 'Digunakan' | 'Perbaikan';
}

export interface SchoolProfile {
  name: string;
  npsn: string;
  academicYear: string;
  semester: 'Ganjil' | 'Genap';
  principalName: string;
  principalNip: string;
  principalSignature?: string; // Gambar tanda tangan kepala sekolah (Base64 / URL)
  schoolStamp?: string; // Gambar cap / stempel sekolah (Base64 / URL)
  headmasterName?: string;
  headmasterNip?: string;
  address: string;
  subDistrict: string;
  district: string;
  province: string;
  postalCode: string;
  phone: string;
  email: string;
  website: string;
  accreditation: string;
  kopHeaderLine1?: string;
  kopHeaderLine2?: string;
  schoolLogo?: string;
  dinasLogo?: string;
  activeExamName?: string;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  category?: string; // Kelompok Mapel (e.g., 'Kelompok A (Umum)', 'Kelompok B (Pengembangan)', 'Kelompok Pilihan', 'Muatan Lokal')
  kkm?: number; // Standar KKM Asesmen (default: 75)
  gradeLevel?: string; // Tingkat / Jenjang Sasaran (e.g., 'Semua Tingkat', 'Kelas 7', 'Kelas 8', 'Kelas 9')
  status?: 'Aktif' | 'Nonaktif';
}

export interface ItemAnalysisData {
  questionId: string;
  questionText: string;
  type: QuestionType;
  level: CognitiveLevel;
  totalAttempts: number;
  correctAttempts: number;
  difficultyIndex: number; // 0.0 - 1.0 (P = B/N)
  difficultyCategory: 'Sukar' | 'Sedang' | 'Mudah';
  discriminatingPower: number; // -1.0 to 1.0
  discriminationIndex?: number; // alias for discriminatingPower
  discriminatingCategory: 'Sangat Baik' | 'Baik' | 'Cukup' | 'Jelek / Revisi';
  discriminationCategory?: string; // alias
  recommendation?: 'Diterima' | 'Direvisi' | 'Ditolak';
  optionDistribution: Record<string, number>;
}

export interface ServerHealthStats {
  status: 'OPTIMAL' | 'MODERATE' | 'HEAVY' | 'HEALTHY';
  cpuUsagePct: number;
  cpuLoadPercent?: number; // alias
  memoryUsageMB: number;
  totalMemoryMB: number;
  activeSessions: number;
  activeConnections?: number; // alias
  totalStudents: number;
  dbRecords: number;
  uptimeSeconds: number;
  uptimeSec?: number; // alias
  latencyMs: number;
}

export type DatabaseEngineType =
  | 'embedded_highperf' // Local high-speed RAM + WAL JSON engine (0ms latency, 500-2000 concurrent students)
  | 'supabase_postgres' // Cloud Supabase PostgreSQL Free Tier
  | 'cloudsql_postgres' // Cloud SQL PostgreSQL
  | 'firebase_firestore' // Google Cloud Firestore
  | 'mysql'; // MySQL / MariaDB

export interface DatabaseConnectionConfig {
  engine: DatabaseEngineType;
  host?: string;
  port?: number;
  databaseName?: string;
  username?: string;
  password?: string;
  connectionString?: string;
  apiKey?: string;
  projectId?: string;
  ssl?: boolean;
  maxPoolSize?: number;
  timeoutMs?: number;
  status: 'CONNECTED' | 'DISCONNECTED' | 'STANDBY' | 'ERROR';
  lastChecked?: string;
  activeDriverName?: string;
  concurrencyCapacity?: number; // max concurrent participants supported
  latencyMs?: number;
}

export interface DatabaseBackupSummary {
  studentsCount: number;
  questionsCount: number;
  classesCount: number;
  subjectsCount: number;
  schedulesCount: number;
  sessionsCount: number;
  teachersCount: number;
  proctorsCount: number;
  roomsCount: number;
}

