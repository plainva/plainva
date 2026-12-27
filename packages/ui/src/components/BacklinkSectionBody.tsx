import React from "react";

interface BacklinkSectionBodyProps {
  markdown: string;
  truncated?: boolean;
  /** Optional term to highlight subtly inside the section (e.g. active note title). */
  highlight?: string;
}

const INLINE_RE = /(\[\[[^\]|\n[]+(?:\|[^\]\n]+)?\]\]|`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|(?<=^|[\s([{])#[\p{L}\p{N}/_-]+)/gu;

function renderInline(text: string, highlight?: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  INLINE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_RE.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(...highlightText(text.slice(last, m.index), highlight, key));
      key += 10;
    }
    const tok = m[0];
    if (tok.startsWith("[[")) {
      const inner = tok.slice(2, -2);
      const label = inner.includes("|") ? inner.split("|").slice(1).join("|") : inner.split("#")[0];
      const isMatch = highlight && inner.toLowerCase().includes(highlight.toLowerCase());
      nodes.push(
        <span key={`i${key++}`} className={isMatch ? "pv-bl-link is-hit" : "pv-bl-link"}>
          {label}
        </span>,
      );
    } else if (tok.startsWith("`")) {
      nodes.push(<code key={`i${key++}`} className="pv-bl-code">{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("**")) {
      nodes.push(<strong key={`i${key++}`}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("*")) {
      nodes.push(<em key={`i${key++}`}>{tok.slice(1, -1)}</em>);
    } else if (tok.startsWith("#")) {
      nodes.push(<span key={`i${key++}`} className="pv-bl-tag">{tok}</span>);
    } else {
      nodes.push(tok);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    nodes.push(...highlightText(text.slice(last), highlight, key));
  }
  return nodes;
}

function highlightText(text: string, highlight: string | undefined, baseKey: number): React.ReactNode[] {
  if (!highlight || !highlight.trim()) return [text];
  const lower = text.toLowerCase();
  const needle = highlight.toLowerCase();
  const idx = lower.indexOf(needle);
  if (idx === -1) return [text];
  return [
    text.slice(0, idx),
    <mark key={`m${baseKey}`} className="pv-bl-mark">{text.slice(idx, idx + needle.length)}</mark>,
    text.slice(idx + needle.length),
  ];
}

/**
 * Lightweight, zero-overhead Markdown renderer for backlink section previews
 * ("Better Search" style) so large vaults never spin up full CodeMirror/ReactMarkdown
 * instances per backlink occurrence.
 */
export const BacklinkSectionBody: React.FC<BacklinkSectionBodyProps> = ({ markdown, truncated, highlight }) => {
  const lines = markdown.split("\n");
  return (
    <div className="pv-bl-section-body">
      {lines.map((line, i) => {
        const heading = /^(#{1,6})[ \t]+(\S.*)$/.exec(line);
        if (heading) {
          const lvl = heading[1].length;
          return (
            <div key={i} className={`pv-bl-h pv-bl-h${Math.min(lvl, 3)}`}>
              {renderInline(heading[2], highlight)}
            </div>
          );
        }
        const task = /^([ \t]*)(?:[-+*]|\d+[.)])[ \t]+\[([ xX/-])\][ \t]+(\S.*)$/.exec(line);
        if (task) {
          const indent = Math.min(Math.floor(task[1].replace(/\t/g, "  ").length / 2), 6);
          const done = task[2] === "x" || task[2] === "X";
          return (
            <div key={i} className="pv-bl-li" style={{ paddingLeft: `${indent * 14}px` }}>
              <span className={done ? "pv-bl-check is-done" : "pv-bl-check"} aria-hidden="true">
                {done ? "☑" : "☐"}
              </span>
              <span className={done ? "pv-bl-li-text is-done" : "pv-bl-li-text"}>
                {renderInline(task[3], highlight)}
              </span>
            </div>
          );
        }
        const bullet = /^([ \t]*)(?:[-+*]|(\d+[.)]))[ \t]+(\S.*)$/.exec(line);
        if (bullet) {
          const indent = Math.min(Math.floor(bullet[1].replace(/\t/g, "  ").length / 2), 6);
          return (
            <div key={i} className="pv-bl-li" style={{ paddingLeft: `${indent * 14}px` }}>
              <span className="pv-bl-bullet" aria-hidden="true">{bullet[2] ?? "•"}</span>
              <span className="pv-bl-li-text">{renderInline(bullet[3], highlight)}</span>
            </div>
          );
        }
        const quote = /^[ \t]*>\s?(.*)$/.exec(line);
        if (quote) {
          return (
            <div key={i} className="pv-bl-quote">{renderInline(quote[1], highlight)}</div>
          );
        }
        if (line.trim() === "") {
          return <div key={i} className="pv-bl-gap" />;
        }
        return (
          <div key={i} className="pv-bl-p">{renderInline(line, highlight)}</div>
        );
      })}
      {truncated && <div className="pv-bl-truncated">…</div>}
    </div>
  );
};
