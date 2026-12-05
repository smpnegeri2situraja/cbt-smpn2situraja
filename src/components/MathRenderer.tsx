import React from 'react';
import { formatRichContentToHtml, renderLatexToHtml } from '../utils/richText.ts';

interface MathRendererProps {
  formula?: string;
  expression?: string;
  displayMode?: boolean;
  className?: string;
}

export const MathRenderer: React.FC<MathRendererProps> = ({
  formula,
  expression,
  displayMode = false,
  className = '',
}) => {
  const content = formula || expression || '';
  if (!content.trim()) return null;

  const html = renderLatexToHtml(content, displayMode);

  return (
    <div
      className={`inline-flex items-center px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-900 shadow-2xs overflow-x-auto ${
        displayMode ? 'w-full justify-center py-3 text-base' : 'text-sm'
      } ${className}`}
      title={`Rumus Matematika (LaTeX): ${content}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

interface RichContentRendererProps {
  content?: string | null;
  inline?: boolean;
  className?: string;
}

export const RichContentRenderer: React.FC<RichContentRendererProps> = ({
  content,
  inline = false,
  className = '',
}) => {
  const html = React.useMemo(() => formatRichContentToHtml(content), [content]);
  if (!html) return null;

  if (inline) {
    return (
      <span
        className={`cbt-rich-content inline-block max-w-full break-words ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <div
      className={`cbt-rich-content max-w-full break-words ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
