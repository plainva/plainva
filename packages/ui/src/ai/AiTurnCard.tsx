import type { ReactNode } from "react";
import { cx } from "../components/ui/cx";
import { useDateTimeFormat } from "../hooks/useDateTimeFormat";

/**
 * One turn of a conversation as a card (plan KI-Gespräch, package 1, direction 2 "cards"): a head that names who wrote
 * it and when, then what it says. The one building block of every conversation Plainva draws — the assistant's
 * (`AiConversation`, all five dresses) and an external agent's (`AiAgentView`) —, so a turn never stands in two looks.
 *
 * `voice`: whose turn — the user's (on the accent pair), an answer, or a failure (`role="alert"`). `mark`: an icon
 * before the name. `by`: who answered, after the name. `at`: when the turn was written, where it was kept.
 */
export interface AiTurnCardProps {
  voice: "user" | "answer" | "error";
  name: ReactNode;
  mark?: ReactNode;
  by?: ReactNode;
  at?: string | null;
  live?: boolean;
  testId?: string;
  children?: ReactNode;
}

/** When a turn was written: the time of day, and the day too where it was another day than today. Null without a time. */
export function turnTime(at: string | null | undefined, clock: ReturnType<typeof useDateTimeFormat>, now = new Date()): { label: string; iso: string } | null {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return { label: sameDay ? clock.time(date) : clock.dateTime(date, { date: "dayMonthNumeric" }), iso: at };
}

export function AiTurnCard({ voice, name, mark, by, at, live, testId, children }: AiTurnCardProps) {
  const clock = useDateTimeFormat();
  const time = turnTime(at, clock);
  return (
    <article
      className={cx("pv-ai-card", `pv-ai-card--${voice}`, live && "pv-ai-card--live")}
      data-testid={testId}
      {...(voice === "error" ? { role: "alert" as const } : {})}
      {...(live ? { "aria-live": "polite" as const } : {})}
    >
      <header className="pv-ai-cardhead">
        {mark}
        <span>{name}</span>
        {by !== undefined && (
          <span className="pv-ai-cardby" data-testid="ai-card-by">
            {by}
          </span>
        )}
        {time && (
          <time className="pv-ai-cardtime" dateTime={time.iso}>
            {time.label}
          </time>
        )}
      </header>
      {children}
    </article>
  );
}
