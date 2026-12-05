import type {
  SystemConfig,
  Subject,
  Teacher,
  Proctor,
  ExamRoom,
  SchoolProfile,
  Student,
  Question,
  ExamSchedule,
  StudentExamSession,
  ClassRoomGroup,
} from '../types/cbt.ts';
import { DEFAULT_SCHOOL_LOGO, DEFAULT_DINAS_LOGO } from '../utils/defaultLogos.ts';

export const initialClasses: ClassRoomGroup[] = [
  { id: 'cls-7a', name: 'Kelas 7A', gradeLevel: 'Kelas 7', homeroomTeacher: 'Siti Rahmawati, S.Pd.', roomName: 'Ruang Ujian 02', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-7b', name: 'Kelas 7B', gradeLevel: 'Kelas 7', homeroomTeacher: 'Dewi Lestari, S.Pd.', roomName: 'Ruang Ujian 02', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-7c', name: 'Kelas 7C', gradeLevel: 'Kelas 7', homeroomTeacher: 'Bambang Irawan, M.Si.', roomName: 'Ruang Ujian 02', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-7d', name: 'Kelas 7D', gradeLevel: 'Kelas 7', homeroomTeacher: 'Endang Purwanti, S.Pd.', roomName: 'Ruang Ujian 02', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-8a', name: 'Kelas 8A', gradeLevel: 'Kelas 8', homeroomTeacher: 'Eko Prasetyo, S.Pd.', roomName: 'Ruang Ujian 01', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-8b', name: 'Kelas 8B', gradeLevel: 'Kelas 8', homeroomTeacher: 'Rina Kusuma, S.Pd.', roomName: 'Ruang Ujian 01', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-8c', name: 'Kelas 8C', gradeLevel: 'Kelas 8', homeroomTeacher: 'Ahmad Fauzi, S.Kom.', roomName: 'Ruang Ujian 01', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-8d', name: 'Kelas 8D', gradeLevel: 'Kelas 8', homeroomTeacher: 'Cecep Suryana, S.Kom.', roomName: 'Ruang Ujian 01', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-9a', name: 'Kelas 9A', gradeLevel: 'Kelas 9', homeroomTeacher: 'Drs. H. Maman Suherman, M.Pd.', roomName: 'Lab Komputer 1', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-9b', name: 'Kelas 9B', gradeLevel: 'Kelas 9', homeroomTeacher: 'Hj. Neneng Hasanah, S.Pd.', roomName: 'Lab Komputer 1', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-9c', name: 'Kelas 9C', gradeLevel: 'Kelas 9', homeroomTeacher: 'Budi Santoso, M.Pd.', roomName: 'Lab Komputer 2', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-9d', name: 'Kelas 9D', gradeLevel: 'Kelas 9', homeroomTeacher: 'Sri Wahyuni, S.Pd.', roomName: 'Lab Komputer 2', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
  { id: 'cls-9e', name: 'Kelas 9E', gradeLevel: 'Kelas 9', homeroomTeacher: 'Cecep Suryana, S.Kom.', roomName: 'Lab Multimedia', capacity: 36, academicYear: '2025/2026', status: 'Aktif' },
];

export const initialSchoolProfile: SchoolProfile = {
  name: 'SMP NEGERI 2 SITURAJA',
  npsn: '20208412',
  academicYear: '2025/2026',
  semester: 'Genap',
  principalName: 'H. Kusnandar, M.Pd.',
  principalNip: '196805121994121003',
  address: 'Jl. Raya Situraja No. 45, Desa Situraja',
  subDistrict: 'Kec. Situraja',
  district: 'Kab. Sumedang',
  province: 'Jawa Barat',
  postalCode: '45371',
  phone: '(0261) 203847',
  email: 'smpnegeri2situraja@gmail.com',
  website: 'https://smpn2situraja.sch.id',
  accreditation: 'A (Unggul)',
  kopHeaderLine1: 'PEMERINTAH DAERAH KABUPATEN SUMEDANG',
  kopHeaderLine2: 'DINAS PENDIDIKAN DAN KEBUDAYAAN',
  schoolLogo: DEFAULT_SCHOOL_LOGO,
  dinasLogo: DEFAULT_DINAS_LOGO,
  activeExamName: 'Asesmen Sumatif Akhir Semester (ASAS) Ganjil TP 2025/2026',
};

export const initialConfig: SystemConfig = {
  schoolName: 'SMP NEGERI 2 SITURAJA',
  academicYear: '2025/2026',
  semester: 'Genap',
  maxViolations: 3,
  lockscreenStrict: true,
  aiProctoringEnabled: true,
  aiProctoringIntervalSec: 45,
  allowMobile: true,
  showScoreAfterSubmit: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  blockCopyPaste: true,
  blockRightClick: true,
  autoSubmitOnTimeUp: true,
  defaultLateToleranceMinutes: 15,
  finishLockMinutesBeforeEnd: 15,
  useSessionSystem: true,
  sessionSchedules: [
    { sessionKey: 'Sesi 1', label: 'Sesi 1', startTime: '07:30', endTime: '09:30' },
    { sessionKey: 'Sesi 2', label: 'Sesi 2', startTime: '10:00', endTime: '12:00' },
    { sessionKey: 'Sesi 3', label: 'Sesi 3', startTime: '13:00', endTime: '15:00' },
  ],
  activeSessionShifts: [
    'Sesi 0 (Jadwal Otomatis)',
    'Sesi 1 (07:30 - 09:30)',
    'Sesi 2 (10:00 - 12:00)',
    'Sesi 3 (13:00 - 15:00)',
  ],
  gradeLevels: ['Kelas 7', 'Kelas 8', 'Kelas 9'],
  tokenAutoRotate: true,
  tokenRefreshIntervalMinutes: 15,
  timezoneOffsetMinutes: -420,
  schoolLogo: DEFAULT_SCHOOL_LOGO,
  dinasLogo: DEFAULT_DINAS_LOGO,
  activeExamName: 'Asesmen Sumatif Akhir Semester (ASAS) Ganjil TP 2025/2026',
};

export const initialSubjects: Subject[] = [
  { id: 'sub-mat', code: 'MAT-01', name: 'Matematika', category: 'Kelompok A (Umum)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-ipa', code: 'IPA-01', name: 'Ilmu Pengetahuan Alam (IPA)', category: 'Kelompok A (Umum)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-ind', code: 'IND-01', name: 'Bahasa Indonesia', category: 'Kelompok A (Umum)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-ing', code: 'ING-01', name: 'Bahasa Inggris', category: 'Kelompok A (Umum)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-ppkn', code: 'PKN-01', name: 'Pendidikan Pancasila', category: 'Kelompok A (Umum)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-ips', code: 'IPS-01', name: 'Ilmu Pengetahuan Sosial (IPS)', category: 'Kelompok A (Umum)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-inf', code: 'INF-01', name: 'Informatika', category: 'Kelompok B (Pengembangan)', kkm: 78, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-pai', code: 'PAI-01', name: 'Pendidikan Agama & Budi Pekerti', category: 'Kelompok A (Umum)', kkm: 78, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-pjok', code: 'PJK-01', name: 'Pendidikan Jasmani & Olahraga', category: 'Kelompok B (Pengembangan)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-sbk', code: 'SBK-01', name: 'Seni Musik & Rupa', category: 'Kelompok B (Pengembangan)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-sun', code: 'SUN-01', name: 'Bahasa Sunda (Muatan Lokal)', category: 'Muatan Lokal Daerah', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
  { id: 'sub-pkr', code: 'PKR-01', name: 'Prakarya & Rekayasa', category: 'Kelompok B (Pengembangan)', kkm: 75, gradeLevel: 'Semua Tingkat', status: 'Aktif' },
];

export const initialTeachers: Teacher[] = [
  {
    id: 'tch-1',
    nip: '198501122009011002',
    name: 'Drs. H. Maman Suherman, M.Pd.',
    subject: 'Matematika',
    email: 'maman@smpn2situraja.sch.id',
    phone: '0812-2345-6781',
    status: 'Aktif',
    password: 'guru123',
  },
  {
    id: 'tch-2',
    nip: '198804252011012004',
    name: 'Siti Rahmawati, S.Pd.',
    subject: 'Bahasa Indonesia',
    email: 'siti@smpn2situraja.sch.id',
    phone: '0813-8899-7712',
    status: 'Aktif',
    password: 'guru123',
  },
  {
    id: 'tch-3',
    nip: '199003182015021003',
    name: 'Bambang Irawan, M.Si.',
    subject: 'Ilmu Pengetahuan Alam (IPA)',
    email: 'bambang@smpn2situraja.sch.id',
    phone: '0857-4512-3390',
    status: 'Aktif',
    password: 'guru123',
  },
  {
    id: 'tch-4',
    nip: '199207092019032007',
    name: 'Dewi Lestari, S.Pd.',
    subject: 'Bahasa Inggris',
    email: 'dewi@smpn2situraja.sch.id',
    phone: '0878-1122-4455',
    status: 'Aktif',
    password: 'guru123',
  },
  {
    id: 'tch-5',
    nip: '198710202012011005',
    name: 'Cecep Suryana, S.Kom.',
    subject: 'Informatika',
    email: 'cecep@smpn2situraja.sch.id',
    phone: '0821-9988-1234',
    status: 'Aktif',
    password: 'guru123',
  },
];

export const initialProctors: Proctor[] = [
  { id: 'prc-1', name: 'Ahmad Fauzi, S.Kom.', roomName: 'Lab Komputer 1', code: 'LAB1', nip: '199105122019021008', pin: '8811', phone: '0812-4455-6677', status: 'Bertugas', password: 'pengawas123' },
  { id: 'prc-2', name: 'Rina Kusuma, S.Pd.', roomName: 'Lab Komputer 2', code: 'LAB2', nip: '199403212020122011', pin: '8822', phone: '0813-7766-5544', status: 'Bertugas', password: 'pengawas123' },
  { id: 'prc-3', name: 'Eko Prasetyo, S.Pd.', roomName: 'Ruang Ujian 01', code: 'R01', nip: '198708152014031005', pin: '8833', phone: '0856-1122-3344', status: 'Standby', password: 'pengawas123' },
  { id: 'prc-4', name: 'Endang Purwanti, S.Pd.', roomName: 'Ruang Ujian 02', code: 'R02', nip: '198911022016022003', pin: '8844', phone: '0877-3344-5566', status: 'Standby', password: 'pengawas123' },
];

export const initialExamRooms: ExamRoom[] = [
  {
    id: 'room-1',
    code: 'LAB-01',
    name: 'Lab Komputer 1',
    capacity: 40,
    computerCount: 42,
    serverHost: '192.168.1.101',
    proctorName: 'Ahmad Fauzi, S.Kom.',
    sessionCount: 3,
    status: 'Siap',
  },
  {
    id: 'room-2',
    code: 'LAB-02',
    name: 'Lab Komputer 2',
    capacity: 40,
    computerCount: 42,
    serverHost: '192.168.1.102',
    proctorName: 'Rina Kusuma, S.Pd.',
    sessionCount: 3,
    status: 'Siap',
  },
  {
    id: 'room-3',
    code: 'R-01',
    name: 'Ruang Ujian 01',
    capacity: 36,
    computerCount: 38,
    serverHost: '192.168.1.103',
    proctorName: 'Eko Prasetyo, S.Pd.',
    sessionCount: 2,
    status: 'Siap',
  },
  {
    id: 'room-4',
    code: 'R-02',
    name: 'Ruang Ujian 02',
    capacity: 36,
    computerCount: 38,
    serverHost: '192.168.1.104',
    proctorName: 'Endang Purwanti, S.Pd.',
    sessionCount: 2,
    status: 'Siap',
  },
  {
    id: 'room-5',
    code: 'LAB-MM',
    name: 'Lab Multimedia',
    capacity: 35,
    computerCount: 36,
    serverHost: '192.168.1.105',
    proctorName: 'Cecep Suryana, S.Kom.',
    sessionCount: 2,
    status: 'Digunakan',
  },
];

export function generateInitialStudents(): Student[] {
  const firstNames = [
    'Ahmad', 'Aditya', 'Aisyah', 'Alif', 'Anisa', 'Bayu', 'Bintang', 'Budi', 'Citra', 'Dimas',
    'Dinda', 'Fajar', 'Farhan', 'Gita', 'Hafiz', 'Indah', 'Ilham', 'Joko', 'Kartika', 'Kevin',
    'Laras', 'Lukman', 'Maulana', 'Maya', 'Nabila', 'Naufal', 'Putri', 'Raditya', 'Rafi', 'Rahma',
    'Reza', 'Rian', 'Rizky', 'Salma', 'Septian', 'Tiara', 'Wahyu', 'Yoga', 'Zahra', 'Zulfikar',
  ];

  const lastNames = [
    'Pratama', 'Saputra', 'Ramadhan', 'Wijaya', 'Hidayat', 'Kusuma', 'Santoso', 'Utami',
    'Setiawan', 'Nugroho', 'Wibowo', 'Wahyudi', 'Siregar', 'Harahap', 'Firmansyah', 'Gunawan',
    'Mahendra', 'Suryani', 'Anggraini', 'Lestari', 'Purnama', 'Pangestu', 'Sutrisno', 'Hermawan',
  ];

  const classes = [
    { name: 'Kelas 9A', room: 'Lab Komputer 1', shift: 'Sesi 1', count: 35 },
    { name: 'Kelas 9B', room: 'Lab Komputer 1', shift: 'Sesi 1', count: 35 },
    { name: 'Kelas 9C', room: 'Lab Komputer 2', shift: 'Sesi 1', count: 35 },
    { name: 'Kelas 9D', room: 'Lab Komputer 2', shift: 'Sesi 2', count: 35 },
    { name: 'Kelas 8A', room: 'Ruang Ujian 01', shift: 'Sesi 2', count: 35 },
    { name: 'Kelas 8B', room: 'Ruang Ujian 01', shift: 'Sesi 2', count: 35 },
    { name: 'Kelas 8C', room: 'Ruang Ujian 01', shift: 'Sesi 2', count: 35 },
    { name: 'Kelas 8D', room: 'Ruang Ujian 01', shift: 'Sesi 3', count: 35 },
    { name: 'Kelas 7A', room: 'Ruang Ujian 02', shift: 'Sesi 3', count: 35 },
    { name: 'Kelas 7B', room: 'Ruang Ujian 02', shift: 'Sesi 3', count: 35 },
    { name: 'Kelas 7C', room: 'Ruang Ujian 02', shift: 'Sesi 3', count: 35 },
    { name: 'Kelas 7D', room: 'Ruang Ujian 02', shift: 'Sesi 3', count: 35 },
    { name: 'Kelas 9E', room: 'Lab Komputer 2', shift: 'Sesi 0', count: 35 },
    { name: 'Kelas 8E', room: 'Ruang Ujian 01', shift: 'Sesi 2', count: 35 },
    { name: 'Kelas 7E', room: 'Ruang Ujian 02', shift: 'Sesi 0', count: 30 },
  ];

  const students: Student[] = [];
  let globalIndex = 1;

  for (const c of classes) {
    for (let i = 1; i <= c.count; i++) {
      const fnIdx = (globalIndex * 7 + i) % firstNames.length;
      const lnIdx = (globalIndex * 13 + i) % lastNames.length;
      const gender: 'L' | 'P' = fnIdx % 2 === 0 ? 'L' : 'P';
      const paddedNum = String(globalIndex).padStart(4, '0');
      const nisn = `00${78000000 + globalIndex}`;
      const noPeserta = `CBT-2026-${paddedNum}`;

      students.push({
        id: `std-${globalIndex}`,
        nisn,
        noPeserta,
        name: `${firstNames[fnIdx]} ${lastNames[lnIdx]}`,
        classRoom: c.name,
        roomName: c.room,
        sessionShift: c.shift,
        password: '123',
        gender,
      });

      globalIndex++;
    }
  }

  return students;
}

// 6 QUESTION TYPES with Rich Media (LaTeX, Audio, Video, LOTS/MOTS/HOTS)
export const initialQuestions: Question[] = [
  // 1. Pilihan Ganda (Single Choice) with LaTeX Formula
  {
    id: 'q-mat-1',
    subjectId: 'sub-mat',
    type: 'pg',
    topic: 'Persamaan Kuadrat',
    level: 'MOTS',
    gradeLevel: 'Kelas 9',
    targetClasses: ['Kelas 9A', 'Kelas 9B', 'Kelas 9C', 'Kelas 9D'],
    questionText: 'Diketahui persamaan kuadrat 2x² - 6x - 8 = 0. Tentukan jumlah akar-akarnya (x₁ + x₂) berdasarkan rumus Vieta!',
    formulaLatex: 'x_1 + x_2 = -\\frac{b}{a}',
    options: [
      { id: 'A', text: '3' },
      { id: 'B', text: '-3' },
      { id: 'C', text: '4' },
      { id: 'D', text: '-4' },
    ],
    correctAnswer: 'A',
    points: 10,
    explanation: 'Berdasarkan rumus Vieta, untuk ax² + bx + c = 0, x₁ + x₂ = -(-6)/2 = 6/2 = 3.',
  },
  // 2. Pilihan Ganda Kompleks (Multiple Choice)
  {
    id: 'q-mat-2',
    subjectId: 'sub-mat',
    type: 'pg_kompleks',
    topic: 'Geometri & Bangun Datar',
    level: 'HOTS',
    gradeLevel: 'Kelas 9',
    targetClasses: ['Kelas 9A', 'Kelas 9B', 'Kelas 9C', 'Kelas 9D'],
    questionText: 'Pilihlah DUA atau LEBIH pernyataan berikut yang BENAR mengenai sifat-sifat bangun datar belah ketupat!',
    options: [
      { id: 'A', text: 'Memiliki 4 sisi yang sama panjang' },
      { id: 'B', text: 'Kedua diagonalnya berpotongan tegak lurus dan saling membagi dua sama panjang' },
      { id: 'C', text: 'Semua sudut dalamnya selalu siku-siku (90°)' },
      { id: 'D', text: 'Sudut-sudut yang berhadapan berukuran sama besar' },
    ],
    correctAnswer: ['A', 'B', 'D'],
    points: 15,
    explanation: 'Belah ketupat memiliki 4 sisi sama panjang, diagonal tegak lurus membagi dua, sudut berhadapan sama besar. Sudut yang siku-siku adalah persegi.',
  },
  // 3. Menjodohkan (Matching)
  {
    id: 'q-mat-3',
    subjectId: 'sub-mat',
    type: 'menjodohkan',
    topic: 'Pengukuran & Bangun Ruang',
    level: 'MOTS',
    gradeLevel: 'Kelas 9',
    targetClasses: ['Kelas 9A', 'Kelas 9B'],
    questionText: 'Jodohkan bangun ruang pada kolom kiri dengan rumus volumenya yang sesuai pada kolom kanan!',
    matchingPairs: [
      { id: 'pair-1', left: 'Kubus dengan rusuk s', right: 's³' },
      { id: 'pair-2', left: 'Tabung jari-jari r tinggi t', right: 'π × r² × t' },
      { id: 'pair-3', left: 'Kerucut jari-jari r tinggi t', right: '⅓ × π × r² × t' },
      { id: 'pair-4', left: 'Bola dengan jari-jari r', right: '⁴⁄₃ × π × r³' },
    ],
    correctAnswer: {
      'pair-1': 's³',
      'pair-2': 'π × r² × t',
      'pair-3': '⅓ × π × r² × t',
      'pair-4': '⁴⁄₃ × π × r³',
    },
    points: 15,
    explanation: 'Setiap bangun ruang memiliki rumus volume karakteristik sesuai bentuk alas dan puncaknya.',
  },
  // 4. Benar - Salah (True / False)
  {
    id: 'q-mat-4',
    subjectId: 'sub-mat',
    type: 'benar_salah',
    topic: 'Aritmetika Sosial & Logika Bilangan',
    level: 'LOTS',
    gradeLevel: 'Kelas 8',
    targetClasses: ['Kelas 8A', 'Kelas 8B', 'Kelas 8C', 'Kelas 8D'],
    questionText: 'Tentukan kebenaran dari masing-masing pernyataan matematika berikut (Pilih Benar atau Salah)!',
    trueFalseItems: [
      { id: 'tf-1', statement: 'Bilangan 2 adalah satu-satunya bilangan prima yang merupakan bilangan genap.', isCorrect: true },
      { id: 'tf-2', statement: 'Hasil dari 5⁰ selalu bernilai 0.', isCorrect: false },
      { id: 'tf-3', statement: 'Jika suatu barang seharga Rp 100.000 didiskon 20%, pembeli harus membayar Rp 80.000.', isCorrect: true },
      { id: 'tf-4', statement: 'Akar kuadrat dari 144 adalah 14.', isCorrect: false },
    ],
    correctAnswer: {
      'tf-1': true,
      'tf-2': false,
      'tf-3': true,
      'tf-4': false,
    },
    points: 15,
    explanation: '5⁰ = 1 (bukan 0). Akar 144 = 12 (bukan 14). Pernyataan 1 dan 3 benar.',
  },
  // 5. Isian Singkat (Short Answer)
  {
    id: 'q-mat-5',
    subjectId: 'sub-mat',
    type: 'isian',
    topic: 'Statistika Data Tunggal',
    level: 'MOTS',
    gradeLevel: 'Kelas 8',
    targetClasses: ['Kelas 8A', 'Kelas 8B'],
    questionText: 'Diketahui nilai ulangan 5 siswa adalah: 70, 80, 85, 90, 100. Berapakah nilai rata-rata (mean) dari data tersebut? (Tuliskan hanya angkanya saja)',
    correctAnswer: '85',
    points: 10,
    explanation: 'Total = 70 + 80 + 85 + 90 + 100 = 425. Rata-rata = 425 / 5 = 85.',
  },
  // 6. Uraian / Essay with Rubrik Penilaian
  {
    id: 'q-mat-6',
    subjectId: 'sub-mat',
    type: 'uraian',
    topic: 'Teorema Pythagoras & Aplikasi Nyata',
    level: 'HOTS',
    gradeLevel: 'Kelas 8',
    targetClasses: ['Kelas 8A', 'Kelas 8B', 'Kelas 8C', 'Kelas 8D'],
    questionText: 'Sebuah tangga dengan panjang 5 meter disandarkan pada dinding tegak. Jarak ujung bawah tangga ke dinding adalah 3 meter. Hitunglah tinggi ujung atas tangga dari lantai dan jelaskan langkah perhitungannya!',
    formulaLatex: 'a^2 + b^2 = c^2 \\implies t = \\sqrt{5^2 - 3^2}',
    rubric: [
      { criteria: 'Menuliskan Teorema Pythagoras dengan benar (a² + b² = c²)', points: 5 },
      { criteria: 'Mensubstitusikan nilai sisi miring (5m) dan sisi alas (3m)', points: 5 },
      { criteria: 'Melakukan operasi perhitungan akar kuadrat (√16)', points: 5 },
      { criteria: 'Menyimpulkan hasil akhir tinggi dinding (4 meter)', points: 5 },
    ],
    correctAnswer: '4',
    points: 20,
    explanation: 't = √(5² - 3²) = √(25 - 9) = √16 = 4 meter.',
  },
  // IPA Questions (Audio & Video examples)
  {
    id: 'q-ipa-1',
    subjectId: 'sub-ipa',
    type: 'pg',
    topic: 'Biologi Sel',
    level: 'LOTS',
    questionText: 'Organel sel yang berfungsi sebagai tempat berlangsungnya respirasi seluler dan menghasilkan molekul energi (ATP) adalah...',
    options: [
      { id: 'A', text: 'Mitokondria' },
      { id: 'B', text: 'Ribosom' },
      { id: 'C', text: 'Badan Golgi' },
      { id: 'D', text: 'Retikulum Endoplasma' },
    ],
    correctAnswer: 'A',
    points: 10,
    explanation: 'Mitokondria adalah the powerhouse of the cell penghasil ATP.',
  },
  {
    id: 'q-ipa-2',
    subjectId: 'sub-ipa',
    type: 'menjodohkan',
    topic: 'Suhu dan Kalor',
    level: 'MOTS',
    questionText: 'Pasangkan jenis perpindahan kalor pada kolom kiri dengan peristiwa sehari-hari yang tepat pada kolom kanan!',
    matchingPairs: [
      { id: 'kal-1', left: 'Konduksi', right: 'Ujung sendok logam terasa panas saat mengaduk sup panas' },
      { id: 'kal-2', left: 'Konveksi', right: 'Terjadinya angin darat dan angin laut di pantai' },
      { id: 'kal-3', left: 'Radiasi', right: 'Hangatnya tubuh saat berdiri di dekat api unggun' },
    ],
    correctAnswer: {
      'kal-1': 'Ujung sendok logam terasa panas saat mengaduk sup panas',
      'kal-2': 'Terjadinya angin darat dan angin laut di pantai',
      'kal-3': 'Hangatnya tubuh saat berdiri di dekat api unggun',
    },
    points: 15,
    explanation: 'Konduksi terjadi pada zat padat, konveksi pada zat alir (fluida), radiasi melalui gelombang elektromagnetik.',
  },
];

export const initialSchedules: ExamSchedule[] = [
  {
    id: 'sch-mat-1',
    title: 'Asesmen Sumatif Akhir Jenjang (ASAJ) - Matematika',
    subjectId: 'sub-mat',
    subjectName: 'Matematika',
    teacherId: 'tch-1',
    teacherName: 'Drs. H. Maman Suherman, M.Pd.',
    gradeLevel: 'Kelas 9',
    targetClasses: ['Kelas 9A', 'Kelas 9B', 'Kelas 9C', 'Kelas 9D', 'Kelas 9E'],
    sessionShift: 'Sesi 1',
    token: 'MAT99',
    date: new Date().toISOString().slice(0, 10),
    startTime: '07:30',
    endDate: new Date().toISOString().slice(0, 10),
    endTime: '09:30',
    autoScheduleMode: false,
    durationMinutes: 60,
    lateToleranceMinutes: 15,
    questionIds: ['q-mat-1', 'q-mat-2', 'q-mat-3', 'q-mat-4', 'q-mat-5', 'q-mat-6'],
    status: 'active',
    kkm: 75,
    shuffleQuestions: true,
    shuffleOptions: true,
  },
  {
    id: 'sch-ipa-1',
    title: 'Penilaian Tengah Semester (PTS) - IPA Terpadu',
    subjectId: 'sub-ipa',
    subjectName: 'Ilmu Pengetahuan Alam (IPA)',
    teacherId: 'tch-3',
    teacherName: 'Bambang Irawan, M.Si.',
    gradeLevel: 'Kelas 8',
    targetClasses: ['Kelas 8A', 'Kelas 8B', 'Kelas 8C', 'Kelas 8D', 'Kelas 8E'],
    sessionShift: 'Sesi 2',
    token: 'IPA88',
    date: new Date().toISOString().slice(0, 10),
    startTime: '10:00',
    endDate: new Date().toISOString().slice(0, 10),
    endTime: '12:00',
    autoScheduleMode: false,
    durationMinutes: 45,
    lateToleranceMinutes: 15,
    questionIds: ['q-ipa-1', 'q-ipa-2'],
    status: 'active',
    kkm: 70,
    shuffleQuestions: true,
    shuffleOptions: true,
  },
];

export function generateInitialSessions(students: Student[], schedules: ExamSchedule[]): StudentExamSession[] {
  const sessions: StudentExamSession[] = [];
  const activeSch = schedules[0];
  if (!activeSch) return sessions;

  const now = Date.now();

  for (let i = 0; i < 40; i++) {
    const student = students[i];
    if (!student) break;

    const examStart = now - 1000 * 60 * 45;

    const violations: { id: string; type: any; message: string; timestamp: number }[] = [];

    if (i === 2) {
      violations.push(
        { id: `v-${i}-1`, type: 'TAB_SWITCH', message: 'Membuka tab peramban lain / Google Search', timestamp: examStart + 1000 * 60 * 14 },
        { id: `v-${i}-2`, type: 'FULLSCREEN_EXIT', message: 'Keluar dari mode layar penuh', timestamp: examStart + 1000 * 60 * 22 },
        { id: `v-${i}-3`, type: 'TAB_SWITCH', message: 'Beralih tab ke aplikasi pesan', timestamp: examStart + 1000 * 60 * 34 },
      );
    } else if (i === 3) {
      violations.push(
        { id: `v-${i}-1`, type: 'WINDOW_BLUR', message: 'Kursor meninggalkan area aplikasi ujian', timestamp: examStart + 1000 * 60 * 18 },
        { id: `v-${i}-2`, type: 'TAB_SWITCH', message: 'Beralih tab peramban', timestamp: examStart + 1000 * 60 * 29 },
        { id: `v-${i}-3`, type: 'TAB_SWITCH', message: 'Membuka aplikasi kalkulator eksternal', timestamp: examStart + 1000 * 60 * 38 },
      );
    } else if (i === 6 || i === 11) {
      violations.push(
        { id: `v-${i}-1`, type: 'TAB_SWITCH', message: 'Terdeteksi beralih jendela/tab', timestamp: examStart + 1000 * 60 * 15 },
        { id: `v-${i}-2`, type: 'SHORTCUT_BLOCKED', message: 'Mencoba tombol pintas Alt+Tab / Ctrl+C', timestamp: examStart + 1000 * 60 * 25 },
      );
    } else if (i === 7 || i === 14 || i === 19) {
      violations.push(
        { id: `v-${i}-1`, type: 'TAB_SWITCH', message: 'Beralih tab peramban ujian', timestamp: examStart + 1000 * 60 * 20 },
      );
    }

    const isLocked = violations.length >= 3;
    const status: 'IN_PROGRESS' | 'LOCKED' | 'SUBMITTED' =
      isLocked ? 'LOCKED' : i < 10 ? 'SUBMITTED' : 'IN_PROGRESS';

    const answers: Record<string, any> = {
      'q-mat-1': i % 3 === 0 ? 'A' : 'B',
      'q-mat-2': ['A', 'B', 'D'],
      'q-mat-3': {
        'pair-1': 's³',
        'pair-2': 'π × r² × t',
        'pair-3': '⅓ × π × r² × t',
        'pair-4': '⁴⁄₃ × π × r³',
      },
      'q-mat-4': {
        'tf-1': true,
        'tf-2': false,
        'tf-3': true,
        'tf-4': false,
      },
      'q-mat-5': i % 2 === 0 ? '85' : '80',
      'q-mat-6': 'Tinggi tangga adalah 4 meter dihitung dengan rumus Pythagoras akar dari (25 - 9) = 16.',
    };

    const essayCorrections = status === 'SUBMITTED' ? {
      'q-mat-6': {
        questionId: 'q-mat-6',
        score: i === 0 ? 20 : 15,
        feedback: i === 0 ? 'Langkah pengerjaan sangat runtut dan sistematis.' : 'Jawaban benar, sertakan rumus awal pada baris pertama.',
        correctedBy: 'Drs. H. Maman Suherman, M.Pd.',
        correctedAt: now - 1000 * 60 * 10,
      }
    } : undefined;

    const baseScore = status === 'SUBMITTED' ? (i % 2 === 0 ? 85 : 75) : undefined;

    sessions.push({
      id: `sess-${student.id}-${activeSch.id}`,
      scheduleId: activeSch.id,
      studentId: student.id,
      studentNisn: student.nisn,
      studentName: student.name,
      studentClass: student.classRoom,
      roomName: student.roomName,
      sessionShift: student.sessionShift || 'Sesi 1',
      status,
      startedAt: examStart,
      remainingSeconds: status === 'SUBMITTED' ? 0 : Math.max(300, 3600 - Math.floor((now - examStart) / 1000)),
      answers,
      doubtfulAnswers: { 'q-mat-2': i % 4 === 0 },
      essayCorrections,
      violations,
      lockCount: isLocked ? 1 : 0,
      unlockLog: [],
      score: baseScore,
      totalPoints: 85,
      gradePercentage: baseScore ? Math.round((baseScore / 85) * 100) : undefined,
      aiSnapshots: [
        {
          timestamp: examStart + 1000 * 60 * 10,
          status: 'NORMAL',
          note: 'Wajah siswa terdeteksi dengan jelas dan fokus ke layar',
        },
      ],
    });
  }

  return sessions;
}
