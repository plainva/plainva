import { useTranslation } from "react-i18next";
import { Banner } from "../components/ui/Banner";
import type { MailMessage } from "./types";

/**
 * The reader's notice that a message was not read in full (`MailMessage.headLimit`): the desktop's parser stopped at a
 * header limit, so the date or files may be missing and the text may be shown wrong. Nothing where the flag is absent.
 * Both readers draw it from here, so it reads alike wherever the flag is set (parity catalog `mail-header-limits`).
 */
export function MailHeadLimitNotice({ message, rounded }: { message: Pick<MailMessage, "headLimit">; rounded?: boolean }) {
  const { t } = useTranslation();
  if (!message.headLimit) return null;
  return (
    <Banner kind="warning" rounded={rounded} testId="mail-head-limit">
      {t("mail.headLimit")}
    </Banner>
  );
}
