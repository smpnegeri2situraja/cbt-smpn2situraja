import React, { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Subscript,
  Superscript,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Quote,
  RemoveFormatting,
  Sigma,
  CornerDownLeft,
  X,
  Check,
  Undo2,
  Redo2,
} from 'lucide-react';
import {
  createEquationSpanHtml,
  hydrateEditorHtml,
  renderLatexToHtml,
  serializeEditorHtml,
} from '../utils/richText.ts';

interface RichTextEditorProps {
  value: string;
  onChange: (nextHtml: string) => void;
  placeholder?: string;
  variant?: 'full' | 'compact';
  minHeightClass?: string;
  className?: string;
}

const QUICK_SYMBOLS: { label: string; title: string }[] = [
  { label: '×', title: 'Kali' },
  { label: '÷', title: 'Bagi' },
  { label: '±', title: 'Plus Minus' },
  { label: '≠', title: 'Tidak Sama Dengan' },
  { label: '≤', title: 'Kurang Dari Sama Dengan' },
  { label: '≥', title: 'Lebih Dari Sama Dengan' },
  { label: '≈', title: 'Mendekati / Kira-kira' },
  { label: '≡', title: 'Kongruen / Identik' },
  { label: '√', title: 'Akar' },
  { label: 'π', title: 'Pi' },
  { label: '°', title: 'Derajat' },
  { label: '∠', title: 'Sudut' },
  { label: '△', title: 'Segitiga' },
  { label: '⊥', title: 'Tegak Lurus' },
  { label: '∥', title: 'Sejajar' },
  { label: '∞', title: 'Tak Hingga' },
  { label: 'α', title: 'Alpha' },
  { label: 'β', title: 'Beta' },
  { label: 'γ', title: 'Gamma' },
  { label: 'θ', title: 'Theta' },
  { label: 'λ', title: 'Lambda' },
  { label: 'μ', title: 'Mikro / Mu' },
  { label: 'Σ', title: 'Sigma' },
  { label: 'Δ', title: 'Delta' },
  { label: 'Ω', title: 'Ohm / Omega' },
  { label: '→', title: 'Panah Kanan / Reaksi' },
  { label: '←', title: 'Panah Kiri' },
  { label: '↔', title: 'Panah Dua Arah' },
  { label: '⇌', title: 'Kesetimbangan Kimia' },
  { label: '²', title: 'Pangkat 2' },
  { label: '³', title: 'Pangkat 3' },
  { label: '½', title: 'Setengah' },
  { label: '¼', title: 'Seperempat' },
  { label: '¾', title: 'Tiga Perempat' },
  { label: '∈', title: 'Elemen Dari' },
  { label: '∉', title: 'Bukan Elemen' },
  { label: '⊂', title: 'Himpunan Bagian' },
  { label: '∪', title: 'Gabungan' },
  { label: '∩', title: 'Irisan' },
  { label: '∅', title: 'Himpunan Kosong' },
  { label: '∴', title: 'Jadi / Oleh Karena Itu' },
];

type EquationCategory = 'dasar' | 'aljabar' | 'geometri' | 'kalkulus' | 'ipa';

const EQUATION_TEMPLATES: Record<
  EquationCategory,
  { label: string; latex: string }[]
> = {
  dasar: [
    { label: 'Pecahan', latex: '\\frac{a}{b}' },
    { label: 'Pecahan Campuran', latex: '2\\frac{3}{4}' },
    { label: 'Akar Kuadrat', latex: '\\sqrt{x}' },
    { label: 'Akar Pangkat n', latex: '\\sqrt[n]{x}' },
    { label: 'Pangkat', latex: 'x^{n}' },
    { label: 'Indeks Bawah', latex: 'x_{1}' },
    { label: 'Persen & Perbandingan', latex: 'a : b = c : d' },
    { label: 'Harga Mutlak', latex: '|x - a| \\leq b' },
  ],
  aljabar: [
    { label: 'Rumus ABC', latex: 'x_{1,2} = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}' },
    { label: 'Persamaan Garis', latex: 'y = mx + c' },
    { label: 'Gradien Dua Titik', latex: 'm = \\frac{y_2 - y_1}{x_2 - x_1}' },
    { label: 'Logaritma', latex: '^{a}\\log b = c' },
    { label: 'Matriks 2x2', latex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}' },
    { label: 'Sistem Persamaan', latex: '\\begin{cases} 2x + y = 7 \\\\ x - y = 2 \\end{cases}' },
    { label: 'Barisan Aritmetika', latex: 'U_n = a + (n - 1)b' },
    { label: 'Deret Geometri', latex: 'S_n = \\frac{a(r^n - 1)}{r - 1}' },
  ],
  geometri: [
    { label: 'Pythagoras', latex: 'c = \\sqrt{a^2 + b^2}' },
    { label: 'Luas Lingkaran', latex: 'L = \\pi r^2' },
    { label: 'Volume Tabung', latex: 'V = \\pi r^2 t' },
    { label: 'Volume Bola', latex: 'V = \\frac{4}{3} \\pi r^3' },
    { label: 'Trigonometri', latex: '\\sin^2\\theta + \\cos^2\\theta = 1' },
    { label: 'Aturan Cosinus', latex: 'c^2 = a^2 + b^2 - 2ab\\cos C' },
    { label: 'Sudut Derajat', latex: '\\angle ABC = 60^{\\circ}' },
    { label: 'Vektor', latex: '|\\vec{v}| = \\sqrt{x^2 + y^2}' },
  ],
  kalkulus: [
    { label: 'Sigma / Jumlah', latex: '\\sum_{i=1}^{n} x_i' },
    { label: 'Rata-rata', latex: '\\bar{x} = \\frac{\\sum f_i x_i}{\\sum f_i}' },
    { label: 'Simpangan Baku', latex: 's = \\sqrt{\\frac{\\sum (x_i - \\bar{x})^2}{n}}' },
    { label: 'Limit', latex: '\\lim_{x \\to a} \\frac{f(x)}{g(x)}' },
    { label: 'Turunan', latex: '\\frac{dy}{dx} = f\'(x)' },
    { label: 'Integral Tentu', latex: '\\int_{a}^{b} f(x)\\,dx' },
    { label: 'Kombinasi', latex: 'C(n, r) = \\frac{n!}{r!(n - r)!}' },
    { label: 'Peluang', latex: 'P(A) = \\frac{n(A)}{n(S)}' },
  ],
  ipa: [
    { label: 'Hukum Newton II', latex: '\\Sigma F = m \\cdot a' },
    { label: 'Energi Kinetik', latex: 'E_k = \\frac{1}{2} m v^2' },
    { label: 'Hukum Ohm', latex: 'I = \\frac{V}{R}' },
    { label: 'Gaya Coulomb', latex: 'F = k \\frac{q_1 q_2}{r^2}' },
    { label: 'Reaksi Kimia', latex: '2H_2 + O_2 \\rightarrow 2H_2O' },
    { label: 'Kesetimbangan', latex: 'N_2 + 3H_2 \\rightleftharpoons 2NH_3' },
    { label: 'pH Larutan', latex: '\\text{pH} = -\\log[H^+]' },
    { label: 'Kalor', latex: 'Q = m \\cdot c \\cdot \\Delta T' },
  ],
};

export const RichTextEditor: React.FC<RichTextEditorProps> = ({
  value,
  onChange,
  placeholder = 'Ketik teks di sini...',
  variant = 'full',
  minHeightClass,
  className = '',
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastSerializedRef = useRef<string>(value || '');
  const savedRangeRef = useRef<Range | null>(null);
  const editingMathNodeRef = useRef<HTMLElement | null>(null);

  const [isFocused, setIsFocused] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const [eqModalOpen, setEqModalOpen] = useState(false);
  const [eqCategory, setEqCategory] = useState<EquationCategory>('dasar');
  const [eqLatex, setEqLatex] = useState('\\frac{a}{b}');
  const [eqDisplayMode, setEqDisplayMode] = useState<'inline' | 'block'>('inline');

  // Synchronize external value updates (reset, load edit question, import, etc.)
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const incoming = value || '';
    if (incoming !== lastSerializedRef.current) {
      el.innerHTML = hydrateEditorHtml(incoming);
      lastSerializedRef.current = incoming;
    }
  }, [value]);

  // Initial mount hydration
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const initial = value || '';
    el.innerHTML = hydrateEditorHtml(initial);
    lastSerializedRef.current = initial;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emitChange = () => {
    const el = editorRef.current;
    if (!el) return;
    const serialized = serializeEditorHtml(el.innerHTML);
    lastSerializedRef.current = serialized;
    onChange(serialized);
  };

  const saveCurrentSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    }
  };

  const restoreOrFocusEnd = () => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (!sel) return;

    if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    } else {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      savedRangeRef.current = range;
    }
  };

  const execCmd = (command: string, commandValue?: string) => {
    restoreOrFocusEnd();
    try {
      document.execCommand(command, false, commandValue);
    } catch {
      // ignore unsupported command
    }
    saveCurrentSelection();
    emitChange();
  };

  const insertHtmlAtCursor = (html: string) => {
    restoreOrFocusEnd();
    try {
      const inserted = document.execCommand('insertHTML', false, html);
      if (!inserted && editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', html);
      }
    } catch {
      if (editorRef.current) {
        editorRef.current.insertAdjacentHTML('beforeend', html);
      }
    }
    saveCurrentSelection();
    emitChange();
  };

  const insertPlainTextAtCursor = (text: string) => {
    restoreOrFocusEnd();
    try {
      document.execCommand('insertText', false, text);
    } catch {
      if (editorRef.current) {
        editorRef.current.appendChild(document.createTextNode(text));
      }
    }
    saveCurrentSelection();
    emitChange();
  };

  const handleOpenEquationModal = (existingNode?: HTMLElement | null) => {
    saveCurrentSelection();
    if (existingNode) {
      editingMathNodeRef.current = existingNode;
      setEqLatex(existingNode.getAttribute('data-latex') || '');
      setEqDisplayMode(existingNode.getAttribute('data-display') === 'block' ? 'block' : 'inline');
    } else {
      editingMathNodeRef.current = null;
      setEqLatex('\\frac{a}{b}');
      setEqDisplayMode('inline');
    }
    setSymbolsOpen(false);
    setEqModalOpen(true);
  };

  const handleConfirmEquation = () => {
    const clean = eqLatex.trim();
    if (!clean) {
      setEqModalOpen(false);
      return;
    }
    const spanHtml = createEquationSpanHtml(clean, eqDisplayMode);

    if (editingMathNodeRef.current && editorRef.current?.contains(editingMathNodeRef.current)) {
      const temp = document.createElement('div');
      temp.innerHTML = spanHtml;
      const replacement = temp.firstElementChild;
      if (replacement) {
        editingMathNodeRef.current.replaceWith(replacement);
        emitChange();
      }
      editingMathNodeRef.current = null;
    } else {
      insertHtmlAtCursor(`${spanHtml}&nbsp;`);
    }
    setEqModalOpen(false);
  };

  const handleSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const mathNode = target?.closest('.cbt-math-node') as HTMLElement | null;
    if (mathNode && editorRef.current?.contains(mathNode)) {
      e.preventDefault();
      handleOpenEquationModal(mathNode);
      return;
    }
    saveCurrentSelection();
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    // Paste as clean text preserving line breaks to prevent messy Word/Google Docs CSS styles
    const text = e.clipboardData?.getData('text/plain');
    if (text !== undefined) {
      e.preventDefault();
      const linesHtml = text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r?\n/g, '<br>');
      insertHtmlAtCursor(linesHtml);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      insertHtmlAtCursor('<br>');
    }
  };

  const isCompact = variant === 'compact';
  const showToolbar = !isCompact || isFocused || symbolsOpen || eqModalOpen;

  const toolbarBtnClass =
    'p-1.5 rounded-lg text-slate-700 hover:bg-indigo-100 hover:text-indigo-800 transition cursor-pointer flex items-center justify-center';

  return (
    <div
      className={`relative rounded-xl border-2 bg-white transition ${
        isFocused ? 'border-indigo-600 ring-2 ring-indigo-100' : 'border-slate-300'
      } ${className}`}
    >
      {/* Formatting Toolbar */}
      <div
        className={`${
          showToolbar ? 'flex' : 'hidden'
        } flex-wrap items-center gap-0.5 px-2 py-1.5 bg-slate-50 border-b border-slate-200 rounded-t-[10px] select-none`}
      >
        {!isCompact && (
          <>
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('undo');
              }}
              className={toolbarBtnClass}
              title="Urungkan (Undo)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('redo');
              }}
              className={toolbarBtnClass}
              title="Ulangi (Redo)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <span className="w-px h-4 bg-slate-300 mx-1" />
          </>
        )}

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('bold');
          }}
          className={toolbarBtnClass}
          title="Tebal / Bold (Ctrl+B)"
        >
          <Bold className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('italic');
          }}
          className={toolbarBtnClass}
          title="Miring / Italic (Ctrl+I)"
        >
          <Italic className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('underline');
          }}
          className={toolbarBtnClass}
          title="Garis Bawah / Underline (Ctrl+U)"
        >
          <Underline className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('strikeThrough');
          }}
          className={toolbarBtnClass}
          title="Coret / Strikethrough"
        >
          <Strikethrough className="w-3.5 h-3.5" />
        </button>

        <span className="w-px h-4 bg-slate-300 mx-0.5" />

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('subscript');
          }}
          className={toolbarBtnClass}
          title="Subskrip (contoh: H₂O)"
        >
          <Subscript className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('superscript');
          }}
          className={toolbarBtnClass}
          title="Superskrip / Pangkat (contoh: x²)"
        >
          <Superscript className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            insertHtmlAtCursor('<br>');
          }}
          className={toolbarBtnClass}
          title="Sisipkan Baris Baru"
        >
          <CornerDownLeft className="w-3.5 h-3.5" />
        </button>

        {!isCompact && (
          <>
            <span className="w-px h-4 bg-slate-300 mx-0.5" />
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('insertUnorderedList');
              }}
              className={toolbarBtnClass}
              title="Daftar Poin (Bullet List)"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('insertOrderedList');
              }}
              className={toolbarBtnClass}
              title="Daftar Bernomor (Numbered List)"
            >
              <ListOrdered className="w-3.5 h-3.5" />
            </button>

            <span className="w-px h-4 bg-slate-300 mx-0.5" />

            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('justifyLeft');
              }}
              className={toolbarBtnClass}
              title="Rata Kiri"
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('justifyCenter');
              }}
              className={toolbarBtnClass}
              title="Rata Tengah"
            >
              <AlignCenter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('justifyRight');
              }}
              className={toolbarBtnClass}
              title="Rata Kanan"
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onMouseDown={e => {
                e.preventDefault();
                execCmd('formatBlock', 'blockquote');
              }}
              className={toolbarBtnClass}
              title="Kutipan / Box Wacana"
            >
              <Quote className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        <span className="w-px h-4 bg-slate-300 mx-0.5" />

        {/* Quick Math & Science Symbols Popover Trigger */}
        <div className="relative">
          <button
            type="button"
            onMouseDown={e => {
              e.preventDefault();
              saveCurrentSelection();
              setSymbolsOpen(v => !v);
            }}
            className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center space-x-1 transition cursor-pointer ${
              symbolsOpen
                ? 'bg-indigo-600 text-white'
                : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
            }`}
            title="Sisipkan Simbol Matematika / IPA"
          >
            <span>Ω</span>
            <span className={isCompact ? 'hidden sm:inline' : ''}>Simbol</span>
          </button>

          {symbolsOpen && (
            <div
              onMouseDown={e => e.preventDefault()}
              className="absolute left-0 top-full mt-1.5 z-40 w-72 bg-white rounded-2xl border-2 border-slate-300 shadow-xl p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-800 pb-1 border-b border-slate-200">
                <span>Pilih Simbol Matematika & IPA</span>
                <button
                  type="button"
                  onClick={() => setSymbolsOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {QUICK_SYMBOLS.map(sym => (
                  <button
                    key={sym.label}
                    type="button"
                    title={sym.title}
                    onMouseDown={e => {
                      e.preventDefault();
                      insertPlainTextAtCursor(sym.label);
                      setSymbolsOpen(false);
                    }}
                    className="h-7 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-600 hover:text-white hover:border-indigo-600 text-slate-900 text-xs font-bold flex items-center justify-center transition cursor-pointer"
                  >
                    {sym.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Equation Builder Button */}
        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            handleOpenEquationModal(null);
          }}
          className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-600 hover:text-white text-indigo-800 border border-indigo-200 text-[11px] font-bold flex items-center space-x-1 transition cursor-pointer"
          title="Sisipkan Rumus Matematika (Equation / LaTeX)"
        >
          <Sigma className="w-3.5 h-3.5" />
          <span>Rumus</span>
        </button>

        <button
          type="button"
          onMouseDown={e => {
            e.preventDefault();
            execCmd('removeFormat');
          }}
          className={toolbarBtnClass}
          title="Hapus Format Teks Terpilih"
        >
          <RemoveFormatting className="w-3.5 h-3.5" />
        </button>

        {isCompact && !isFocused && (
          <span className="ml-auto text-[10px] text-slate-400 pr-1">Klik rumus untuk ubah</span>
        )}
      </div>

      {/* ContentEditable Surface */}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onFocus={() => setIsFocused(true)}
        onBlur={() => {
          saveCurrentSelection();
          emitChange();
          setTimeout(() => {
            setIsFocused(false);
          }, 150);
        }}
        onInput={emitChange}
        onKeyUp={saveCurrentSelection}
        onMouseUp={saveCurrentSelection}
        onClick={handleSurfaceClick}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        className={`cbt-editor-surface cbt-rich-content w-full px-3 py-2 text-slate-900 focus:outline-none leading-relaxed overflow-y-auto ${
          isCompact
            ? `${minHeightClass || 'min-h-[42px]'} max-h-40 text-xs font-medium`
            : `${minHeightClass || 'min-h-[96px]'} max-h-72 text-xs sm:text-sm font-medium`
        }`}
      />

      {!isCompact && (
        <div className="px-3 py-1 bg-slate-50/70 border-t border-slate-100 rounded-b-[10px] flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
          <span>
            Mendukung <b>Bold</b>, <i>Italic</i>, <u>Underline</u>, pangkat/indeks, daftar bernomor, Enter baris baru, dan Equation Matematika.
          </span>
          <span>Klik node rumus biru untuk mengedit kembali</span>
        </div>
      )}

      {/* Compact prompt hint when unfocused */}
      {isCompact && !showToolbar && (
        <div className="px-3 py-0.5 text-[9.5px] text-slate-400 border-t border-slate-100 flex items-center justify-between">
          <span>Klik kolom untuk format Bold / Italic / Underline / Baris Baru / Rumus</span>
        </div>
      )}

      {/* Equation / Rumus Matematika Builder Modal */}
      {eqModalOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onMouseDown={e => e.stopPropagation()}
        >
          <div className="max-w-2xl w-full bg-white rounded-3xl p-5 border-2 border-slate-300 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto text-slate-900">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-black border border-indigo-200">
                  <Sigma className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-bold text-sm text-slate-900">
                    Editor Rumus Matematika & IPA (Equation)
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    Pilih templat rumus di bawah atau ketik kode LaTeX secara langsung
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  editingMathNodeRef.current = null;
                  setEqModalOpen(false);
                }}
                className="w-8 h-8 rounded-xl hover:bg-slate-100 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Category Tabs */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'dasar', label: 'Dasar & Pecahan' },
                  { id: 'aljabar', label: 'Aljabar' },
                  { id: 'geometri', label: 'Geometri & Trigono' },
                  { id: 'kalkulus', label: 'Statistika & Kalkulus' },
                  { id: 'ipa', label: 'Fisika & Kimia' },
                ] as { id: EquationCategory; label: string }[]
              ).map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setEqCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                    eqCategory === cat.id
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Clickable Visual Templates */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {EQUATION_TEMPLATES[eqCategory].map(tpl => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => setEqLatex(tpl.latex)}
                  className="p-2.5 rounded-xl border-2 border-slate-200 hover:border-indigo-500 hover:bg-indigo-50/50 bg-white flex flex-col items-center justify-center gap-1.5 text-center transition cursor-pointer"
                >
                  <div
                    className="text-slate-900 text-xs overflow-x-auto max-w-full"
                    dangerouslySetInnerHTML={{ __html: renderLatexToHtml(tpl.latex, false) }}
                  />
                  <span className="text-[10px] font-bold text-slate-600">{tpl.label}</span>
                </button>
              ))}
            </div>

            {/* LaTeX Code Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800">
                  Kode Rumus (LaTeX):
                </label>
                <div className="flex items-center space-x-2 text-[11px]">
                  <label className="flex items-center space-x-1 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="radio"
                      name="eqDisplayMode"
                      checked={eqDisplayMode === 'inline'}
                      onChange={() => setEqDisplayMode('inline')}
                      className="text-indigo-600"
                    />
                    <span>Sejajar Teks (Inline)</span>
                  </label>
                  <label className="flex items-center space-x-1 cursor-pointer font-semibold text-slate-700">
                    <input
                      type="radio"
                      name="eqDisplayMode"
                      checked={eqDisplayMode === 'block'}
                      onChange={() => setEqDisplayMode('block')}
                      className="text-indigo-600"
                    />
                    <span>Blok Rata Tengah</span>
                  </label>
                </div>
              </div>
              <textarea
                rows={2}
                value={eqLatex}
                onChange={e => setEqLatex(e.target.value)}
                placeholder="Contoh: \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}"
                className="w-full px-3 py-2 rounded-xl border-2 border-slate-300 bg-slate-50 font-mono text-xs font-semibold text-slate-900 focus:outline-none focus:border-indigo-600"
              />
            </div>

            {/* Live KaTeX Preview */}
            <div className="p-4 rounded-2xl bg-slate-50 border-2 border-slate-200 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Pratinjau Hasil Rumus:
              </div>
              <div
                className="min-h-[44px] flex items-center justify-center text-base text-slate-900 overflow-x-auto"
                dangerouslySetInnerHTML={{
                  __html: eqLatex.trim()
                    ? renderLatexToHtml(eqLatex, eqDisplayMode === 'block')
                    : '<span class="text-xs text-slate-400">Ketik rumus untuk melihat pratinjau...</span>',
                }}
              />
            </div>

            <div className="flex space-x-3 pt-1">
              <button
                type="button"
                onClick={() => {
                  editingMathNodeRef.current = null;
                  setEqModalOpen(false);
                }}
                className="flex-1 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-800 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!eqLatex.trim()}
                onClick={handleConfirmEquation}
                className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold transition shadow-xs cursor-pointer flex items-center justify-center space-x-1.5"
              >
                <Check className="w-4 h-4" />
                <span>{editingMathNodeRef.current ? 'Perbarui Rumus' : 'Sisipkan ke Teks'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
