import type { ComponentType, ReactNode } from "react";
import type { ISettingsStore } from "./settings";
import type { ICredentialStore } from "./credentials";
import type { KeychainSlotInput } from "../lib/keychainSlots";
import { setNoteBudget } from "@plainva/core";

/**
 * The bundle of platform capabilities an app shell injects at startup
 * (ADR 0011). Shared code never imports shell APIs; it asks the registry.
 * Grows additively (fetch, folder pickers, …) as extraction proceeds.
 */
export interface PlatformServices {
  /**
   * The note's budget this shell reads with (`setNoteBudget` in core, L14):
   * one value for its index, its editor and its reading view. Without it the
   * core's own, `NOTE_BUDGET` (calibrated on 128 MB), holds: the phone passes
   * none, the desktop `DESKTOP_NOTE_BUDGET`.
   */
  noteBudget?: number;
  /** Loads (or returns) the app-wide settings store. */
  loadSettings(): Promise<ISettingsStore>;
  /** Secret storage for sync credentials. */
  credentials: ICredentialStore;
  /** Opens a URL in the system browser. */
  openExternal(url: string): Promise<void>;
  /**
   * Waits for a pending editor save of `path` to land before shared code
   * rewrites that file. Without it a save queued a second ago overwrites the
   * change immediately after it was written — the shell owns its editor, so
   * only the shell can answer this. Optional: a shell with no editor open (or
   * none at all) simply resolves.
   */
  flushPendingSave?(path: string): Promise<void>;
  /**
   * Names the OS keychain entries this shell writes (P6).
   *
   * Optional, and deliberately so: readable names exist to be READ by a person
   * in Seahorse / Keychain Access / Credential Manager. Android stores its
   * secrets in a Keystore-encrypted preference file and iOS in a keychain that
   * no shipped app browses — a rename there would be pure risk for a benefit
   * nobody can see. A shell that registers nothing keeps the legacy names.
   */
  keychainSlotName?(input: KeychainSlotInput): string;
  /**
   * The running app's version, for the `<producer>/<version>` actors the
   * machine write paths stamp into `generated` (OKF 0.2, plan P3b). Optional:
   * a shell without one — or a test — is stamped as `…/dev` rather than not
   * at all; the stamp's job is to name the process, the version is detail.
   */
  appVersion?(): Promise<string>;
  /**
   * This device's stable id — the one the sync sidebands already use
   * (deletion journal, comment files, settings tiebreak). Shared code names
   * the app's per-device files under `.plainva/` with it (`deviceOwnFiles.ts`:
   * pins of the map, the recently opened notes), so two devices that share a
   * vault folder through a file service never write the same file. Optional
   * only for hosts without a device (tests, tools): those keep the one shared
   * file of older versions.
   */
  deviceId?(): Promise<string>;
  /**
   * Remembers that a shared account was removed on this device, so the next
   * settings-profile import does not bring it back and the deletion travels to
   * the other devices (the shells' `noteAccountRemovedLocally`). Optional: a
   * shell without a settings profile has nothing to remember.
   */
  noteAccountRemoved?(vaultKey: string, kind: "pim" | "mail", localId: string): Promise<void>;
  /**
   * "Remove account" takes this IMAP mailbox out: its password leaves the
   * secrets sync by this act (`retireSecret`), and `remove` takes the mailbox
   * out in the same line as the secrets rounds (the shells'
   * `retireImapSecret`). Optional: a shell without a secrets sync has nothing
   * to tombstone.
   */
  retireMailSecret?(vaultKey: string, mailbox: { host: string; port: number; user: string }, remove: () => Promise<void>): Promise<void>;
  /**
   * Remembers that an account was added (again) on this device: a deletion the
   * profile still carries for its id is revived, here and on the other devices
   * (the shells' `noteAccountAddedLocally`).
   */
  noteAccountAdded?(vaultKey: string, kind: "pim" | "mail", localId: string): Promise<void>;
  /**
   * The shell's bottom sheet, for a small panel that shared code opens — the
   * explanation behind the info button of a setting (`InfoTip`). A shell that
   * registers one (the phone) shows such a panel as a sheet, with the grip,
   * the back-button handling and the layer every other sheet of that shell
   * has; a shell without one (the desktop) shows it as a popover anchored at
   * the button. Shared code learns the shell's presentation here, through the
   * same seam that hands it the shell's storage and browser.
   */
  Sheet?: ComponentType<PlatformSheetProps>;
}

/** What shared code hands the shell's sheet (`PlatformServices.Sheet`). */
export interface PlatformSheetProps {
  /** The sheet's title line. */
  title: string;
  /** Closes the sheet: grip, backdrop, the system back button. */
  onClose(): void;
  testId?: string;
  children: ReactNode;
}

let current: PlatformServices | null = null;

/** Called once by the app shell (desktop: main.tsx) before the first render. */
export function setPlatformServices(services: PlatformServices): void {
  current = services;
  if (services?.noteBudget !== undefined) setNoteBudget(services.noteBudget);
}

export function hasPlatformServices(): boolean {
  return current !== null;
}

export function getPlatformServices(): PlatformServices {
  if (!current) {
    throw new Error(
      "PlatformServices not registered — the app shell must call setPlatformServices() at startup",
    );
  }
  return current;
}

/**
 * Waits for the shell's pending save of `path`, if it has one. Shared write
 * paths call this before rewriting a file so an editor save queued a second
 * ago cannot land on top of the change.
 */
export async function flushPendingSave(path: string): Promise<void> {
  if (!hasPlatformServices()) return;
  await getPlatformServices().flushPendingSave?.(path);
}
