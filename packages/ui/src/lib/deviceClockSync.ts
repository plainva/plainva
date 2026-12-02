import i18n from "../i18n";
import { setDeviceClock, type DeviceClock } from "./dateTimeFormat";

/**
 * Keeps the formatter on the device's clock setting (package O2): asks the
 * shell's native reader once at start and again every time the app comes back
 * to the front — the person may have flipped the system's 24-hour switch while
 * Plainva sat in the background. A changed answer re-announces the app
 * language, so every surface that draws through i18next draws again with the
 * new clock; nothing is stored, the system is the only source.
 *
 * `read` never throws into the page: no answer (an old build without the
 * reader, a platform without a setting) keeps the runtime's own guess.
 */
export function installDeviceClockSync(
  read: () => Promise<DeviceClock | null>,
  onFront: (refresh: () => void) => void,
  /** What else carries a formatted time and must be made again (the phone's already scheduled reminders). */
  onChange?: () => void,
): void {
  let asking = false;
  const refresh = () => {
    if (asking) return;
    asking = true;
    read()
      .then((clock) => {
        if (!setDeviceClock(clock)) return;
        void i18n.changeLanguage(i18n.language);
        onChange?.();
      })
      .catch((error: unknown) => console.warn("[clock] the device's hour cycle could not be read", error))
      .finally(() => {
        asking = false;
      });
  };
  refresh();
  onFront(refresh);
}
