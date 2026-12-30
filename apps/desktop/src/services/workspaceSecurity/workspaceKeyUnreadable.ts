import { isUnreadableSecret } from "@plainva/ui";
import { WORKSPACE_KEY_BUNDLE_MISSING } from "./workspaceClosed";
import type { WorkspaceRuntimeAccess, WorkspaceSecurityPublicStatus } from "./workspaceKeychain";

/**
 * A key bundle nobody could read is neither missing nor locked (finding
 * 2026-12-28): `VaultContext` asks here at a vault open, so the answer has a
 * test of its own (review of 2026-12-29, M9).
 */
export async function readWorkspaceAccess(
  read: () => Promise<WorkspaceRuntimeAccess>,
): Promise<{ access: WorkspaceRuntimeAccess | null; unreadable: boolean }> {
  try {
    return { access: await read(), unreadable: false };
  } catch (error) {
    if (!isUnreadableSecret(error)) throw error;
    return { access: null, unreadable: true };
  }
}

/**
 * What a vault open does with a workspace it has no runtime for: the status
 * to save (none where the bundle could not be read: it stays as it was) and
 * the sentence the sync line shows.
 */
export function workspaceWithoutRuntime(
  status: WorkspaceSecurityPublicStatus,
  access: WorkspaceRuntimeAccess | null,
  unreadable: boolean,
): { save: WorkspaceSecurityPublicStatus | null; resolved: WorkspaceSecurityPublicStatus; messageKey: string } {
  if (unreadable) return { save: null, resolved: status, messageKey: "settings.storedAccessFailed" };
  // A locked workspace can be opened with what is on this device; a missing key
  // bundle cannot (finding 2026-08-25, B6).
  const missing = access?.state === "absent";
  const next: WorkspaceSecurityPublicStatus = missing
    ? { ...status, phase: "error", lastError: WORKSPACE_KEY_BUNDLE_MISSING }
    : { ...status, phase: "locked" };
  return { save: next, resolved: next, messageKey: missing ? "workspaceSecurity.keyBundleMissingMessage" : "workspaceSecurity.lockedMessage" };
}
