import DOMPurify from 'dompurify';
import katex from 'katex';

const ALLOWED_TAGS = [
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'sub',
  'sup',
  'br',
  'p',
  'div',
  'span',
  'ul',
  'ol',
  'li',
  'blockquote',
  'code',
  'pre',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];

const ALLOWED_ATTR = ['class', 'style', 'data-latex', 'data-display', 'align'];

let purifyHookConfigured = false;
function ensurePurifyHooks() {
  if (purifyHookConfigured || typeof window === 'undefined') return;
  purifyHookConfigured = true;
  DOMPurify.addHook('uponSanitizeAttribute', (_node, data) => {
    if (data.attrName === 'style') {
      // Only permit safe text-align styles
      const match = String(data.attrValue || '').match(/text-align\s*:\s*(left|center|right|justify)/i);
      data.attrValue = match ? `text-align: ${match[1].toLowerCase()}` : '';
      if (!data.attrValue) {
        data.keepAttr = false;
      }
    }
    if (data.attrName === 'class') {
      const classes = String(data.attrValue || '')
        .split(/\s+/)
        .filter(c => c === 'cbt-math' || c === 'cbt-math-node');
      data.attrValue = classes.join(' ');
      if (!data.attrValue) {
        data.keepAttr = false;
      }
    }
  });
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text);
}

export function renderLatexToHtml(latex: string, displayMode = false): string {
  const clean = String(latex || '').trim();
  if (!clean) return '';
  try {
    return katex.renderToString(clean, {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch {
    return `<code class="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-xs">${escapeHtml(clean)}</code>`;
  }
}

export function sanitizeAuthorHtml(rawHtml: string): string {
  const input = String(rawHtml || '');
  if (typeof window === 'undefined' || typeof DOMPurify?.sanitize !== 'function') {
    // Safe fallback when invoked outside browser DOM (e.g. Node unit checks)
    return input
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }
  ensurePurifyHooks();
  return DOMPurify.sanitize(input, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
  });
}

/**
 * Normalizes plain text or HTML from stored question/option strings into safe HTML
 * with KaTeX rendered equations (supports both <span class="cbt-math" data-latex="...">
 * and $...$ / $$...$$ delimiters).
 */
export function formatRichContentToHtml(rawInput: string | undefined | null): string {
  const raw = String(rawInput ?? '');
  if (!raw.trim()) return '';

  // Detect whether input already contains HTML markup tags
  const hasHtmlTag = /<(b|strong|i|em|u|s|strike|sub|sup|br|p|div|span|ul|ol|li|blockquote|code|pre|table|hr)\b[^>]*>/i.test(raw);

  let prepared = raw;
  if (!hasHtmlTag) {
    // Plain text path: escape HTML entities and convert newlines to <br>
    prepared = escapeHtml(raw).replace(/\r?\n/g, '<br>');
  } else {
    // Sanitize authored HTML first (before KaTeX expansion)
    prepared = sanitizeAuthorHtml(raw);
    // Preserve literal newlines only if no block tags or <br> are present
    if (!/<(p|div|br|ul|ol|li|blockquote)\b/i.test(prepared) && /\r?\n/.test(prepared)) {
      prepared = prepared.replace(/\r?\n/g, '<br>');
    }
  }

  // Hydrate <span ... data-latex="...">...</span> math nodes using DOMParser if available
  if (typeof window !== 'undefined' && prepared.includes('data-latex')) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div id="cbt-root">${prepared}</div>`, 'text/html');
      const root = doc.getElementById('cbt-root');
      if (root) {
        const mathNodes = root.querySelectorAll('[data-latex]');
        mathNodes.forEach(node => {
          const latex = node.getAttribute('data-latex') || '';
          const displayMode = node.getAttribute('data-display') === 'block';
          const rendered = renderLatexToHtml(latex, displayMode);
          const wrapper = doc.createElement('span');
          wrapper.className = displayMode ? 'cbt-math-rendered-block' : 'cbt-math-rendered-inline';
          wrapper.innerHTML = rendered;
          node.replaceWith(wrapper);
        });
        prepared = root.innerHTML;
      }
    } catch {
      // Fallback safely if DOMParser fails
    }
  }

  // Also support inline $...$ and block $$...$$ LaTeX delimiters in text nodes / plain strings
  // Protect already-rendered KaTeX spans by only replacing outside HTML tags
  if (prepared.includes('$')) {
    const tokens = prepared.split(/(<[^>]+>)/g);
    let insideKatex = 0;
    prepared = tokens
      .map(tok => {
        if (tok.startsWith('<')) {
          if (/^<span[^>]*class="[^"]*(?:cbt-math-rendered|katex)/i.test(tok)) {
            insideKatex++;
          } else if (tok === '</span>' && insideKatex > 0) {
            insideKatex--;
          }
          return tok;
        }
        if (insideKatex > 0 || !tok.includes('$')) return tok;

        // Replace $$...$$ first, then $...$
        let out = tok.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr) => {
          const decoded = decodeBasicEntities(expr);
          return `<span class="cbt-math-rendered-block">${renderLatexToHtml(decoded, true)}</span>`;
        });
        const ESCAPED_DOLLAR_TOKEN = '\u0000CBT_ESCAPED_DOLLAR\u0000';
        out = out.split('\\$').join(ESCAPED_DOLLAR_TOKEN);
        out = out.replace(/\$([^$\n]+?)\$/g, (_m, expr) => {
          const decoded = decodeBasicEntities(expr);
          return `<span class="cbt-math-rendered-inline">${renderLatexToHtml(decoded, false)}</span>`;
        });
        out = out.split(ESCAPED_DOLLAR_TOKEN).join('$');
        return out;
      })
      .join('');
  }

  return prepared;
}

function decodeBasicEntities(str: string): string {
  return String(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/**
 * Hydrates stored compact HTML (<span class="cbt-math" data-latex="..."></span>)
 * into editor-friendly HTML with KaTeX visuals inside atomic nodes.
 */
export function hydrateEditorHtml(rawInput: string | undefined | null): string {
  const raw = String(rawInput ?? '');
  if (!raw.trim()) return '';
  const hasHtmlTag = /<(b|strong|i|em|u|s|strike|sub|sup|br|p|div|span|ul|ol|li|blockquote|code|pre|table|hr)\b[^>]*>/i.test(raw);
  let html = hasHtmlTag ? sanitizeAuthorHtml(raw) : escapeHtml(raw).replace(/\r?\n/g, '<br>');

  if (typeof window !== 'undefined' && html.includes('data-latex')) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div id="cbt-ed">${html}</div>`, 'text/html');
      const root = doc.getElementById('cbt-ed');
      if (root) {
        root.querySelectorAll('[data-latex]').forEach(node => {
          const latex = node.getAttribute('data-latex') || '';
          const display = node.getAttribute('data-display') === 'block' ? 'block' : 'inline';
          const span = doc.createElement('span');
          span.className = 'cbt-math-node';
          span.setAttribute('contenteditable', 'false');
          span.setAttribute('data-latex', latex);
          span.setAttribute('data-display', display);
          span.setAttribute('title', `Rumus: ${latex} (klik untuk ubah)`);
          span.innerHTML = renderLatexToHtml(latex, display === 'block');
          node.replaceWith(span);
        });
        html = root.innerHTML;
      }
    } catch {
      // ignore
    }
  }
  return html;
}

/**
 * Serializes editor DOM HTML into compact, clean, XSS-safe storage HTML
 * by collapsing KaTeX previews inside .cbt-math-node into tiny <span class="cbt-math" data-latex="...">.
 */
export function serializeEditorHtml(editorInnerHtml: string): string {
  if (!editorInnerHtml) return '';
  if (typeof window === 'undefined') return sanitizeAuthorHtml(editorInnerHtml);

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div id="cbt-ser">${editorInnerHtml}</div>`, 'text/html');
    const root = doc.getElementById('cbt-ser');
    if (root) {
      root.querySelectorAll('[data-latex]').forEach(node => {
        const latex = (node.getAttribute('data-latex') || '').trim();
        const display = node.getAttribute('data-display') === 'block' ? 'block' : 'inline';
        if (!latex) {
          node.remove();
          return;
        }
        const compact = doc.createElement('span');
        compact.className = 'cbt-math';
        compact.setAttribute('data-latex', latex);
        compact.setAttribute('data-display', display);
        compact.textContent = latex;
        node.replaceWith(compact);
      });
      const sanitized = sanitizeAuthorHtml(root.innerHTML).trim();
      // Normalize pure empty paragraphs/breaks to empty string
      const strippedCheck = sanitized
        .replace(/<br\s*\/?>/gi, '')
        .replace(/<\/?(p|div|span)[^>]*>/gi, '')
        .replace(/&nbsp;/gi, '')
        .trim();
      if (!strippedCheck) return '';
      return sanitized;
    }
  } catch {
    // fallback
  }
  return sanitizeAuthorHtml(editorInnerHtml);
}

/**
 * Converts HTML + LaTeX math into clean plain text (e.g. for <select><option>, search, Excel export).
 */
export function richTextToPlainText(rawInput: string | undefined | null): string {
  const raw = String(rawInput ?? '');
  if (!raw) return '';

  const formatLatexReadable = (str: string) =>
    str
      .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1/$2)')
      .replace(/\\sqrt\[([^\]]+)\]\{([^}]+)\}/g, '$1√($2)')
      .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
      .replace(/\\pm/g, '±')
      .replace(/\\times/g, '×')
      .replace(/\\div/g, '÷')
      .replace(/\\cdot/g, '·')
      .replace(/\\pi/g, 'π')
      .replace(/\\alpha/g, 'α')
      .replace(/\\beta/g, 'β')
      .replace(/\\theta/g, 'θ')
      .replace(/\\Delta/g, 'Δ')
      .replace(/\\Omega/g, 'Ω')
      .replace(/\\leq/g, '≤')
      .replace(/\\geq/g, '≥')
      .replace(/\\neq/g, '≠')
      .replace(/\\approx/g, '≈')
      .replace(/\\rightarrow|\\to/g, '→')
      .replace(/\^\\circ/g, '°')
      .replace(/[{}]/g, '')
      .trim();

  if (typeof window !== 'undefined' && /<[a-z]/i.test(raw)) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(`<div id="cbt-txt">${raw}</div>`, 'text/html');
      const root = doc.getElementById('cbt-txt');
      if (root) {
        root.querySelectorAll('[data-latex]').forEach(node => {
          const latex = node.getAttribute('data-latex') || '';
          node.replaceWith(doc.createTextNode(` ${formatLatexReadable(latex)} `));
        });
        root.querySelectorAll('br').forEach(br => br.replaceWith(doc.createTextNode(' ')));
        root.querySelectorAll('p, div, li, blockquote').forEach(el => {
          el.appendChild(doc.createTextNode(' '));
        });
        return (root.textContent || '').replace(/\s+/g, ' ').trim();
      }
    } catch {
      // fallback
    }
  }

  return decodeBasicEntities(
    raw
      .replace(/<span[^>]*data-latex="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi, (_m, expr) => ` ${formatLatexReadable(decodeBasicEntities(expr))} `)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(p|div|li|blockquote)>/gi, ' ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasRichContentText(rawInput: string | undefined | null): boolean {
  const raw = String(rawInput ?? '');
  if (!raw.trim()) return false;
  if (/data-latex="/i.test(raw)) return true;
  return richTextToPlainText(raw).length > 0;
}

export function createEquationSpanHtml(latex: string, displayMode: 'inline' | 'block'): string {
  const clean = latex.trim();
  const rendered = renderLatexToHtml(clean, displayMode === 'block');
  return `<span class="cbt-math-node" contenteditable="false" data-latex="${escapeAttr(clean)}" data-display="${displayMode}" title="Rumus: ${escapeAttr(clean)} (klik untuk ubah)">${rendered}</span>`;
}
