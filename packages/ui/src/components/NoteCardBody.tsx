import type React from "react";
import type { InlineNode } from "../lib/inlineMarkdown";
import type { NoteCardBlock } from "../lib/noteCardModel";
import type { PlannerTaskLine } from "../lib/taskPlanner";

/**
 * Shared renderer of a parsed note card (plan Pinboard P3, decision E6) —
 * used by the desktop pinboard view and the mobile BaseScreen alike.
 *
 * Interaction model (D6): the CARD is the single click target (opens the
 * note); the only interactive elements inside the body are the task
 * checkboxes. Links render as tinted display text — the tasks-view pattern,
 * no nested interactive elements.
 */

const inlineLinkStyle: React.CSSProperties = { color: "var(--accent-color)" };
const inlineCodeStyle: React.CSSProperties = { background: "var(--code-bg)", borderRadius: "var(--radius-xs)", padding: "0 3px", fontSize: "0.9em" };
const inlineMarkStyle: React.CSSProperties = { background: "var(--highlight-bg)", color: "inherit", borderRadius: "var(--radius-xs)" };

function renderInlineNodes(nodes: InlineNode[], keyPrefix = ""): React.ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${keyPrefix}${i}`;
    switch (n.kind) {
      case "text": return <span key={key}>{n.text}</span>;
      case "br": return <br key={key} />;
      case "code": return <code key={key} style={inlineCodeStyle}>{n.text}</code>;
      case "strong": return <strong key={key}>{renderInlineNodes(n.children, `${key}.`)}</strong>;
      case "em": return <em key={key}>{renderInlineNodes(n.children, `${key}.`)}</em>;
      case "strike": return <del key={key}>{renderInlineNodes(n.children, `${key}.`)}</del>;
      case "strongEm": return <strong key={key}><em>{renderInlineNodes(n.children, `${key}.`)}</em></strong>;
      case "highlight": return <mark key={key} style={inlineMarkStyle}>{renderInlineNodes(n.children, `${key}.`)}</mark>;
      case "wikiLink": return <span key={key} className="pv-wiki-link">{n.display}</span>;
      case "link": return <span key={key} style={inlineLinkStyle}>{n.label}</span>;
      case "url": return <span key={key} style={inlineLinkStyle}>{n.href}</span>;
      default: return null;
    }
  });
}

export interface NoteCardBodyProps {
  blocks: NoteCardBlock[];
  /** Toggle this task — named by its place AND its line's text, so the tick
   * finds its line in the note as it is when it is written (`noteTaskTick`),
   * never by a place an older state of the note had (Sammelplan § 3.87 Nr. 4);
   * absent = read-only checkboxes. */
  onToggleTask?: (task: PlannerTaskLine, checked: boolean) => void;
  /** Shell-specific image rendering (blob loading differs per shell). */
  renderImage?: (target: string, alt: string) => React.ReactNode;
  /** Shell-specific sound rendering - the same split, for the same reason (X3). */
  renderAudio?: (target: string, alt: string) => React.ReactNode;
  /** Localized placeholder labels (i18n lives in the shells). */
  labels: { table: string; math: string; embed: string };
}

const blockText: React.CSSProperties = { margin: 0, fontSize: "var(--text-sm)", lineHeight: 1.45, overflowWrap: "anywhere" };

/*
 * Right-to-left text (issue 111, plan Teil R, R4): every text block of a
 * card is a paragraph of its own and runs the way its first strong character
 * says (`dir="auto"` - a card shows rendered text, no Markdown syntax is left
 * to mislead the browser). Indents, gaps and the quote bar sit on the
 * block's start side, so a right-to-left task keeps its box on the right.
 */
const placeholderStyle: React.CSSProperties = {
  display: "inline-block",
  fontSize: "var(--text-xs)",
  color: "var(--text-muted)",
  background: "var(--bg-secondary)",
  border: "1px solid var(--border-color)",
  borderRadius: "var(--radius-pill)",
  padding: "1px 8px",
};

export function NoteCardBody({ blocks, onToggleTask, renderImage, renderAudio, labels }: NoteCardBodyProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {blocks.map((b, i) => {
        const key = `b${i}`;
        switch (b.kind) {
          case "heading": {
            const size = b.depth === 1 ? "1.02rem" : b.depth === 2 ? "0.95rem" : "0.88rem";
            return <div key={key} dir="auto" style={{ ...blockText, fontWeight: 600, fontSize: size }}>{renderInlineNodes(b.inline)}</div>;
          }
          case "para":
            return <p key={key} dir="auto" style={blockText}>{renderInlineNodes(b.inline)}</p>;
          case "task":
            return (
              <div key={key} dir="auto" style={{ ...blockText, display: "flex", alignItems: "flex-start", gap: 6, paddingInlineStart: b.indent * 14 }}>
                <input
                  type="checkbox"
                  checked={b.closed}
                  disabled={!onToggleTask || b.ordinal === null}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const ordinal = b.ordinal;
                    if (ordinal !== null) onToggleTask?.({ ordinal, text: b.text }, e.currentTarget.checked);
                  }}
                  style={{ marginTop: 3, flexShrink: 0, accentColor: "var(--accent-color)", cursor: onToggleTask && b.ordinal !== null ? "pointer" : "default" }}
                  aria-label={undefined}
                />
                <span style={b.closed ? { textDecoration: "line-through", color: "var(--text-muted)" } : undefined}>
                  {renderInlineNodes(b.inline)}
                </span>
              </div>
            );
          case "bullet":
            return (
              <div key={key} dir="auto" style={{ ...blockText, display: "flex", alignItems: "flex-start", gap: 6, paddingInlineStart: b.indent * 14 }}>
                <span aria-hidden="true" style={{ color: "var(--text-muted)", flexShrink: 0 }}>{b.ordered ? "·" : "•"}</span>
                <span>{renderInlineNodes(b.inline)}</span>
              </div>
            );
          case "quote":
            return (
              <div key={key} dir="auto" style={{ ...blockText, borderInlineStart: "2px solid var(--border-color)", paddingInlineStart: 8, color: "var(--text-muted)" }}>
                {renderInlineNodes(b.inline)}
              </div>
            );
          case "image":
            return (
              <div key={key}>
                {renderImage
                  ? renderImage(b.target, b.alt)
                  : <span style={{ ...placeholderStyle }}>{b.alt || b.target}</span>}
              </div>
            );
          case "audio":
            return (
              <div key={key}>
                {renderAudio
                  ? renderAudio(b.target, b.alt)
                  : <span style={{ ...placeholderStyle }}>{b.alt || b.target}</span>}
              </div>
            );
          case "hr":
            return <hr key={key} style={{ border: "none", borderTop: "1px solid var(--border-color)", margin: "2px 0" }} />;
          case "code":
            return (
              <pre key={key} style={{ margin: 0, padding: "4px 6px", background: "var(--code-bg)", borderRadius: "var(--radius-xs)", fontSize: "var(--text-xs)", overflow: "hidden" }}>
                {b.lines.join("\n")}{b.truncated ? "\n…" : ""}
              </pre>
            );
          case "placeholder":
            return <span key={key} style={placeholderStyle}>{labels[b.label]}</span>;
          default:
            return null;
        }
      })}
    </div>
  );
}
