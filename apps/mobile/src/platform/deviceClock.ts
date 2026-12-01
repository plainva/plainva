import { App as CapApp } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { installDeviceClockSync, type DeviceClock } from "@plainva/ui";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * The system's 24/12-hour setting for the date/time formatter (package O2).
 * The phone's WebView does not see the switch: Android's WebView derives the
 * hour cycle of `Intl` from the language region whatever "Use 24-hour format"
 * says, so the native side reads it (`DeviceClockPlugin.java`,
 * `DeviceClockPlugin.swift`) — at start, and on every return to the front.
 * In a browser (development, the end-to-end suite) there is no native side and
 * the formatter keeps the runtime's own guess.
 */
interface DeviceClockNative {
  read(): Promise<{ hourCycle?: "h12" | "h23" | null }>;
}

const DeviceClockPlugin = registerPlugin<DeviceClockNative>("DeviceClock");

export function initDeviceClock(): void {
  if (!Capacitor.isNativePlatform()) return;
  installDeviceClockSync(
    async (): Promise<DeviceClock> => ({ hourCycle: (await DeviceClockPlugin.read()).hourCycle ?? null }),
    (refresh) => {
      void CapApp.addListener("appStateChange", ({ isActive }) => {
        if (isActive) refresh();
      });
    },
    // A reminder the system already holds was worded with the old clock.
    () => {
      void loadPart(() => import("../services/reminderScheduler"))
        .then((m) => m.rescheduleReminders())
        .catch((error: unknown) => console.warn("[clock] reminders not rescheduled after a clock change", error));
    },
  );
}
