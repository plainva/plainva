import { invoke } from "@tauri-apps/api/core";
import type {
  DeviceCollection,
  DeviceEventDraft,
  DeviceEventHandle,
  DeviceEventRecord,
  DevicePimPort,
  DeviceReminderDraft,
  DeviceReminderRecord,
} from "@plainva/core";

export type DevicePimAuthorization =
  | "notDetermined"
  | "denied"
  | "restricted"
  | "fullAccess"
  | "writeOnly"
  | "unsupported";

export interface DevicePimStatus {
  events: DevicePimAuthorization;
  reminders: DevicePimAuthorization;
}

export function isDevicePimSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  return /mac/i.test(navigator.platform || navigator.userAgent);
}

export function devicePimAuthorization(): Promise<DevicePimStatus> {
  return invoke<DevicePimStatus>("device_pim_authorization_status");
}

export function requestDevicePimAccess(): Promise<DevicePimStatus> {
  return invoke<DevicePimStatus>("device_pim_request_access", {
    events: true,
    reminders: true,
  });
}

export function openDevicePimSettings(): Promise<void> {
  return invoke("device_pim_open_settings").then(() => undefined);
}

export function devicePimPort(): DevicePimPort {
  return {
    supportsReminders: true,
    allDayAt: "local",
    listCollections: async () =>
      (await invoke<{ collections: DeviceCollection[] }>("device_pim_list_collections")).collections ?? [],
    events: async (calendarId, fromTs, toTs) =>
      (await invoke<{ events: DeviceEventRecord[] }>("device_pim_events", { calendarId, fromTs, toTs })).events ?? [],
    event: async (handle: DeviceEventHandle) =>
      (
        await invoke<{ event: DeviceEventRecord | null }>("device_pim_event", {
          id: handle.id,
          occurrenceStartTs: handle.occurrenceStartTs ?? null,
        })
      ).event ?? null,
    createEvent: async (calendarId, draft: DeviceEventDraft) =>
      (await invoke<{ event: DeviceEventRecord }>("device_pim_create_event", { calendarId, draft })).event,
    updateEvent: async (handle: DeviceEventHandle, draft: DeviceEventDraft) =>
      (
        await invoke<{ event: DeviceEventRecord }>("device_pim_update_event", {
          id: handle.id,
          occurrenceStartTs: handle.occurrenceStartTs ?? null,
          draft,
        })
      ).event,
    deleteEvent: async (handle: DeviceEventHandle) => {
      await invoke("device_pim_delete_event", {
        id: handle.id,
        occurrenceStartTs: handle.occurrenceStartTs ?? null,
      });
    },
    reminders: async (listId) =>
      (await invoke<{ reminders: DeviceReminderRecord[] }>("device_pim_reminders", { listId })).reminders ?? [],
    reminder: async (id) =>
      (await invoke<{ reminder: DeviceReminderRecord | null }>("device_pim_reminder", { id })).reminder ?? null,
    createReminder: async (listId, draft: DeviceReminderDraft) =>
      (await invoke<{ reminder: DeviceReminderRecord }>("device_pim_create_reminder", { listId, draft })).reminder,
    updateReminder: async (id, draft: DeviceReminderDraft) =>
      (await invoke<{ reminder: DeviceReminderRecord }>("device_pim_update_reminder", { id, draft })).reminder,
    deleteReminder: async (id) => {
      await invoke("device_pim_delete_reminder", { id });
    },
  };
}
