import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  BarChart3,
  CheckCircle2,
  AlertCircle,
  BookOpen,
  Layers,
  Plus,
  Edit3,
  ChevronDown,
  ChevronUp,
  FileCheck2,
} from 'lucide-react';
import {
  Question,
  QuestionType,
  Subject,
  ExamSchedule,
  Teacher,
  CognitiveLevel,
} from '../types/cbt.ts';
import { hasRichContentText, richTextToPlainText } from '../utils/richText.ts';

interface TeacherQuestionStatsDashboardProps {
  teacher: Teacher;
  subjects: Subject[];
  selectedSubjectId: string;
  subjectQuestions: Question[];
  allQuestions: Question[];
  schedules: ExamSchedule[];
  loading: boolean;
  defaultScope?: 'subject' | 'all';
  selectedTypeFilter: string;
  selectedLevelFilter: string;
  onSelectTypeFilter: (typeFilter: string) => void;
  onSelectLevelFilter: (levelFilter: string) => void;
  onSelectSubject: (subjectId: string) => void;
  onEditQuestion: (question: Question) => void;
  onOpenCreateQuestion: () => void;
  onOpenPackageBuilder: () => void;
}

interface QuestionReadiness {
  isReady: boolean;
  reasons: string[];
  hasTopic: boolean;
  hasExplanation: boolean;
  hasMediaOrFormula: boolean;
}

interface TypeChartRow {
  typeKey: QuestionType;
  label: string;
  shortLabel: string;
  ready: number;
  incomplete: number;
  total: number;
}

interface LevelSlice {
  key: CognitiveLevel | 'UNSET';
  label: string;
  count: number;
  pct: number;
  color: string;
}

interface SubjectSummaryRow {
  subject: Subject;
  isAssigned: boolean;
  assignedClasses: string[];
  total: number;
  readyCount: number;
  incompleteCount: number;
  readyPct: number;
  lotsCount: number;
  motsCount: number;
  hotsCount: number;
  totalPoints: number;
  topTypeLabel: string;
  scheduleStatus: 'active' | 'draft' | 'finished' | 'none';
}

const QUESTION_TYPE_META: { key: QuestionType; label: string; shortLabel: string }[] = [
  { key: 'pg', label: 'Pilihan Ganda', shortLabel: 'PG' },
  { key: 'pg_kompleks', label: 'PG Kompleks', shortLabel: 'PG Kompl.' },
  { key: 'menjodohkan', label: 'Menjodohkan', shortLabel: 'Jodohkan' },
  { key: 'benar_salah', label: 'Benar - Salah', shortLabel: 'B / S' },
  { key: 'isian', label: 'Isian Singkat', shortLabel: 'Isian' },
  { key: 'uraian', label: 'Uraian / Essay', shortLabel: 'Uraian' },
];

const formatPct = (count: number, total: number): number => {
  if (total <= 0) return 0;
  return Number(((count / total) * 100).toFixed(1));
};

function evaluateQuestionReadiness(q: Question): QuestionReadiness {
  const reasons: string[] = [];

  if (!hasRichContentText(q.questionText || '')) {
    reasons.push('Teks pertanyaan masih kosong');
  }

  if (q.type === 'pg') {
    const validOpts = (q.options || []).filter(
      opt => hasRichContentText(opt.text || '') || Boolean(opt.imageUrl)
    );
    if (validOpts.length < 2) {
      reasons.push('Opsi PG terisi kurang dari 2');
    }
    const ans = typeof q.correctAnswer === 'string' ? q.correctAnswer : '';
    if (!ans || !validOpts.some(opt => opt.id === ans)) {
      reasons.push('Kunci jawaban PG belum valid');
    }
  } else if (q.type === 'pg_kompleks') {
    const validOpts = (q.options || []).filter(
      opt => hasRichContentText(opt.text || '') || Boolean(opt.imageUrl)
    );
    if (validOpts.length < 2) {
      reasons.push('Opsi PG Kompleks terisi kurang dari 2');
    }
    const ansList = Array.isArray(q.correctAnswer) ? q.correctAnswer : [];
    const validSelected = ansList.filter(id => validOpts.some(opt => opt.id === id));
    if (validSelected.length === 0) {
      reasons.push('Kunci jawaban PG Kompleks belum dipilih');
    }
  } else if (q.type === 'menjodohkan') {
    const validPairs = (q.matchingPairs || []).filter(
      p => hasRichContentText(p.left || '') && hasRichContentText(p.right || '')
    );
    if (validPairs.length === 0) {
      reasons.push('Pasangan menjodohkan belum lengkap');
    }
  } else if (q.type === 'benar_salah') {
    const validItems = (q.trueFalseItems || []).filter(tf =>
      hasRichContentText(tf.statement || '')
    );
    if (validItems.length === 0) {
      reasons.push('Pernyataan Benar-Salah belum diisi');
    }
  } else if (q.type === 'isian') {
    const ans = typeof q.correctAnswer === 'string' ? q.correctAnswer.trim() : '';
    if (!ans) {
      reasons.push('Kunci jawaban isian singkat masih kosong');
    }
  } else if (q.type === 'uraian') {
    const ans = typeof q.correctAnswer === 'string' ? q.correctAnswer.trim() : '';
    const hasRubric = Array.isArray(q.rubric) && q.rubric.some(r => Boolean(r.criteria?.trim()));
    if (!ans && !hasRubric) {
      reasons.push('Pedoman jawaban atau rubrik uraian belum diisi');
    }
  }

  if (!q.points || Number(q.points) <= 0) {
    reasons.push('Bobot poin belum ditentukan');
  }

  const hasTopic = Boolean(q.topic && q.topic.trim().length > 0);
  const hasExplanation = hasRichContentText(q.explanation || '');
  const hasMediaOrFormula = Boolean(
    q.imageUrl || q.audioUrl || q.videoUrl || (q.formulaLatex && q.formulaLatex.trim().length > 0)
  );

  return {
    isReady: reasons.length === 0,
    reasons,
    hasTopic,
    hasExplanation,
    hasMediaOrFormula,
  };
}

const TypeBarTooltip = ({ active, payload }: any) => {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload as TypeChartRow | undefined;
  if (!row) return null;

  return (
    <div className="bg-slate-900 text-white px-3.5 py-2.5 rounded-xl border border-slate-700 shadow-lg text-xs space-y-1.5 min-w-[180px]">
      <div className="font-bold text-white border-b border-slate-700 pb-1 flex items-center justify-between gap-4">
        <span>{row.label}</span>
        <span className="font-mono tabular-nums text-slate-300">{row.total} soal</span>
      </div>
      <div className="space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4 text-emerald-300">
          <span>Siap Ujian</span>
          <span className="font-bold">{row.ready}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-amber-300">
          <span>Perlu Lengkapi</span>
          <span className="font-bold">{row.incomplete}</span>
        </div>
      </div>
    </div>
  );
};

const LevelPieTooltip = ({ active, payload }: any) => {
  if (!active || !payload || !payload.length) return null;
  const item = payload[0]?.payload as LevelSlice | undefined;
  if (!item) return null;

  return (
    <div className="bg-slate-900 text-white px-3 py-2 rounded-xl border border-slate-700 shadow-lg text-xs space-y-0.5">
      <div className="font-bold text-white">{item.label}</div>
      <div className="font-mono tabular-nums text-slate-200">
        {item.count} soal ({item.pct}%)
      </div>
    </div>
  );
};

export const TeacherQuestionStatsDashboard: React.FC<TeacherQuestionStatsDashboardProps> = ({
  teacher,
  subjects,
  selectedSubjectId,
  subjectQuestions,
  allQuestions,
  schedules,
  loading,
  defaultScope = 'subject',
  selectedTypeFilter,
  selectedLevelFilter,
  onSelectTypeFilter,
  onSelectLevelFilter,
  onSelectSubject,
  onEditQuestion,
  onOpenCreateQuestion,
  onOpenPackageBuilder,
}) => {
  const [scope, setScope] = useState<'subject' | 'all'>(defaultScope);
  const [expanded, setExpanded] = useState<boolean>(true);
  const [showIncompleteList, setShowIncompleteList] = useState<boolean>(false);

  const activeSubject = useMemo(
    () => subjects.find(s => s.id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const scopedQuestions = useMemo(() => {
    if (scope === 'all') {
      return allQuestions.length > 0 ? allQuestions : subjectQuestions;
    }
    return subjectQuestions;
  }, [scope, allQuestions, subjectQuestions]);

  const analytics = useMemo(() => {
    const total = scopedQuestions.length;
    let readyCount = 0;
    let topicCount = 0;
    let explanationCount = 0;
    let mediaCount = 0;
    let totalPoints = 0;

    const incompleteItems: { question: Question; reasons: string[] }[] = [];
    const typeCountMap = new Map<QuestionType, { ready: number; incomplete: number }>();
    QUESTION_TYPE_META.forEach(m => typeCountMap.set(m.key, { ready: 0, incomplete: 0 }));

    let lotsCount = 0;
    let motsCount = 0;
    let hotsCount = 0;
    let unsetLevelCount = 0;

    for (const q of scopedQuestions) {
      const readiness = evaluateQuestionReadiness(q);
      if (readiness.isReady) {
        readyCount += 1;
      } else {
        incompleteItems.push({ question: q, reasons: readiness.reasons });
      }

      if (readiness.hasTopic) topicCount += 1;
      if (readiness.hasExplanation) explanationCount += 1;
      if (readiness.hasMediaOrFormula) mediaCount += 1;
      totalPoints += Number(q.points) || 0;

      const typeBucket = typeCountMap.get(q.type) || { ready: 0, incomplete: 0 };
      if (readiness.isReady) typeBucket.ready += 1;
      else typeBucket.incomplete += 1;
      typeCountMap.set(q.type, typeBucket);

      if (q.level === 'LOTS') lotsCount += 1;
      else if (q.level === 'MOTS') motsCount += 1;
      else if (q.level === 'HOTS') hotsCount += 1;
      else unsetLevelCount += 1;
    }

    const incompleteCount = total - readyCount;
    const readyPct = formatPct(readyCount, total);
    const incompletePct = formatPct(incompleteCount, total);
    const avgPoints = total > 0 ? Number((totalPoints / total).toFixed(1)) : 0;

    const typeChartData: TypeChartRow[] = QUESTION_TYPE_META.map(meta => {
      const bucket = typeCountMap.get(meta.key) || { ready: 0, incomplete: 0 };
      return {
        typeKey: meta.key,
        label: meta.label,
        shortLabel: meta.shortLabel,
        ready: bucket.ready,
        incomplete: bucket.incomplete,
        total: bucket.ready + bucket.incomplete,
      };
    });

    const levelSlices: LevelSlice[] = [
      {
        key: 'LOTS',
        label: 'LOTS (Dasar)',
        count: lotsCount,
        pct: formatPct(lotsCount, total),
        color: '#16a34a',
      },
      {
        key: 'MOTS',
        label: 'MOTS (Menengah)',
        count: motsCount,
        pct: formatPct(motsCount, total),
        color: '#d97706',
      },
      {
        key: 'HOTS',
        label: 'HOTS (Penalaran)',
        count: hotsCount,
        pct: formatPct(hotsCount, total),
        color: '#4f46e5',
      },
    ];

    if (unsetLevelCount > 0) {
      levelSlices.push({
        key: 'UNSET',
        label: 'Belum Diatur',
        count: unsetLevelCount,
        pct: formatPct(unsetLevelCount, total),
        color: '#94a3b8',
      });
    }

    return {
      total,
      readyCount,
      incompleteCount,
      readyPct,
      incompletePct,
      topicCount,
      explanationCount,
      mediaCount,
      totalPoints,
      avgPoints,
      incompleteItems,
      typeChartData,
      levelSlices,
      activeLevelSlices: levelSlices.filter(s => s.count > 0),
    };
  }, [scopedQuestions]);

  const subjectSummaryRows = useMemo<SubjectSummaryRow[]>(() => {
    const sourceAll = allQuestions.length > 0 ? allQuestions : subjectQuestions;
    const assignedMap = new Map<string, string[]>();

    if (Array.isArray(teacher.teachingAssignments) && teacher.teachingAssignments.length > 0) {
      teacher.teachingAssignments.forEach(a => {
        const key = String(a.subject || '').trim().toLowerCase();
        if (key) assignedMap.set(key, a.targetClasses || []);
      });
    } else if (teacher.subject) {
      String(teacher.subject)
        .split(/[,;]+/)
        .map(s => s.trim().toLowerCase())
        .filter(Boolean)
        .forEach(name => assignedMap.set(name, []));
    }

    return subjects
      .map(sub => {
        const qs = sourceAll.filter(q => q.subjectId === sub.id);
        let readyCount = 0;
        let lotsCount = 0;
        let motsCount = 0;
        let hotsCount = 0;
        let totalPoints = 0;
        const typeCounts = new Map<QuestionType, number>();

        for (const q of qs) {
          if (evaluateQuestionReadiness(q).isReady) readyCount += 1;
          if (q.level === 'LOTS') lotsCount += 1;
          else if (q.level === 'MOTS') motsCount += 1;
          else if (q.level === 'HOTS') hotsCount += 1;
          totalPoints += Number(q.points) || 0;
          typeCounts.set(q.type, (typeCounts.get(q.type) || 0) + 1);
        }

        const total = qs.length;
        const incompleteCount = total - readyCount;
        const readyPct = formatPct(readyCount, total);

        let topTypeLabel = '—';
        let maxTypeCount = 0;
        typeCounts.forEach((count, key) => {
          if (count > maxTypeCount) {
            maxTypeCount = count;
            topTypeLabel = QUESTION_TYPE_META.find(m => m.key === key)?.shortLabel || key;
          }
        });

        const matchingSchedules = schedules.filter(
          sch =>
            sch.subjectId === sub.id ||
            String(sch.subjectName || '').trim().toLowerCase() === sub.name.trim().toLowerCase()
        );
        const scheduleStatus: SubjectSummaryRow['scheduleStatus'] = matchingSchedules.some(
          s => s.status === 'active'
        )
          ? 'active'
          : matchingSchedules.some(s => s.status === 'draft')
          ? 'draft'
          : matchingSchedules.length > 0
          ? 'finished'
          : 'none';

        const subKey = sub.name.trim().toLowerCase();
        const isAssigned = assignedMap.has(subKey);
        const assignedClasses = assignedMap.get(subKey) || [];

        return {
          subject: sub,
          isAssigned,
          assignedClasses,
          total,
          readyCount,
          incompleteCount,
          readyPct,
          lotsCount,
          motsCount,
          hotsCount,
          totalPoints,
          topTypeLabel: total > 0 ? `${topTypeLabel} (${maxTypeCount})` : 'Belum ada',
          scheduleStatus,
        };
      })
      .sort((a, b) => {
        if (a.isAssigned !== b.isAssigned) return a.isAssigned ? -1 : 1;
        if (b.total !== a.total) return b.total - a.total;
        return a.subject.name.localeCompare(b.subject.name, 'id');
      });
  }, [subjects, allQuestions, subjectQuestions, schedules, teacher]);

  const subjectLookup = useMemo(() => {
    const map = new Map<string, Subject>();
    subjects.forEach(s => map.set(s.id, s));
    return map;
  }, [subjects]);

  return (
    <section
      aria-label="Dashboard Statistik Status Pengisian Soal"
      className="bg-white rounded-2xl border border-slate-200 overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start space-x-3">
          <div className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 shrink-0">
            <BarChart3 className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Statistik Status Pengisian Soal
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 mt-0.5">
              <span>
                {scope === 'all'
                  ? `Seluruh Mata Pelajaran (${subjects.length} mapel)`
                  : activeSubject
                  ? `${activeSubject.name} (${activeSubject.code})`
                  : 'Mata Pelajaran Aktif'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums font-medium text-slate-800">
                {analytics.total} soal terinput
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-emerald-700 font-medium">
                {analytics.readyCount} siap ujian ({analytics.readyPct}%)
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 text-xs">
            <button
              type="button"
              onClick={() => setScope('subject')}
              className={`px-3 py-1 rounded-md font-semibold transition whitespace-nowrap cursor-pointer ${
                scope === 'subject'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Mapel Aktif
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-3 py-1 rounded-md font-semibold transition whitespace-nowrap cursor-pointer ${
                scope === 'all'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua Mapel
            </button>
          </div>

          <button
            type="button"
            onClick={() => setExpanded(prev => !prev)}
            className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer whitespace-nowrap"
          >
            {expanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                <span>Ringkas</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                <span>Tampilkan Grafik</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-50/40">
        <div className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Total Soal Terinput</span>
            <BookOpen className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {analytics.total}
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            {analytics.totalPoints} total poin · rata-rata {analytics.avgPoints}
          </div>
        </div>

        <div className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Status Siap Ujian</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-700">
              {analytics.readyCount}
            </span>
            <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700">
              ({analytics.readyPct}%)
            </span>
          </div>
          <div className="text-xs text-slate-600">
            Teks, opsi, kunci jawaban &amp; poin valid
          </div>
        </div>

        <div className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Perlu Dilengkapi</span>
            <AlertCircle
              className={`w-4 h-4 ${
                analytics.incompleteCount > 0 ? 'text-amber-600' : 'text-slate-400'
              }`}
            />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold font-mono tabular-nums ${
                  analytics.incompleteCount > 0 ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {analytics.incompleteCount}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-600">
                ({analytics.incompletePct}%)
              </span>
            </div>
            {analytics.incompleteCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setExpanded(true);
                  setShowIncompleteList(prev => !prev);
                }}
                className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer whitespace-nowrap"
              >
                {showIncompleteList ? 'Tutup Daftar' : 'Periksa Soal'}
              </button>
            )}
          </div>
          <div className="text-xs text-slate-600">
            {analytics.incompleteCount === 0
              ? 'Semua soal terinput sudah lengkap'
              : 'Ada kunci, opsi, atau poin belum lengkap'}
          </div>
        </div>

        <div className="p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-600">
            <span>Kelengkapan Materi</span>
            <FileCheck2 className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900">
            {analytics.explanationCount}
            <span className="text-xs font-normal text-slate-500 ml-1.5">
              / {analytics.total} ada pembahasan
            </span>
          </div>
          <div className="text-xs text-slate-600 font-mono tabular-nums">
            {analytics.topicCount} bertopik · {analytics.mediaCount} media/rumus
          </div>
        </div>
      </div>

      {/* Expandable Analytical Body */}
      {expanded && (
        <div className="border-t border-slate-200 p-5 space-y-6">
          {loading && analytics.total === 0 ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-4 w-48 bg-slate-200 rounded" />
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-7 h-56 bg-slate-100 rounded-xl" />
                <div className="lg:col-span-5 h-56 bg-slate-100 rounded-xl" />
              </div>
            </div>
          ) : analytics.total === 0 ? (
            <div className="py-8 px-4 text-center space-y-3 border border-dashed border-slate-300 rounded-xl">
              <p className="text-sm font-semibold text-slate-800">
                Belum ada soal yang diinput untuk ditampilkan statistiknya.
              </p>
              <p className="text-xs text-slate-600 max-w-lg mx-auto">
                Statistik distribusi tipe soal, level kognitif (LOTS/MOTS/HOTS), serta kelengkapan kunci jawaban akan langsung tampil setelah soal mulai diinput.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onOpenCreateQuestion}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold inline-flex items-center space-x-1.5 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Soal Pertama</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenPackageBuilder}
                  className="px-4 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 rounded-lg text-xs font-semibold inline-flex items-center space-x-1.5 transition cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Buat Paket Soal / Import</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Charts Split: Question Types BarChart + Cognitive Level Donut */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left: 6 Question Types Stacked BarChart */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        Distribusi Tipe Soal &amp; Status Kesiapan
                      </h3>
                      <p className="text-xs text-slate-500">
                        Klik tipe soal di bawah untuk menyaring daftar bank soal
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                        <span>Siap Ujian</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs bg-amber-600 inline-block" />
                        <span>Perlu Lengkapi</span>
                      </span>
                    </div>
                  </div>

                  <div className="w-full h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={analytics.typeChartData}
                        margin={{ top: 8, right: 12, left: -18, bottom: 4 }}
                        barSize={26}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          stroke="#e2e8f0"
                        />
                        <XAxis
                          dataKey="shortLabel"
                          stroke="#475569"
                          fontSize={11}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          stroke="#64748b"
                          fontSize={11}
                          tickLine={false}
                        />
                        <Tooltip
                          content={<TypeBarTooltip />}
                          cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                        />
                        <Bar
                          dataKey="ready"
                          stackId="qtype"
                          name="Siap Ujian"
                          fill="#16a34a"
                          radius={[0, 0, 0, 0]}
                          isAnimationActive={false}
                        />
                        <Bar
                          dataKey="incomplete"
                          stackId="qtype"
                          name="Perlu Lengkapi"
                          fill="#d97706"
                          radius={[4, 4, 0, 0]}
                          isAnimationActive={false}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Interactive Type Quick Filter Bar */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {analytics.typeChartData.map(row => {
                      const isActive = selectedTypeFilter === row.typeKey;
                      return (
                        <button
                          key={row.typeKey}
                          type="button"
                          onClick={() =>
                            onSelectTypeFilter(isActive ? 'all' : row.typeKey)
                          }
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border transition cursor-pointer whitespace-nowrap font-mono tabular-nums ${
                            isActive
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {row.shortLabel}: {row.total}
                        </button>
                      );
                    })}
                    {selectedTypeFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => onSelectTypeFilter('all')}
                        className="px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                      >
                        Reset Tipe
                      </button>
                    )}
                  </div>
                </div>

                {/* Right: Cognitive Level Donut + Interactive Level Selectors */}
                <div className="lg:col-span-5 lg:border-l lg:border-slate-200 lg:pl-6 space-y-3">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Sebaran Level Kognitif
                    </h3>
                    <p className="text-xs text-slate-500">
                      Proporsi LOTS, MOTS, dan HOTS pada soal yang diinput
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-4">
                    <div className="relative w-44 h-44 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={analytics.activeLevelSlices}
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={74}
                            paddingAngle={analytics.activeLevelSlices.length > 1 ? 3 : 0}
                            dataKey="count"
                            stroke="none"
                            isAnimationActive={false}
                          >
                            {analytics.activeLevelSlices.map(slice => (
                              <Cell
                                key={slice.key}
                                fill={slice.color}
                                className="cursor-pointer outline-none"
                                onClick={() => {
                                  if (slice.key !== 'UNSET') {
                                    onSelectLevelFilter(
                                      selectedLevelFilter === slice.key ? 'all' : slice.key
                                    );
                                  }
                                }}
                              />
                            ))}
                          </Pie>
                          <Tooltip content={<LevelPieTooltip />} />
                        </PieChart>
                      </ResponsiveContainer>

                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
                          {analytics.total}
                        </span>
                        <span className="text-[11px] text-slate-500 font-medium">
                          Butir Soal
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 w-full space-y-2">
                      {analytics.levelSlices.map(slice => {
                        const isClickable = slice.key !== 'UNSET';
                        const isActive = isClickable && selectedLevelFilter === slice.key;
                        return (
                          <button
                            key={slice.key}
                            type="button"
                            disabled={!isClickable}
                            onClick={() => {
                              if (isClickable) {
                                onSelectLevelFilter(isActive ? 'all' : slice.key);
                              }
                            }}
                            className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 transition ${
                              isClickable ? 'cursor-pointer' : 'cursor-default opacity-80'
                            } ${
                              isActive
                                ? 'bg-indigo-50 border-indigo-400 text-slate-900'
                                : 'bg-slate-50/80 border-slate-200 hover:border-slate-300 text-slate-800'
                            }`}
                          >
                            <div className="flex items-center space-x-2 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-xs shrink-0"
                                style={{ backgroundColor: slice.color }}
                              />
                              <span className="font-semibold truncate">{slice.label}</span>
                            </div>
                            <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                              {slice.count} ({slice.pct}%)
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Actionable Incomplete Questions List (when toggled or when viewing active subject with incomplete items) */}
              {analytics.incompleteItems.length > 0 && showIncompleteList && (
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-900">
                      Daftar Soal Perlu Dilengkapi ({analytics.incompleteItems.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowIncompleteList(false)}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Tutup
                    </button>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="py-2.5 px-3">Mata Pelajaran</th>
                          <th className="py-2.5 px-3">Cuplikan Pertanyaan</th>
                          <th className="py-2.5 px-3">Kekurangan Pengisian</th>
                          <th className="py-2.5 px-3 text-right">Tindakan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {analytics.incompleteItems.slice(0, 12).map(({ question, reasons }) => {
                          const sub = subjectLookup.get(question.subjectId);
                          const plainSnippet =
                            richTextToPlainText(question.questionText || '') || '(Pertanyaan kosong)';
                          return (
                            <tr key={question.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3 font-medium text-slate-800 whitespace-nowrap">
                                {sub ? `${sub.name} (${sub.code})` : question.subjectId}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 max-w-xs truncate">
                                {plainSnippet}
                              </td>
                              <td className="py-2.5 px-3 text-amber-800">
                                {reasons.join(' · ')}
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (question.subjectId !== selectedSubjectId) {
                                      onSelectSubject(question.subjectId);
                                    }
                                    onEditQuestion(question);
                                  }}
                                  className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold transition cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>Lengkapi</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Subject-by-Subject Status Summary Table */}
              {subjectSummaryRows.length > 0 && (
                <div className="border-t border-slate-200 pt-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        Rekap Status Pengisian per Mata Pelajaran
                      </h3>
                      <p className="text-xs text-slate-500">
                        Klik baris mata pelajaran untuk langsung membuka bank soalnya
                      </p>
                    </div>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      {subjectSummaryRows.filter(r => r.total > 0).length} / {subjectSummaryRows.length} mapel memiliki soal
                    </span>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                        <tr>
                          <th className="py-2.5 px-3">Mata Pelajaran</th>
                          <th className="py-2.5 px-3 text-right">Total Soal</th>
                          <th className="py-2.5 px-3">Tipe Dominan</th>
                          <th className="py-2.5 px-3 text-right">LOTS / MOTS / HOTS</th>
                          <th className="py-2.5 px-3">Kesiapan Soal</th>
                          <th className="py-2.5 px-3 text-right">Perlu Lengkapi</th>
                          <th className="py-2.5 px-3 text-right">Total Poin</th>
                          <th className="py-2.5 px-3">Status Jadwal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {subjectSummaryRows.map(row => {
                          const isCurrent = row.subject.id === selectedSubjectId;
                          return (
                            <tr
                              key={row.subject.id}
                              onClick={() => onSelectSubject(row.subject.id)}
                              className={`cursor-pointer transition ${
                                isCurrent ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2.5 px-3">
                                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                                  <span>{row.subject.name}</span>
                                  <span className="text-slate-400 font-mono font-normal">
                                    ({row.subject.code})
                                  </span>
                                </div>
                                {(row.isAssigned || isCurrent) && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {row.isAssigned
                                      ? row.assignedClasses.length > 0
                                        ? `Diampu · ${row.assignedClasses.join(', ')}`
                                        : 'Mapel Diampu'
                                      : 'Sedang Dipilih'}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                                {row.total}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                                {row.topTypeLabel}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {row.lotsCount} / {row.motsCount} / {row.hotsCount}
                              </td>
                              <td className="py-2.5 px-3 min-w-[150px]">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        row.total === 0
                                          ? 'bg-slate-300'
                                          : row.readyPct >= 100
                                          ? 'bg-emerald-600'
                                          : 'bg-amber-500'
                                      }`}
                                      style={{ width: `${Math.min(100, row.readyPct)}%` }}
                                    />
                                  </div>
                                  <span className="font-mono tabular-nums text-slate-800 font-semibold w-11 text-right">
                                    {row.readyPct}%
                                  </span>
                                </div>
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                  row.incompleteCount > 0 ? 'text-amber-700' : 'text-slate-500'
                                }`}
                              >
                                {row.incompleteCount}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                                {row.totalPoints}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {row.scheduleStatus === 'active' ? (
                                  <span className="text-emerald-700 font-semibold">
                                    Jadwal Aktif
                                  </span>
                                ) : row.scheduleStatus === 'draft' ? (
                                  <span className="text-amber-700 font-semibold">
                                    Jadwal Draft
                                  </span>
                                ) : row.scheduleStatus === 'finished' ? (
                                  <span className="text-slate-600 font-medium">
                                    Selesai
                                  </span>
                                ) : (
                                  <span className="text-slate-400">
                                    Belum Dijadwalkan
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
