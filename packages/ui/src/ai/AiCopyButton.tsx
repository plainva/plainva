import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { IconButton } from "../components/ui/IconButton";
import { ICON } from "../lib/iconSizes";
import { toast } from "../services/toastStore";

/** How long the check mark stands in for the copy icon after a copy. */
export const COPIED_MS = 1600;

/**
 * Copy as an icon (plan KI-Gespräch, package 1): an answer, a code block, a table. The copy icon turns into a check
 * for a moment — the feedback the mockup asks for, in place of a toast — and a screen reader hears "Copied" once.
 * Only a failure is a toast: the clipboard can refuse, and then nothing changed.
 */
export function AiCopyButton({ text, label, size, testId }: { text: () => string; label: string; size?: "sm" | "md"; testId?: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = () => {
    void navigator.clipboard
      .writeText(text())
      .then(() => {
        setDone(true);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(false), COPIED_MS);
      })
      .catch(() => toast.error(t("connection.clipboardFailed")));
  };
  return (
    <>
      <IconButton size={size} label={done ? t("ai.turn.copied") : label} onClick={copy} className={done ? "pv-ai-copy is-done" : "pv-ai-copy"} data-testid={testId} data-copied={done || undefined}>
        {done ? <Check size={ICON.ui} /> : <Copy size={ICON.ui} />}
      </IconButton>
      <span className="pv-sr-only" role="status">
        {done ? t("ai.turn.copied") : ""}
      </span>
    </>
  );
}
