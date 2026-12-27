import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AreaBoundary, defaultCloudFolderName } from "@plainva/ui";
import { CloudFolderPickerSheet } from "./CloudFolderPickerSheet";
import {
  cancelConnect,
  createPendingConnectFolder,
  finishConnect,
  getPendingConnect,
  getPendingConnectRun,
  listPendingConnectFolders,
} from "../services/oauthService";

/**
 * The folder pick of a connection that waits for its folder (#10): the OAuth
 * redirect (or a restored flow) fires `plainva-oauth-choose-folder` once it
 * holds a token; the sheet browses the cloud folders, and `finishConnect`
 * binds the chosen one.
 *
 * Mounted per connection (`getPendingConnectRun`, review of 2026-12-21): the
 * listers read the waiting connection when they are called, so a second
 * sign-in returning while the sheet was open left the first account's folders
 * on screen, and the pick went to the second. Now a new run mounts a new
 * sheet, which lists the account it binds.
 */
export function PendingConnectFolderPick() {
  const { t } = useTranslation();
  const [run, setRun] = useState<number | null>(null);
  useEffect(() => {
    const onChoose = () => setRun(getPendingConnectRun());
    window.addEventListener("plainva-oauth-choose-folder", onChoose);
    return () => window.removeEventListener("plainva-oauth-choose-folder", onChoose);
  }, []);
  if (run === null) return null;
  const close = () => {
    setRun(null);
    cancelConnect();
  };
  return (
    <AreaBoundary key={run} area="sheet:cloudFolder" size="dialog" exit={{ label: t("common.close"), onExit: close }}>
      <CloudFolderPickerSheet
        title={t("mobile.syncFolder")}
        listFolders={listPendingConnectFolders}
        // An OAuth connection is Drive, OneDrive or Dropbox: its root binds
        // the default folder, named on the button (review of 2026-12-24, F-1).
        rootDefault={defaultCloudFolderName(getPendingConnect()?.provider ?? "")}
        createFolder={createPendingConnectFolder}
        onPick={(folder) => {
          setRun(null);
          // A newer connection may wait already, its sheet not yet drawn
          // (the key store is written before the event): this sheet listed
          // the older one and binds nothing to the newer.
          if (getPendingConnectRun() !== run) return;
          void finishConnect(folder);
        }}
        onClose={close}
      />
    </AreaBoundary>
  );
}
