import { Fragment, useMemo, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { parseInlineMarkdown } from "../lib/inlineMarkdown";
import { renderInlineNodes, type InlineReactHandlers } from "../lib/inlineReact";
import { AiCopyButton } from "./AiCopyButton";
import { parseAnswer, type AnswerBlock, type TableAlign } from "./answerBlocks";

/**
 * An AI answer as the reader sees it (P1a). Untrusted text: blocks and inline
 * nodes become React elements, never HTML; an image is a link that loads
 * nothing; a web address opens only through `onOpenUrl`, which the shell
 * routes through its confirmation. `urlNote` marks an address the model
 * composed itself (plan KI-Harness P4): it is the one that could carry
 * something from the conversation with it.
 */
export interface AiAnswerProps extends InlineReactHandlers {
  text: string;
}

function inline(text: string, key: string, handlers: InlineReactHandlers): ReactNode {
  return <Fragment key={key}>{renderInlineNodes(parseInlineMarkdown(text), key, handlers, "pv-ai-link")}</Fragment>;
}

function lines(text: string, key: string, handlers: InlineReactHandlers): ReactNode[] {
  return text.split("\n").flatMap((line, i) => (i === 0 ? [inline(line, `${key}-${i}`, handlers)] : [<br key={`${key}-br-${i}`} />, inline(line, `${key}-${i}`, handlers)]));
}

/**
 * How large a heading of an answer is drawn (plan KI-Gespräch, package 1): `#` and `##` a step above the text, `###` a
 * little, deeper ones only bold. The answer is part of a conversation, so none is as large as a note's heading.
 */
export function headingSize(level: number): "lg" | "md" | "sm" {
  return level <= 2 ? "lg" : level === 3 ? "md" : "sm";
}

/** The class of a table cell for how its column is aligned: right for numbers, where the table says so. */
const alignClass = (align: TableAlign | undefined) => (align === "right" ? "pv-ai-cell--right" : align === "center" ? "pv-ai-cell--center" : undefined);

function block(b: AnswerBlock, key: string, handlers: InlineReactHandlers, t: TFunction): ReactNode {
  switch (b.kind) {
    case "paragraph":
      return <p key={key}>{lines(b.text, key, handlers)}</p>;
    case "heading":
      // Headings inside an answer stay small: the answer is part of a conversation, not a document.
      return (
        <p key={key} className={`pv-ai-heading pv-ai-heading--${headingSize(b.level)}`} role="heading" aria-level={Math.min(6, b.level + 2)}>
          {inline(b.text, key, handlers)}
        </p>
      );
    case "list": {
      const items = b.items.map((item, i) => (
        <li key={`${key}-${i}`} className={item.depth ? "pv-ai-li--nested" : undefined} data-depth={item.depth || undefined}>
          {item.task ? <span className={`pv-ai-box${item.task === "done" ? " is-done" : ""}`} aria-hidden="true" /> : null}
          {lines(item.text, `${key}-${i}`, handlers)}
        </li>
      ));
      return b.ordered ? (
        <ol key={key} start={b.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case "quote":
      return <blockquote key={key}>{b.blocks.map((inner, i) => block(inner, `${key}-${i}`, handlers, t))}</blockquote>;
    case "code":
      // A head with the language the fence names and Copy (plan KI-Gespräch, package 1); the language is the answer's
      // own word, shown as text.
      return (
        <div key={key} className="pv-ai-codeblock" data-testid="ai-code">
          <div className="pv-ai-codehead">
            {/* The language as the answer named it, and none where it named none — never one made up. */}
            {b.lang && <span className="pv-ai-codelang">{b.lang}</span>}
            <AiCopyButton size="sm" text={() => b.text} label={t("ai.turn.copyCode")} testId="ai-code-copy" />
          </div>
          <pre className="pv-ai-code" data-lang={b.lang || undefined}>
            <code>{b.text}</code>
          </pre>
        </div>
      );
    case "rule":
      return <hr key={key} />;
    case "table":
      return (
        // A highlighted head, columns aligned as the table says, and a foot with the number of rows and Copy as
        // Markdown — the table's own lines, as the answer wrote them (plan KI-Gespräch, package 1).
        <div key={key} className="pv-ai-tableblock" data-testid="ai-table">
          <div className="pv-ai-table">
            <table>
              <thead>
                <tr>
                  {b.header.map((cell, i) => (
                    <th key={i} className={alignClass(b.align[i])}>
                      {inline(cell, `${key}-h${i}`, handlers)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c} className={alignClass(b.align[c])}>
                        {inline(cell, `${key}-${r}-${c}`, handlers)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pv-ai-tablefoot">
            <span>{t("ai.turn.rows", { count: b.rows.length })}</span>
            <AiCopyButton size="sm" text={() => b.source} label={t("ai.turn.copyTable")} testId="ai-table-copy" />
          </div>
        </div>
      );
  }
}

export function AiAnswer({ text, onOpenNote, onOpenUrl, urlNote }: AiAnswerProps) {
  const { t } = useTranslation();
  const blocks = useMemo(() => parseAnswer(text), [text]);
  const handlers = { onOpenNote, onOpenUrl, urlNote };
  return <div className="pv-ai-answer">{blocks.map((b, i) => block(b, `b${i}`, handlers, t))}</div>;
}
