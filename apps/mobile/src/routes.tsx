import type { ReactNode } from "react";
import { isBaseConfigPath, resolveOpenAction, rememberSearchSession, taskViewStore, toast, type SettingsSearchHit } from "@plainva/ui";
import { loadPart } from "@plainva/ui/partLoad";
import i18n from "@plainva/ui/i18n";
import { COMMAND_PREFIX } from "./lib/searchMode";
import { connectDevicePimAccount } from "./services/pim/pimService";
import { devicePermissionKey } from "./services/pim/devicePermission";
import { parseCalendarFocus } from "./services/calendarFocus";
import type { MobileVault } from "./services/vaultService";
import { popTop, type NavEntry, type NavKind, type NavState, type TabScreenId } from "./navigation";
import type { AppCommand, AreaOrder } from "@plainva/ui";
import { serializePinboardEntryRef } from "./screens/base/pinboardEntryRef";
import { BrowseScreen } from "./screens/BrowseScreen";
import { NavigatorScreen } from "./screens/NavigatorScreen";
import { ensureCardRecord } from "./services/accountPageFacts";
import { NoteScreen } from "./screens/NoteScreen";
import { requestSkillReview, openAiNoteTarget } from "./services/ai/mobileAiPorts";
import type { SecurityWizardFlow } from "./screens/SecurityWizardScreen";
import { draftPath, mailRefPath, openedRow, parseDraft, parseMailRef } from "./screens/mail/mailNavRefs";
import { rememberMailPlace } from "./services/mail/mailPlace";
import { startConnectQueue } from "./services/connectQueue";
import { reconnectVault } from "./services/oauthService";
import { startAccountService } from "./services/cloudAccountConnections";
import { loadAccountCards } from "./services/cloudAccountCards";
import type { CloudServiceId } from "@plainva/ui";
import { deferredPart } from "./lib/deferredParts";
import { errorText } from "@plainva/ui";

// Every screen but the start (the navigator), a note and a folder's list loads when it is first opened (performance
// plan L5): from the app's own bundle, inside the screen's area (`AdaptiveLayout`), which shows a failed load.
const BaseScreen = deferredPart(() => import("./screens/base/BaseScreen").then((m) => m.BaseScreen));
const PinboardEntryScreen = deferredPart(() => import("./screens/base/PinboardEntryScreen").then((m) => m.PinboardEntryScreen));
const BookmarksScreen = deferredPart(() => import("./BookmarksScreen").then((m) => m.BookmarksScreen), { prefetch: true });
const RecentScreen = deferredPart(() => import("./screens/RecentScreen").then((m) => m.RecentScreen), { prefetch: true });
const AddVaultScreen = deferredPart(() => import("./AddVaultScreen").then((m) => m.AddVaultScreen));
const AppearanceScreen = deferredPart(() => import("./screens/AppearanceScreen").then((m) => m.AppearanceScreen));
const CustomThemeScreen = deferredPart(() => import("./screens/CustomThemeScreen").then((m) => m.CustomThemeScreen));
const CleanupScreen = deferredPart(() => import("./screens/CleanupScreen").then((m) => m.CleanupScreen));
const SyncChainScreen = deferredPart(() => import("./screens/SyncChainScreen").then((m) => m.SyncChainScreen));
const SyncDiagnosticsScreen = deferredPart(() => import("./screens/SyncDiagnosticsScreen").then((m) => m.SyncDiagnosticsScreen));
const CloudAccountDetailScreen = deferredPart(() => import("./screens/CloudAccountDetailScreen").then((m) => m.CloudAccountDetailScreen));
const AccountServiceScreen = deferredPart(() => import("./screens/AccountServiceScreen").then((m) => m.AccountServiceScreen));
const CloudAccountsScreen = deferredPart(() => import("./screens/CloudAccountsScreen").then((m) => m.CloudAccountsScreen));
const CloudConnectScreen = deferredPart(() => import("./screens/CloudConnectScreen").then((m) => m.CloudConnectScreen));
const DatabasesScreen = deferredPart(() => import("./screens/DatabasesScreen").then((m) => m.DatabasesScreen), { prefetch: true });
const GraphScreen = deferredPart(() => import("./screens/GraphScreen").then((m) => m.GraphScreen), { prefetch: true });
const MailRuleScreen = deferredPart(() => import("./screens/MailRuleScreen").then((m) => m.MailRuleScreen));
const MailAccountsScreen = deferredPart(() => import("./screens/MailAccountsScreen").then((m) => m.MailAccountsScreen));
const MailComposeScreen = deferredPart(() => import("./screens/MailComposeScreen").then((m) => m.MailComposeScreen));
const MailListScreen = deferredPart(() => import("./screens/MailListScreen").then((m) => m.MailListScreen));
const MailMessageScreen = deferredPart(() => import("./screens/MailMessageScreen").then((m) => m.MailMessageScreen));
const NavBarScreen = deferredPart(() => import("./screens/NavBarScreen").then((m) => m.NavBarScreen));
const BehaviorAreaScreen = deferredPart(() => import("./screens/BehaviorAreaScreen").then((m) => m.BehaviorAreaScreen));
const MaintenanceAreaScreen = deferredPart(() => import("./screens/MaintenanceAreaScreen").then((m) => m.MaintenanceAreaScreen));
const OverviewsScreen = deferredPart(() => import("./screens/OverviewsScreen").then((m) => m.OverviewsScreen));
const ImportWizardScreen = deferredPart(() => import("./screens/ImportWizardScreen").then((m) => m.ImportWizardScreen));
const OkfConversionScreen = deferredPart(() => import("./screens/OkfConversionScreen").then((m) => m.OkfConversionScreen));
const OkfMigrationScreen = deferredPart(() => import("./screens/OkfMigrationScreen").then((m) => m.OkfMigrationScreen));
const ImageViewerScreen = deferredPart(() => import("./screens/ImageViewerScreen").then((m) => m.ImageViewerScreen));
const PimAccountsScreen = deferredPart(() => import("./screens/PimAccountsScreen").then((m) => m.PimAccountsScreen));
const PimCalendarScreen = deferredPart(() => import("./screens/PimCalendarScreen").then((m) => m.PimCalendarScreen), { prefetch: true });
const FindReplaceScreen = deferredPart(() => import("./screens/FindReplaceScreen").then((m) => m.FindReplaceScreen));
const SearchScreen = deferredPart(() => import("./screens/SearchScreen").then((m) => m.SearchScreen));
const SettingsScreen = deferredPart(() => import("./SettingsScreen").then((m) => m.SettingsScreen));
const TagsScreen = deferredPart(() => import("./TagsScreen").then((m) => m.TagsScreen), { prefetch: true });
const CommentsScreen = deferredPart(() => import("./screens/CommentsScreen").then((m) => m.CommentsScreen), { prefetch: true });
const JournalScreen = deferredPart(() => import("./screens/JournalScreen").then((m) => m.JournalScreen), { prefetch: true });
const AiScreen = deferredPart(() => import("./screens/AiScreen").then((m) => m.AiScreen));
const AiHistoryScreen = deferredPart(() => import("./screens/AiHistoryScreen").then((m) => m.AiHistoryScreen));
const AiPolicyScreen = deferredPart(() => import("./screens/AiPolicyScreen").then((m) => m.AiPolicyScreen));
const AiSettingsScreen = deferredPart(() => import("./screens/AiSettingsScreen").then((m) => m.AiSettingsScreen));
const TasksScreen = deferredPart(() => import("./screens/TasksScreen").then((m) => m.TasksScreen), { prefetch: true });
const TodayScreen = deferredPart(() => import("./screens/TodayScreen").then((m) => m.TodayScreen), { prefetch: true });
const VaultDetailScreen = deferredPart(() => import("./VaultDetailScreen").then((m) => m.VaultDetailScreen));
const VaultSyncScreen = deferredPart(() => import("./VaultDetailScreen").then((m) => m.VaultSyncScreen));
const VaultsScreen = deferredPart(() => import("./screens/VaultsScreen").then((m) => m.VaultsScreen));
const AboutAreaScreen = deferredPart(() => import("./screens/SettingsAreaScreens").then((m) => m.AboutAreaScreen));
const BackupAreaScreen = deferredPart(() => import("./screens/SettingsAreaScreens").then((m) => m.BackupAreaScreen));
const ContentAreaScreen = deferredPart(() => import("./screens/SettingsAreaScreens").then((m) => m.ContentAreaScreen));
const EditorAreaScreen = deferredPart(() => import("./screens/SettingsAreaScreens").then((m) => m.EditorAreaScreen));
const JournalAreaScreen = deferredPart(() => import("./screens/JournalAreaScreen").then((m) => m.JournalAreaScreen));
const SecurityAreaScreen = deferredPart(() => import("./screens/SecurityAreaScreen").then((m) => m.SecurityAreaScreen));
const SecurityWizardScreen = deferredPart(() => import("./screens/SecurityWizardScreen").then((m) => m.SecurityWizardScreen));

/** Which screen signs a service in. One place, so the queue and the router agree. */
export function screenForService(service: CloudServiceId): NavKind {
  return service === "files" ? "sync" : service === "calendar" ? "pimaccounts" : "mailaccounts";
}

/**
 * The route table (redesign P2 / S8).
 *
 * This was a 210-line chain of nested ternaries in App.tsx — 25 `top.kind`
 * tests followed by 9 `activeTab` tests, ending in a fallback. Two things were
 * wrong with that shape, and only one of them was length:
 *
 *  - Nothing forced a branch to EXIST. The tasks tab had none, so it fell
 *    through to the databases branch and the Aufgaben tab showed the database
 *    list under the title "Aufgaben" (P0 defect, fixed in S1). A test caught it
 *    after the fact; the shape could not.
 *  - A route's props sat 200 lines from the route's name, and both grew.
 *
 * Both tables below are exhaustive `Record`s over their union, so a new
 * NavKind or a tenth tab area does not compile until it has a screen. The
 * fallthrough is gone as a possibility, not merely as a bug.
 *
 * Everything a screen needs arrives in ONE context object. That is deliberate:
 * the alternative — threading fifteen props through a render helper — is the
 * same chain with extra steps.
 */

/** What the shell hands to a route. Screens stay unaware of the shell. */
export interface RouteContext {
  vault: MobileVault;
  vaultName: string;
  /** Index generation; screens re-query when it changes. */
  bump: number;
  push: (entry: NavEntry) => void;
  pop: () => void;
  /** The exit a screen takes itself once its work is sent or saved. Unlike
   *  `pop` it does not ask about unsaved input — there is none left to lose.
   *  It names the screen that leaves: see `NavActions.done`. */
  done: (entry: NavEntry) => void;
  /** Forward step that drops the current screen. Never `pop()` then `push()` —
   *  `pop` is asynchronous (it asks about unsaved input first), so the push
   *  would run before it and the late pop would close the new screen (#47). */
  replace: (entry: NavEntry) => void;
  setNav: (fn: (state: NavState) => NavState) => void;
  openNote: (path: string) => void;
  openBase: (path: string, configOpen?: boolean) => void;
  /** An image opens in the viewer; every other attachment goes to the OS (S42). */
  openAttachment: (path: string, isImage: boolean) => void;
  openDaily: (iso: string) => void;
  createVaultFlow: () => void;
  quickNewDatabase: () => void;
  /** Creates a note in the folder on screen — the empty state's one action. */
  captureNote: () => void;
  /** Opens the capture sheet on its journal kind (plan Journal, J4); the text is what a kind switch brought along. */
  captureJournal: (text?: string) => void;
  /** What this shell can do — the shared registry with mobile deps (S15). */
  commands: AppCommand[];
  /** The navigation bar's arrangement — the shared bar model's fifth bar (S10). */
  barLayout: AreaOrder;
  onBarLayout: (next: AreaOrder) => void;
}

/** A pushed screen: it owns the surface and shows a back affordance. */
type PushedRoute = (entry: NavEntry, ctx: RouteContext) => ReactNode;
/** A tab root: same screen, no back affordance — the tab bar is the way out. */
type TabRoute = (ctx: RouteContext) => ReactNode;

/** Rewrites the top entry's path in place — a rename keeps its stack slot. */
function retargetTop(setNav: RouteContext["setNav"], newPath: string): void {
  setNav((st) => {
    if (st.overlay.length > 0) {
      const next = [...st.overlay];
      next[next.length - 1] = { ...next[next.length - 1], path: newPath };
      return { ...st, overlay: next };
    }
    const stack = st.stacks[st.activeTab];
    if (stack.length === 0) return st;
    const next = [...stack];
    next[next.length - 1] = { ...next[next.length - 1], path: newPath };
    return { ...st, stacks: { ...st.stacks, [st.activeTab]: next } };
  });
}

/** Settings area ids that have a screen of their own rather than a sub-page. */
/** The screen a settings area opens (the overview's rows and the search share it). */
function settingsAreaEntry(id: string, c: RouteContext): NavEntry {
  switch (id) {
    case "appearance": return { kind: "appearance", path: "" };
    case "cloudAccounts": return { kind: "cloudaccounts", path: "" };
    case "sync": return { kind: "vaultsync", path: c.vault.vaultId };
    case "pim": return { kind: "pimaccounts", path: "" };
    case "mail": return { kind: "mailaccounts", path: "" };
    default: return { kind: "settingsArea", path: id };
  }
}

/**
 * A settings search hit (settings plan 2026-10-29, § 4.3): the screen of its
 * page - or of the sub-page it sits on - then the row, scrolled to and lit up.
 * A row of an account's page goes to the account that carries the service.
 */
async function openSettingsHit(hit: SettingsSearchHit, c: RouteContext): Promise<void> {
  let entry: NavEntry;
  const sub = hit.sub;
  if (hit.area === "appearance" && sub === "customTheme") entry = { kind: "customtheme", path: "" };
  else if (hit.area === "sync" && sub === "syncChain") entry = { kind: "syncchain", path: c.vault.vaultId };
  else if (hit.area === "sync" && sub === "syncDiagnostics") entry = { kind: "syncdiag", path: c.vault.vaultId };
  else if (hit.area === "vaultDetails") entry = { kind: "vault", path: c.vault.vaultId };
  else if (hit.area === "security" && sub) entry = { kind: "settingsArea", path: `security/${sub}` };
  else if (hit.area === "cloudAccounts" && sub) {
    const service = sub.startsWith("service:") ? (sub.slice("service:".length) as CloudServiceId) : undefined;
    const { cards } = await loadAccountCards().catch(() => ({ cards: [] as Awaited<ReturnType<typeof loadAccountCards>>["cards"] }));
    const card = cards.find((candidate) => !service || candidate.services.includes(service));
    entry = !card ? { kind: "cloudaccounts", path: "" } : service ? { kind: "accountservice", path: `${service}:${card.key}` } : { kind: "cloudaccount", path: card.key };
  } else entry = settingsAreaEntry(hit.area, c);
  c.push(entry);
  if (hit.kind !== "page") {
    // The settings search and its index (about 100 KB) load with the search, not with the start (package B1b). The
    // highlight of the row is a drawing: if the module cannot load, the page the hit named is open all the same.
    try {
      const revealSetting = await loadPart(async () => {
        const { revealSetting } = await import("@plainva/ui");
        return revealSetting;
      });
      void revealSetting(() => document, { title: hit.kind === "row" ? hit.title : undefined, cardText: hit.cardText });
    } catch {
      // the page is open; only the highlight is missing
    }
  }
}

function settingsAreaScreen(path: string, ctx: RouteContext): ReactNode {
  // "security/access": an area and the part of it a search hit opens.
  const [id, sub] = path.split("/");
  switch (id) {
    case "editor": return <EditorAreaScreen onBack={ctx.pop} />;
    case "content": return <ContentAreaScreen onBack={ctx.pop} vault={ctx.vault} />;
    case "journal": return <JournalAreaScreen onBack={ctx.pop} vault={ctx.vault} />;
    case "backup": return <BackupAreaScreen onBack={ctx.pop} vault={ctx.vault} />;
    case "behavior": return <BehaviorAreaScreen onBack={ctx.pop} />;
    case "maintenance": return <MaintenanceAreaScreen onBack={ctx.pop} onConvertOkf={() => ctx.push({ kind: "okfconversion", path: "" })} onMigrateOkf={() => ctx.push({ kind: "okfmigration", path: "" })} onImport={() => ctx.push({ kind: "importwizard", path: "" })} onOverviews={() => ctx.push({ kind: "overviews", path: "" })} vault={ctx.vault} />;
    // "Bars & areas" IS the navigation bar on a phone — the fifth bar of the
    // shared layout model. It gets the catalog's area rather than a second,
    // mobile-only settings row (S39).
    case "bars": return <NavBarScreen onBack={ctx.pop} onChange={ctx.onBarLayout} value={ctx.barLayout} />;
    case "security":
      return (
        <SecurityAreaScreen
          initialArea={sub === "access" || sub === "sharing" ? sub : undefined}
          onBack={ctx.pop}
          onConnectCloud={() => ctx.push({ kind: "cloudaccounts", path: "" })}
          onSetupWorkspace={() => ctx.push({ kind: "securitywizard", path: "workspace" })}
          vault={ctx.vault}
        />
      );
    case "about": return <AboutAreaScreen onBack={ctx.pop} />;
    // AI & automation, in both worlds: this device's providers and keys, and
    // the privacy rules that travel with the vault (plan KI-Harness §19.1).
    case "ai": return <AiSettingsScreen onBack={ctx.pop} />;
    case "aiVault":
      return (
        <AiPolicyScreen
          onBack={ctx.pop}
          vault={ctx.vault}
          onOpenSkills={(review) => {
            requestSkillReview(review ?? null);
            ctx.push({ kind: "aihistory", path: "skills" });
          }}
          onOpenMemory={() => ctx.push({ kind: "aihistory", path: "memory" })}
          onOpenNote={ctx.openNote}
          onOpenAiSettings={() => ctx.push({ kind: "settingsArea", path: "ai" })}
        />
      );
    // An unknown id is a bug, not a screen. It used to render About, which
    // looked like a working area and hid the typo.
    default: return null;
  }
}

export const PUSHED_ROUTES: Record<NavKind, PushedRoute> = {
  tags: (e, c) => (
    <TagsScreen
      bump={c.bump}
      key={e.path}
      onBack={c.pop}
      onOpenNote={c.openNote}
      onOpenTag={(tag) => c.push({ kind: "tags", path: tag })}
      tag={e.path}
      vault={c.vault}
    />
  ),
  bookmarks: (_e, c) => <BookmarksScreen bump={c.bump} onBack={c.pop} onOpenBase={c.openBase} onOpenFolder={(path) => c.push({ kind: "folder", path })} onOpenNote={c.openNote} vault={c.vault} />,
  recent: (_e, c) => <RecentScreen bump={c.bump} onBack={c.pop} onOpenBase={c.openBase} onOpenFolder={(path) => c.push({ kind: "folder", path })} onOpenNote={c.openNote} vault={c.vault} />,
  settings: (_e, c) => (
    <SettingsScreen
      onBack={c.pop}
      onOpenArea={(id) => c.push(settingsAreaEntry(id, c))}
      onOpenHit={(hit) => void openSettingsHit(hit, c)}
      barCount={c.barLayout.visibleCount}
      onOpenVaults={() => c.push({ kind: "vaults", path: "" })}
    />
  ),
  settingsArea: (e, c) => settingsAreaScreen(e.path, c),
  importwizard: (_e, c) => <ImportWizardScreen onBack={c.pop} vault={c.vault} />,
  okfconversion: (_e, c) => <OkfConversionScreen onBack={c.pop} vault={c.vault} />,
  okfmigration: (_e, c) => <OkfMigrationScreen onBack={c.pop} vault={c.vault} />,
  imageviewer: (e, c) => <ImageViewerScreen key={e.path} onBack={c.pop} onRenamed={(newPath) => retargetTop(c.setNav, newPath)} path={e.path} vault={c.vault} />,
  vaults: (_e, c) => (
    <VaultsScreen
      activeVaultId={c.vault.vaultId}
      onBack={c.pop}
      onCreateVault={c.createVaultFlow}
      onOpenCloudAccounts={() => c.push({ kind: "cloudaccounts", path: "" })}
      onOpenVault={(id) => c.push({ kind: "vault", path: id })}
    />
  ),
  cloudaccounts: (_e, c) => (
    <CloudAccountsScreen
      onBack={c.pop}
      // "Done" ends the setup where the app was: the root of the tab.
      onFinishRun={() => c.setNav((st) => ({ ...st, overlay: [], stacks: { ...st.stacks, [st.activeTab]: [] } }))}
      onConnect={() => c.push({ kind: "cloudconnect", path: "" })}
      onOpenAccount={(key) => c.push({ kind: "cloudaccount", path: key })}
    />
  ),
  cloudaccount: (e, c) => (
    <CloudAccountDetailScreen
      accountKey={e.path}
      key={e.path}
      onBack={c.pop}
      // Level 3 (plan "Verbinden", V3): the service page of THIS account.
      onOpenService={(card, service) => c.push({ kind: "accountservice", path: `${service}:${card.key}` })}
      onAddService={(card, service) => { void startAccountService(card, service).then(first => { if (first) c.push({ kind: screenForService(first), path: "", family: card.family }); }).catch(error => toast.error(errorText(error))); }}
      onReconnectVault={(vaultId) => { void reconnectVault(vaultId).catch(error => toast.error(errorText(error))); }}
      // E7: Gmail through an app password, bound to this card - the IMAP form of the mail screen, inside a run.
      onAppPassword={(card) => {
        void (async () => {
          const vaultId = card.recordVaultId ?? c.vault.vaultId;
          const record = await ensureCardRecord(vaultId, card);
          await startConnectQueue("google", ["mail"], {
            vaultId, cloudAccountId: record.id, expectedIdentity: record.verifiedProviderIdentity,
            ...(record.services.mail ? { replacesMailAccountId: record.services.mail.mailAccountId } : {}),
          });
          c.push({ kind: "mailaccounts", path: "", family: "imap" });
        })().catch(error => toast.error(errorText(error)));
      }}
    />
  ),
  accountservice: (e, c) => {
    const split = e.path.indexOf(":");
    const service = e.path.slice(0, split) as CloudServiceId;
    const key = e.path.slice(split + 1);
    return (
      <AccountServiceScreen
        key={e.path}
        accountKey={key}
        service={service}
        vault={c.vault}
        onBack={c.pop}
        // What every account shares (E4): the vault's page for files, the Calendar and E-Mail pages.
        onOpenGlobal={(target) => c.push(target === "files" ? { kind: "vaultsync", path: c.vault.vaultId } : { kind: target === "calendar" ? "pimaccounts" : "mailaccounts", path: "" })}
      />
    );
  },
  cloudconnect: (e, c) => (
    <CloudConnectScreen
      onBack={c.pop}
      // A side door names its service in the path (E7 of the settings plan 2026-10-29).
      only={e.path === "files" || e.path === "calendar" || e.path === "mail" ? e.path : undefined}
      createTemplateId={e.createTemplateId}
      // The wizard hands over to the form and steps out of the way: back from
      // the form returns to Cloud-Konten, where the new account now stands,
      // instead of to a provider list the user is done with (N4.2). One atomic
      // replace — see the note on `replace` above for why pop+push was not.
      //
      // `family` travels with it (S0a). It used to be dropped right here — the
      // parameter list read `(service)` — and every destination then fell back
      // to its own default: the files form starts on WebDAV, the calendar form
      // on Google. Picking Google and tapping "Dateien" therefore landed on a
      // WebDAV form, and arriving from the Microsoft tile pre-selected Google
      // for the calendar without anything looking wrong.
      //
      // Since S0b1 several services can be ticked at once. Each still signs in
      // on its OWN screen — that is what the phone forces — so the run is a
      // persisted queue rather than one combined form: the browser round trip
      // and (for files) the vault switch both tear the navigation stack down
      // mid-run. This opens the first service; the queue holds the rest.
      onOpenStep={(first, family) => c.replace({ kind: screenForService(first), path: "", family })}
      // The device's calendars (EventKit plan E5): the system asks for access,
      // the account is written, and the calendar list is where it lands —
      // there is no form to hand over to.
      onConnectDevice={() => {
        void connectDevicePimAccount(i18n.t("cloudAccounts.familyDevice")).then((out) => {
          if (out.ok) {
            toast.success(i18n.t("pim.deviceConnected"));
            c.replace({ kind: "pimaccounts", path: "", family: "device" });
          } else {
            toast.error(`${i18n.t(devicePermissionKey(out.status.events))} — ${i18n.t("pim.deviceAccessNeeded")}`);
          }
        });
      }}
    />
  ),
  sync: (e, c) => <AddVaultScreen createTemplateId={e.createTemplateId} family={e.family} onBack={c.pop} vault={c.vault} />,
  // The vault itself — reached from the vault list (settings plan 2026-10-29, § 4.2).
  vault: (e, c) => (
    <VaultDetailScreen
      activeVault={c.vault}
      onBack={c.pop}
      onOpenSync={() => c.push({ kind: "vaultsync", path: e.path })}
      vaultId={e.path}
    />
  ),
  // The settings area "Sync" of a vault (E11): the sync and nothing else.
  // The deep link "open the sync settings" arrives without a vault: the active one.
  vaultsync: (e, c) => {
    const id = e.path || c.vault.vaultId;
    return (
    <VaultSyncScreen
      activeVault={c.vault}
      onBack={c.pop}
      onOpenFilesSettings={() => {
        // The files page of the account that carries this vault (move 26); the account list when none is found.
        void loadAccountCards()
          .then(({ cards }) => {
            const card = cards.find((entry) => entry.vaultId === id && entry.services.includes("files"));
            c.push(card ? { kind: "accountservice", path: `files:${card.key}` } : { kind: "cloudaccounts", path: "" });
          })
          .catch(() => c.push({ kind: "cloudaccounts", path: "" }));
      }}
      onOpenSyncChain={() => c.push({ kind: "syncchain", path: id })}
      onOpenSyncDiagnostics={() => c.push({ kind: "syncdiag", path: id })}
      onOpenFilesAccount={() => {
        // The card that carries this vault's files; the list when none is found.
        void loadAccountCards()
          .then(({ cards }) => {
            const card = cards.find((entry) => entry.vaultId === id && entry.services.includes("files"));
            c.push(card ? { kind: "cloudaccount", path: card.key } : { kind: "cloudaccounts", path: "" });
          })
          .catch(() => c.push({ kind: "cloudaccounts", path: "" }));
      }}
      vaultId={id}
    />
  );
  },
  syncchain: (e, c) => (
    <SyncChainScreen
      activeVault={c.vault}
      onBack={c.pop}
      onSetupEncryption={() => c.push({ kind: "securitywizard", path: "encryption" })}
      vaultId={e.path}
    />
  ),
  syncdiag: (e, c) => <SyncDiagnosticsScreen activeVault={c.vault} onBack={c.pop} vaultId={e.path} />,
  // Only a .base is a database (review home-bookmark-chips-1, 2026-12-07): an entry of this kind on any other file — a
  // list that pushed it; a stored session is rewritten on restore (sessionState) — is shown as the file is, a picture
  // in the viewer and anything else as the note route shows it, never on the database screen, whose settings would be
  // written over it.
  base: (e, c) => !isBaseConfigPath(e.path) ? (resolveOpenAction(e.path) === "image" ? PUSHED_ROUTES.imageviewer(e, c) : PUSHED_ROUTES.note(e, c)) : (
    <BaseScreen
      initialConfigOpen={e.configOpen}
      key={e.path}
      onBack={c.pop}
      onNewPinboardEntry={(entry) => c.push({ kind: "pinentry", path: serializePinboardEntryRef(entry) })}
      onOpenNote={c.openNote}
      onRenamed={(newPath) => retargetTop(c.setNav, newPath)}
      path={e.path}
      vault={c.vault}
    />
  ),
  // A pinboard's "New entry" (plan Befunde 2026-09-24, E17). Keyed on the
  // draft: a second entry is a second page, never the first one reused.
  pinentry: (e, c) => <PinboardEntryScreen entry={e.path} key={e.path} onBack={c.pop} vault={c.vault} />,
  note: (e, c) => (
    <NoteScreen
      key={e.path}
      onBack={c.pop}
      onComposeMail={(d) =>
        // The draft rides through the nav stack as its entry's path. That
        // carries an attachment fine because a note is text and the entry
        // stays in memory — a draft is never written into the stored session
        // (services/sessionState.ts); a large binary would want a park store
        // instead (2026-08-20).
        c.push({
          kind: "mailcompose",
          path: draftPath({ accountId: "", to: d.to ?? "", subject: d.subject, body: d.body, attachments: d.attachments, ...(d.from ? { from: d.from } : {}) }),
        })
      }
      onOpenCommands={() => {
        // The palette is the search field in its command mode; it opens over
        // the note, and the note commands act on the one underneath.
        rememberSearchSession(c.vault.vaultId, COMMAND_PREFIX, 0);
        c.push({ kind: "search", path: "" });
      }}
      onOpenNote={c.openNote}
      onOpenTag={(tag) => c.push({ kind: "tags", path: tag })}
      onRenamed={(newPath) => retargetTop(c.setNav, newPath)}
      path={e.path}
      vault={c.vault}
    />
  ),
  appearance: (_e, c) => <AppearanceScreen onBack={c.pop} onEditCustomTheme={() => c.push({ kind: "customtheme", path: "" })} />,
  customtheme: (_e, c) => <CustomThemeScreen onBack={c.pop} />,
  search: (_e, c) => <SearchScreen commands={c.commands} onBack={c.pop} onLeaveForCommand={() => c.setNav(popTop)} onOpenNote={c.openNote} vault={c.vault} />,
  findreplace: (_e, c) => <FindReplaceScreen onBack={c.pop} onOpenNote={c.openNote} vault={c.vault} />,
  overviews: (_e, c) => <OverviewsScreen onBack={c.pop} vault={c.vault} />,
  more: (_e, c) => (
    <NavBarScreen onBack={c.pop} onChange={c.onBarLayout} value={c.barLayout} />
  ),
  today: (_e, c) => (
    <TodayScreen
      bump={c.bump}
      onBack={c.pop}
      onOpenDate={c.openDaily}
      onOpenNote={c.openNote}
      onOpenJournal={() => c.push({ kind: "journal", path: "" })}
      onOpenTasks={() => {
        taskViewStore(c.vault.vaultId).set("list", "today");
        c.push({ kind: "tasks", path: "" });
      }}
      vault={c.vault}
    />
  ),
  pimcalendar: (e, c) => (
    <PimCalendarScreen
      bump={c.bump}
      focus={parseCalendarFocus(e.path)}
      onBack={c.pop}
      onOpenNote={c.openNote}
      onOpenDate={c.openDaily}
      onOpenSettings={() => c.push({ kind: "pimaccounts", path: "" })}
    />
  ),
  pimaccounts: (e, c) => <PimAccountsScreen onAddAccount={() => c.push({ kind: "cloudconnect", path: "calendar" })} accountId={e.path || undefined} bump={c.bump} family={e.family} onBack={c.pop} vault={c.vault} onOpenAccountCalendar={(id) => c.push({ kind: "accountservice", path: `calendar:${id}` })} />,
  mail: (_e, c) => (
    <MailListScreen
      vault={c.vault}
      bump={c.bump}
      onBack={c.pop}
      onOpenMessage={(accountId, mailbox, messageId, flagged, seen, row) =>
        c.push({ kind: "mailmsg", path: mailRefPath({ accountId, mailbox, messageId, flagged, seen, ...openedRow(row) }) })
      }
      onOpenAccounts={() => c.push({ kind: "mailaccounts", path: "" })}
      onCompose={(accountId) => c.push({ kind: "mailcompose", path: draftPath({ accountId, to: "", subject: "", body: "" }) })}
    />
  ),
  mailmsg: (e, c) => (
    <MailMessageScreen
      vault={c.vault}
      {...parseMailRef(e.path)}
      // A path written before the epoch was kept: its number may name another
      // message by now, so the list of its folder opens instead, once.
      onStale={(place) => void rememberMailPlace(place).then(() => c.replace({ kind: "mail", path: "" }))}
      onBack={c.pop}
      onOpenNote={c.openNote}
      onReply={(d) => c.push({ kind: "mailcompose", path: draftPath(d) })}
    />
  ),
  mailcompose: (e, c) => (
    <MailComposeScreen
      draft={parseDraft(e.path)}
      onBack={c.pop}
      onDone={() => c.done(e)}
      onOpenAccounts={() => c.push({ kind: "mailaccounts", path: "" })}
      vault={c.vault}
    />
  ),
  mailaccounts: (e, c) => (
    <MailAccountsScreen onAddAccount={() => c.push({ kind: "cloudconnect", path: "mail" })} accountId={e.path || undefined} bump={c.bump} family={e.family} onBack={c.pop} onOpenAccountMail={(id) => c.push({ kind: "accountservice", path: `mail:${id}` })} onOpenRule={(id) => c.push({ kind: "mailrule", path: id })} vault={c.vault} />
  ),
  mailrule: (e, c) => <MailRuleScreen ruleId={e.path} onBack={c.pop} />,
  tasks: (_e, c) => (
    <TasksScreen bump={c.bump} onBack={c.pop} onCaptureJournal={c.captureJournal} onOpenBase={c.openBase} onOpenNote={c.openNote} vault={c.vault} />
  ),
  databases: (_e, c) => (
    <DatabasesScreen
      bump={c.bump}
      onBack={c.pop}
      onCreate={c.quickNewDatabase}
      onOpenBase={c.openBase}
      vault={c.vault}
    />
  ),
  graphmap: (_e, c) => (
    <GraphScreen
      bump={c.bump}
      onBack={c.pop}
      onCleanup={() => c.push({ kind: "cleanup", path: "" })}
      onOpenNote={c.openNote}
      vault={c.vault}
    />
  ),
  // Pushed when the comment overview sits outside the bar: same screen, only
  // with a Back arrow instead of the menu button.
  comments: (_e, c) => <CommentsScreen bump={c.bump} onBack={c.pop} onOpenNote={c.openNote} vault={c.vault} />,
  journal: (_e, c) => <JournalScreen bump={c.bump} onBack={c.pop} onNewEntry={() => c.captureJournal()} onOpenNote={c.openNote} vault={c.vault} />,
  // Pushed when the KI screen sits outside the bar — its usual place (plan KI-Harness §19.1).
  ai: (_e, c) => (
    <AiScreen onBack={c.pop} onHistory={(view) => c.push({ kind: "aihistory", path: view ?? "" })} onOpenNote={(target, kind) => openAiNoteTarget(c.vault, target, c.openNote, kind)} onOpenSettings={() => c.push({ kind: "settingsArea", path: "ai" })} />
  ),
  aihistory: (e, c) => <AiHistoryScreen onBack={c.pop} onOpenNote={c.openNote} initialView={e.path === "skills" || e.path === "memory" || e.path === "open" ? e.path : "chats"} />,
  cleanup: (_e, c) => <CleanupScreen onBack={c.pop} onOpenNote={c.openNote} vault={c.vault} />,
  // The security wizards are a DESTINATION (S37), not a state inside the
  // security area and not a sheet: the bar is hidden here, and Back — which
  // the leave guard intercepts — is the only way out of a prepared key.
  // Its own exit after activation is `done`: the passphrase flow clears its
  // draft and leaves in the same breath, so through `pop` the guard was still
  // armed and asked whether to cancel a setup that had just succeeded.
  securitywizard: (e, c) => (
    <SecurityWizardScreen
      flow={(e.path || "workspace") as SecurityWizardFlow}
      onBack={c.pop}
      onDone={() => c.done(e)}
      vault={c.vault}
    />
  ),
  folder: (e, c) => (
    <BrowseScreen
      bump={c.bump}
      folder={e.path}
      /* Keyed on the path, like every other route that carries one (§ 3.4).
         Without it React reuses the same BrowseScreen across a folder change
         and its listing state survives — so the previous folder's rows kept
         rendering under the new folder's title until the query came back. That
         is the "one view showing through the other" the maintainer reported;
         the banner guard inside BrowseScreen only ever hid a symptom of it. */
      key={e.path}
      onBack={c.pop}
      onOpenAttachment={c.openAttachment}
      onOpenBase={c.openBase}
      onCreateNote={c.captureNote}
      onOpenFolder={(path) => c.push({ kind: "folder", path })}
      onOpenNote={c.openNote}
      vault={c.vault}
    />
  ),
  // "areas" is a sheet, not a screen: it opens over whatever is showing and the
  // shell renders it outside the route area. It stays in NavKind because the
  // back gesture must be able to close it.
  areas: () => null,
};

export const TAB_ROUTES: Record<TabScreenId, TabRoute> = {
  // The "notes" tab is the NAVIGATOR: the desktop's left sidebar folded into
  // one root — pinned Recent/Bookmarks above, the Files/Tags/Databases tabs
  // below (S9).
  notes: (c) => (
    <NavigatorScreen
      bump={c.bump}
      onCreateDatabase={c.quickNewDatabase}
      onCreateNote={c.captureNote}
      onSearch={() => c.push({ kind: "search", path: "" })}
      onOpenAttachment={c.openAttachment}
      onOpenBase={c.openBase}
      onOpenFolder={(path) => c.push({ kind: "folder", path })}
      onOpenNote={c.openNote}
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onOpenTag={(tag) => c.push({ kind: "tags", path: tag })}
      onOpenRecent={() => c.push({ kind: "recent", path: "" })}
      onOpenBookmarks={() => c.push({ kind: "bookmarks", path: "" })}
      onOpenVaults={() => c.push({ kind: "vaults", path: "" })}
      vault={c.vault}
      vaultName={c.vaultName}
    />
  ),
  today: (c) => (
    <TodayScreen
      bump={c.bump}
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onOpenDate={c.openDaily}
      onOpenNote={c.openNote}
      onOpenJournal={() => c.push({ kind: "journal", path: "" })}
      onOpenTasks={() => {
        taskViewStore(c.vault.vaultId).set("list", "today");
        c.push({ kind: "tasks", path: "" });
      }}
      onSearch={() => c.push({ kind: "search", path: "" })}
      vault={c.vault}
    />
  ),
  calendar: (c) => (
    <PimCalendarScreen
      bump={c.bump}
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onOpenNote={c.openNote}
      onOpenDate={c.openDaily}
      onOpenSettings={() => c.push({ kind: "pimaccounts", path: "" })}
      onSearch={() => c.push({ kind: "search", path: "" })}
    />
  ),
  mail: (c) => (
    <MailListScreen
      onMenu={() => c.push({ kind: "settings", path: "" })}
      vault={c.vault}
      bump={c.bump}
      onOpenMessage={(accountId, mailbox, messageId, flagged, seen, row) =>
        c.push({ kind: "mailmsg", path: mailRefPath({ accountId, mailbox, messageId, flagged, seen, ...openedRow(row) }) })
      }
      onOpenAccounts={() => c.push({ kind: "mailaccounts", path: "" })}
      onCompose={(accountId) => c.push({ kind: "mailcompose", path: draftPath({ accountId, to: "", subject: "", body: "" }) })}
    />
  ),
  graph: (c) => (
    <GraphScreen
      bump={c.bump}
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onCleanup={() => c.push({ kind: "cleanup", path: "" })}
      onOpenNote={c.openNote}
      vault={c.vault}
    />
  ),
  tasks: (c) => <TasksScreen bump={c.bump} onCaptureJournal={c.captureJournal} onMenu={() => c.push({ kind: "settings", path: "" })} onOpenBase={c.openBase} onOpenNote={c.openNote} vault={c.vault} />,
  // Not gated on a cloud service the way calendar and mail are: comments hang
  // on a vault, not on an account, so a plain local vault has them too.
  comments: (c) => (
    <CommentsScreen
      bump={c.bump}
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onOpenNote={c.openNote}
      vault={c.vault}
    />
  ),
  journal: (c) => (
    <JournalScreen
      bump={c.bump}
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onNewEntry={() => c.captureJournal()}
      onOpenNote={c.openNote}
      vault={c.vault}
    />
  ),
  ai: (c) => (
    <AiScreen
      onMenu={() => c.push({ kind: "settings", path: "" })}
      onHistory={(view) => c.push({ kind: "aihistory", path: view ?? "" })}
      onOpenNote={(target, kind) => openAiNoteTarget(c.vault, target, c.openNote, kind)}
      onOpenSettings={() => c.push({ kind: "settingsArea", path: "ai" })}
    />
  ),
};

/** Renders whatever the navigation state points at. */
export function renderRoute(top: NavEntry | undefined, activeTab: TabScreenId, ctx: RouteContext): ReactNode {
  return top ? PUSHED_ROUTES[top.kind](top, ctx) : TAB_ROUTES[activeTab](ctx);
}
