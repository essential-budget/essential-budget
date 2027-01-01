import {
  createBrowserInstanceOwnerRecovery,
  type BrowserInstanceOwnerRecovery,
} from "./browser-instance-owner-recovery.js";
import {
  createBrowserProvisioningOwnerAccess,
  type BrowserProvisioningOwnerAccess,
} from "./browser-provisioning-owner-access.js";
import {
  createBrowserInstanceAdmission,
  type BrowserInstanceAdmission,
} from "./browser-instance-admission.js";
import {
  createBrowserInstanceMemberResetRedemption,
  type BrowserInstanceMemberResetRedemption,
} from "./browser-instance-member-reset-redemption.js";
import {
  createBrowserInstanceInvitationSession,
  type BrowserInstanceInvitationSession,
} from "./browser-instance-invitation-session.js";
import {
  createBrowserInstanceMemberReset,
  type BrowserInstanceMemberReset,
} from "./browser-instance-member-reset.js";
import {
  createPersonalNotificationsSession,
  type PersonalNotificationsSession,
} from "./personal-notifications-session.js";
import {
  createBudgetSharingSession,
  type BudgetSharingSession,
} from "./budget-sharing-session.js";
import {
  createPersonalSharingSession,
  type PersonalSharingSession,
} from "./personal-sharing-session.js";
import {
  createHomeDashboardSession,
  type HomeDashboardSession,
} from "./home-dashboard-session.js";
import { createReadBatches } from "./read-batches.js";
import {
  createBrowserReportExportWorker,
  type ReportExportWorkerPort,
} from "./browser-report-export-worker.js";
import { captureReportReadScope } from "./report-read-scope.js";
import {
  createReportExportSetup,
  type ReportExportSetup,
} from "./report-export-setup.js";
import {
  createBudgetOccurrenceSession,
  type BudgetOccurrenceSession,
} from "./budget-occurrence-session.js";
import {
  createBudgetFlowSession,
  type BudgetFlowSession,
} from "./budget-flow-session.js";
import { createBrowserFlowJournal } from "./flow-journal.js";
import { createBrowserOccurrenceJournal } from "./occurrence-journal.js";
import {
  createBudgetCategorySession,
  type BudgetCategorySession,
} from "./budget-category-session.js";
import { createBrowserCategoryJournal } from "./category-journal.js";
import {
  createBudgetAccountSession,
  type BudgetAccountSession,
} from "./budget-account-session.js";
import { createBrowserAccountJournal } from "./account-journal.js";
import {
  createBudgetEntrySession,
  type BudgetEntrySession,
} from "./budget-entry-session.js";
import {
  createBudgetBackupSetup,
  type BudgetBackupSetup,
} from "./budget-backup-setup.js";
import {
  createBudgetExportSetup,
  type BudgetExportSetup,
} from "./budget-export-setup.js";
import { createBrowserBackupJournal } from "./backup-journal.js";
import {
  createBrowserBudgetExportWorker,
  type BudgetExportWorkerPort,
} from "./browser-budget-export-worker.js";
import { createHostedBackupDownload } from "./hosted-backup-download.js";
import {
  createPersonalExportSetup,
  type PersonalExportSetup,
} from "./personal-export-setup.js";
import type { createBrowserArchiveDelivery } from "./browser-archive-delivery.js";
import {
  createBrowserPersonalExportWorker,
  type PersonalExportWorkerPort,
} from "./browser-personal-export-worker.js";
import { createHostedPersonalImageDownload } from "./hosted-personal-image-download.js";
import { createHostedRestoreImages } from "./hosted-restore-images.js";
import { createPersonalExportSession } from "./personal-export-session.js";
import { createRestoreStageSession } from "./restore-stage-session.js";
import { createBrowserPortableRestore } from "./browser-portable-restore.js";
import {
  createBrowserPortableRecoveryWorker,
  type PortableRecoveryWorkerPort,
} from "./browser-portable-recovery-worker.js";
import { createRecoverySetup, type RecoverySetup } from "./recovery-setup.js";
import {
  createBrowserRecoveryCrypto,
  type RecoveryWorkerPort,
} from "./browser-recovery-crypto.js";
import type { WebSocketLikeConstructor } from "@supabase/realtime-js";
import {
  hostedConnectionSchema,
  hostedPreferenceScope,
  type HostedConnection,
} from "@essential-budget/core";
import {
  platformError,
  type PlatformError,
} from "@essential-budget/core/errors";
import { createAdapterScope } from "./adapter-scope.js";
import { createDataAdapter, type DataAdapter } from "./data-adapter.js";
import { createHostedDataTransport } from "./hosted-data-transport.js";
import {
  createHostedAuth,
  type BrowserAuthEffects,
  type HostedAuth,
} from "./hosted-auth.js";
import { createHostedSubscriptions } from "./hosted-subscriptions.js";
import {
  createCollectionConvergence,
  type CollectionConvergence,
} from "./collection-convergence.js";
import { createBrowserBudgetJournal } from "./budget-journal.js";
import { createBrowserBudgetNavigationJournal } from "./budget-navigation-journal.js";
import { createBrowserTimezoneJournal } from "./timezone-journal.js";
import {
  createTimezoneSession,
  type TimezoneSession,
} from "./timezone-session.js";
import {
  createBudgetNavigationSession,
  type BudgetNavigationSession,
} from "./budget-navigation-session.js";
import { createBrowserRestoreJournal } from "./restore-journal.js";
import {
  createRestoreSetup,
  type RestoreSetup,
  type RestoreDeviceAdoption,
} from "./restore-setup.js";
import type { AuthIdentity } from "./hosted-auth-policy.js";
import {
  createBudgetCollection,
  type BudgetCollection,
} from "./budget-collection.js";
import {
  createSessionBootstrap,
  type SessionBootstrapState,
} from "./session-bootstrap.js";

type SelectedState = Readonly<{ connection: Readonly<HostedConnection> }>;
export type BrowserSessionState = Readonly<
  | { status: "unselected" }
  | (SelectedState & { status: "checking-auth" | "signed-out" })
  | (SelectedState & { status: "auth-error"; error: PlatformError })
  | (SelectedState & { identity: AuthIdentity } & SessionBootstrapState)
>;

export interface BudgetBackupScreen {
  management: BudgetBackupSetup;
  archive: BudgetExportSetup;
  dispose(): void;
}

/** Composition owns Auth, adapter scope and bootstrap as one selected-group lifetime. */
export function createBrowserSession(
  effects: BrowserAuthEffects & {
    mutationStorage?: Storage;
    now?: () => number;
    createRecoveryWorker?: () => RecoveryWorkerPort;
    createPersonalExportWorker?: () => PersonalExportWorkerPort;
    createBudgetExportWorker?: () => BudgetExportWorkerPort;
    createReportExportWorker?: () => ReportExportWorkerPort;
    createPortableRecoveryWorker?: () => PortableRecoveryWorkerPort;
    archiveDelivery?: ReturnType<typeof createBrowserArchiveDelivery>;
    realtime?: {
      transport: WebSocketLikeConstructor;
      foreground?(listener: () => void): () => void;
    };
  },
) {
  const scope = createAdapterScope();
  const readBatches = createReadBatches();
  const events = new EventTarget();
  const listeners = new Set<() => void>();
  let state: BrowserSessionState = Object.freeze({ status: "unselected" });
  let selection: Readonly<HostedConnection> | null = null;
  let auth: HostedAuth | undefined;
  let bootstrap: ReturnType<typeof createSessionBootstrap> | undefined;
  let data: DataAdapter | undefined;
  let restoreStage:
    (() => ReturnType<typeof createRestoreStageSession>) | undefined;
  let restoreImages: ReturnType<typeof createHostedRestoreImages> | undefined;
  let portableRestore:
    ReturnType<typeof createBrowserPortableRestore> | undefined;
  let personalImages:
    ReturnType<typeof createHostedPersonalImageDownload> | undefined;
  let budgetArchive:
    ReturnType<typeof createBrowserBudgetExportWorker> | undefined;
  let reportArchive:
    ReturnType<typeof createBrowserReportExportWorker> | undefined;
  let reportExportSetup: (() => ReportExportSetup) | undefined;
  let budgetBackupSetup:
    ((budgetId: string, retained?: boolean) => BudgetBackupScreen) | undefined;
  let personalArchive:
    ReturnType<typeof createBrowserPersonalExportWorker> | undefined;
  let personalExport:
    ReturnType<typeof createPersonalExportSession> | undefined;
  let budgets: BudgetCollection | undefined;
  let home: HomeDashboardSession | undefined;
  let personalSharing: PersonalSharingSession | undefined;
  let notifications: PersonalNotificationsSession | undefined;
  let instanceInvitations: BrowserInstanceInvitationSession | undefined;
  let instanceMemberResets: BrowserInstanceMemberReset | undefined;
  let instanceAdmission: BrowserInstanceAdmission | undefined;
  let memberResetRedemption: BrowserInstanceMemberResetRedemption | undefined;
  let ownerRecovery: BrowserInstanceOwnerRecovery | undefined;
  let provisioningOwnerAccess: BrowserProvisioningOwnerAccess | undefined;
  let budgetSharing: BudgetSharingSession | undefined;
  let budgetNavigation: BudgetNavigationSession | undefined;
  let timezone: TimezoneSession | undefined;
  let budgetEntry: BudgetEntrySession | undefined;
  let budgetAccounts: BudgetAccountSession | undefined;
  let budgetCategories: BudgetCategorySession | undefined;
  let budgetFlows: BudgetFlowSession | undefined;
  let budgetOccurrences: BudgetOccurrenceSession | undefined;
  let recoveryCrypto:
    ReturnType<typeof createBrowserRecoveryCrypto> | undefined;
  let personalExportSetup: (() => PersonalExportSetup) | undefined;
  let restoreSetup:
    ((adopt: RestoreDeviceAdoption) => RestoreSetup) | undefined;
  let recoverySetup: ((budgetId: string) => RecoverySetup) | undefined;
  let convergence: CollectionConvergence | undefined;
  let subscriptions: ReturnType<typeof createHostedSubscriptions> | undefined;
  let identity: AuthIdentity | null = null;
  let unsubscribeAuth = () => {};
  let unsubscribeBootstrap = () => {};
  let unsubscribeHome = () => {};
  let closed = false;
  let signingOut: Promise<void> | undefined;

  function publish(next: BrowserSessionState) {
    if (closed) return;
    state = Object.freeze(next);
    events.dispatchEvent(new Event("change"));
  }
  function clearData() {
    instanceMemberResets?.dispose();
    instanceMemberResets = undefined;
    instanceInvitations?.dispose();
    instanceInvitations = undefined;
    notifications?.dispose();
    notifications = undefined;
    budgetSharing?.dispose();
    budgetSharing = undefined;
    personalSharing?.dispose();
    personalSharing = undefined;
    unsubscribeHome();
    unsubscribeHome = () => {};
    home?.dispose();
    home = undefined;
    budgetOccurrences?.dispose();
    budgetOccurrences = undefined;
    budgetFlows?.dispose();
    budgetFlows = undefined;
    budgetCategories?.dispose();
    budgetCategories = undefined;
    budgetAccounts?.dispose();
    budgetAccounts = undefined;
    convergence?.dispose();
    convergence = undefined;
    subscriptions?.dispose();
    subscriptions = undefined;
    budgets?.dispose();
    budgets = undefined;
    budgetEntry?.dispose();
    budgetEntry = undefined;
    budgetNavigation?.dispose();
    budgetNavigation = undefined;
    timezone?.dispose();
    timezone = undefined;
    unsubscribeBootstrap();
    unsubscribeBootstrap = () => {};
    bootstrap?.dispose();
    bootstrap = undefined;
    data = undefined;
    restoreImages = undefined;
    restoreStage = undefined;
    portableRestore = undefined;
    personalImages = undefined;
    personalExport = undefined;
    personalArchive = undefined;
    budgetArchive = undefined;
    reportArchive = undefined;
    reportExportSetup = undefined;
    budgetBackupSetup = undefined;
    recoveryCrypto = undefined;
    recoverySetup = undefined;
    personalExportSetup = undefined;
    restoreSetup = undefined;
    identity = null;
    scope.clear();
  }
  function clearSelection() {
    provisioningOwnerAccess = undefined;
    retireOwnerRecovery();
    retireMemberResetRedemption();
    retireAdmission();
    unsubscribeAuth();
    unsubscribeAuth = () => {};
    auth?.dispose();
    auth = undefined;
    clearData();
    selection = null;
    signingOut = undefined;
  }
  function retireAdmission() {
    const previous = instanceAdmission;
    instanceAdmission = undefined;
    previous?.dispose();
  }
  function retireOwnerRecovery() {
    const previous = ownerRecovery;
    ownerRecovery = undefined;
    previous?.dispose();
  }
  function retireMemberResetRedemption() {
    const previous = memberResetRedemption;
    memberResetRedemption = undefined;
    previous?.dispose();
  }
  function activeAuth(): HostedAuth {
    if (closed || !auth || signingOut) throw platformError("cancelled");
    return auth;
  }
  function select(input: unknown) {
    selectConnection(input, false);
  }
  function selectConnection(input: unknown, automaticResetUsed: boolean) {
    if (closed) throw platformError("cancelled");
    const parsed = hostedConnectionSchema.safeParse(input);
    if (!parsed.success) throw platformError("invalid_input");
    const connection = Object.freeze(parsed.data);
    clearSelection();
    selection = connection;
    publish({ status: "checking-auth", connection });
    const currentAuth = createHostedAuth(connection, effects);
    auth = currentAuth;
    if (effects.mutationStorage)
      ownerRecovery = createBrowserInstanceOwnerRecovery({
        connection,
        storage: effects.mutationStorage,
        auth: currentAuth,
        fetch: effects.fetch.bind(effects),
        readBatches,
      });
    if (effects.mutationStorage)
      memberResetRedemption = createBrowserInstanceMemberResetRedemption({
        connection,
        storage: effects.mutationStorage,
        auth: currentAuth,
        fetch: effects.fetch.bind(effects),
        readBatches,
      });
    if (effects.mutationStorage)
      instanceAdmission = createBrowserInstanceAdmission({
        connection,
        storage: effects.mutationStorage,
        auth: currentAuth,
        fetch: effects.fetch.bind(effects),
      });
    const changed = () => {
      if (closed || auth !== currentAuth || selection !== connection) return;
      const next = currentAuth.getSnapshot();
      if (next.status !== "authenticated") {
        clearData();
        publish(
          next.status === "error"
            ? { status: "auth-error", connection, error: next.error }
            : {
                status:
                  next.status === "checking" ? "checking-auth" : "signed-out",
                connection,
              },
        );
        return;
      }
      // Repeated SIGNED_IN and token refresh events do not reload prerequisites.
      if (
        identity?.sessionId === next.identity.sessionId &&
        identity.userId === next.identity.userId
      )
        return;
      clearData();
      identity = next.identity;
      const selectedIdentity = identity;
      const context = scope.select({
        connectionId: connection.id,
        mode: "hosted",
      });
      data = createDataAdapter({
        connection: context,
        scope,
        transport: createHostedDataTransport(
          {
            projectReference: connection.projectReference,
            publishableKey: connection.publishableKey,
            userId: identity.userId,
          },
          {
            fetch: effects.fetch,
            credentials: (signal: AbortSignal) =>
              currentAuth.credentials(signal),
          },
        ),
      });
      const staging = data.restoreStaging;
      restoreStage = () =>
        createRestoreStageSession({ connection: context, scope, staging });
      personalExport = createPersonalExportSession({
        connection: context,
        scope,
        exports: data.personalExports,
      });
      const imageInput = {
        connection: context,
        scope,
        configuration: {
          projectReference: connection.projectReference,
          publishableKey: connection.publishableKey,
          userId: identity.userId,
        },
        fetch: effects.fetch,
        credentials: (signal: AbortSignal) => currentAuth.credentials(signal),
        now: effects.now ?? Date.now,
      };
      restoreImages = createHostedRestoreImages(imageInput);
      if (effects.createPortableRecoveryWorker)
        portableRestore = createBrowserPortableRestore({
          connection: context,
          scope,
          staging,
          images: restoreImages,
          jobs: data.restoreJobs,
          archive: createBrowserPortableRecoveryWorker({
            connection: context,
            scope,
            createWorker: effects.createPortableRecoveryWorker,
            createChannel: () => new MessageChannel(),
            createId: () => crypto.randomUUID(),
            now: effects.now ?? Date.now,
          }),
          createId: () => crypto.randomUUID(),
          now: effects.now ?? Date.now,
        });
      personalImages = createHostedPersonalImageDownload(imageInput);
      if (effects.createBudgetExportWorker)
        budgetArchive = createBrowserBudgetExportWorker({
          connection: context,
          scope,
          leases: data.backupDownloads,
          metadata: data.backupExports,
          download: createHostedBackupDownload(imageInput),
          createWorker: effects.createBudgetExportWorker,
          createChannel: () => new MessageChannel(),
          createId: () => crypto.randomUUID(),
          now: effects.now ?? Date.now,
        });
      if (effects.createReportExportWorker)
        reportArchive = createBrowserReportExportWorker({
          connection: context,
          scope,
          captureRead(captured, request) {
            if (!budgetOccurrences) throw platformError("cancelled");
            return captureReportReadScope({
              source: budgetOccurrences,
              expected: request,
              lifetime: scope.captureSession(captured).signal,
            });
          },
          createWorker: effects.createReportExportWorker,
          createChannel: () => new MessageChannel(),
          createId: () => crypto.randomUUID(),
          now: effects.now ?? Date.now,
        });
      if (effects.createPersonalExportWorker)
        personalArchive = createBrowserPersonalExportWorker({
          connection: context,
          scope,
          exports: data.personalExports,
          images: personalImages,
          createWorker: effects.createPersonalExportWorker,
          createChannel: () => new MessageChannel(),
          createId: () => crypto.randomUUID(),
          now: effects.now ?? Date.now,
        });
      if (effects.createRecoveryWorker)
        recoveryCrypto = createBrowserRecoveryCrypto({
          connection: context,
          scope,
          createWorker: effects.createRecoveryWorker,
        });
      const currentBootstrap = createSessionBootstrap({
        connection: context,
        scope,
        data,
      });
      bootstrap = currentBootstrap;
      const admission = instanceAdmission;
      let confirmAdmission: ((context: unknown) => void) | undefined;
      try {
        confirmAdmission = admission?.prepareBootstrap(selectedIdentity);
      } catch {
        // Recovery failure cannot revoke otherwise valid group access.
      }
      if (
        closed ||
        bootstrap !== currentBootstrap ||
        auth !== currentAuth ||
        selection !== connection ||
        instanceAdmission !== admission
      )
        return;
      const update = () => {
        if (bootstrap !== currentBootstrap || closed) return;
        const snapshot = currentBootstrap.getSnapshot();
        if (snapshot.status === "ready") {
          confirmAdmission?.(snapshot.context);
          if (
            closed ||
            bootstrap !== currentBootstrap ||
            auth !== currentAuth ||
            selection !== connection
          )
            return;
        }
        if (
          snapshot.status === "ready" &&
          snapshot.bootstrap.instanceRole !== "administrator"
        ) {
          const previous = instanceInvitations;
          const previousResets = instanceMemberResets;
          instanceInvitations = undefined;
          instanceMemberResets = undefined;
          previousResets?.dispose();
          previous?.dispose();
        }
        if (
          budgets &&
          snapshot.status !== "ready" &&
          snapshot.status !== "checking"
        ) {
          // A failed or revoked refresh must dispose every previously ready capability.
          clearData();
          publish({ ...snapshot, connection, identity: selectedIdentity });
          return;
        }
        if (snapshot.status === "ready" && !budgets && data) {
          timezone = createTimezoneSession({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            data,
            bootstrap: currentBootstrap,
            ...(effects.mutationStorage
              ? {
                  journal: createBrowserTimezoneJournal(
                    effects.mutationStorage,
                    hostedPreferenceScope(
                      connection.projectReference,
                      snapshot.context,
                    ),
                  ),
                }
              : {}),
          });
          home = createHomeDashboardSession({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            data,
            readBatches,
          });
          const selectedHome = home;
          unsubscribeHome = selectedHome.subscribe(() => {
            if (
              closed ||
              home !== selectedHome ||
              bootstrap !== currentBootstrap
            )
              return;
            const current = selectedHome.getSnapshot();
            if (current.status === "denied" && current.error) {
              clearData();
              publish({
                status: "auth-error",
                connection,
                error: current.error,
              });
            }
          });
          budgetEntry = createBudgetEntrySession({
            readBatches,
            beforeRead: async () => {
              await Promise.all([
                budgetAccounts?.settled(),
                budgetCategories?.settled(),
                budgetFlows?.settled(),
                budgetOccurrences?.settled(),
              ]);
            },
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            data,
          });
          budgetNavigation = createBudgetNavigationSession({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            data,
            ...(effects.mutationStorage
              ? {
                  journal: createBrowserBudgetNavigationJournal(
                    effects.mutationStorage,
                    hostedPreferenceScope(
                      connection.projectReference,
                      snapshot.context,
                    ),
                  ),
                }
              : {}),
          });
          budgets = createBudgetCollection({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            data,
            initial: snapshot.bootstrap.budgets,
            scopeRevision: snapshot.bootstrap.scopeRevision,
            ...(effects.mutationStorage
              ? {
                  journal: createBrowserBudgetJournal(
                    effects.mutationStorage,
                    hostedPreferenceScope(
                      connection.projectReference,
                      snapshot.context,
                    ),
                  ),
                }
              : {}),
          });
        }
        if (
          snapshot.status === "ready" &&
          snapshot.bootstrap.instanceRole === "administrator" &&
          data &&
          effects.mutationStorage &&
          !instanceInvitations
        ) {
          const administrationClock = effects.now?.bind(effects) ?? Date.now;
          const administration: BrowserInstanceInvitationSession =
            createBrowserInstanceInvitationSession({
              context: snapshot.context,
              lifetime: scope.captureSession(snapshot.context).signal,
              projectReference: connection.projectReference,
              storage: effects.mutationStorage,
              data,
              readBatches,
              email: {
                connection,
                sessionId: selectedIdentity.sessionId,
                credentials: (signal) => currentAuth.credentials(signal),
                fetch: effects.fetch.bind(effects),
                now: () => new Date(administrationClock()).toISOString(),
              },
              invalidated(error) {
                if (
                  closed ||
                  bootstrap !== currentBootstrap ||
                  instanceInvitations !== administration
                )
                  return;
                instanceInvitations = undefined;
                if (error.code === "denied") {
                  // Losing administration does not revoke ordinary membership.
                  void currentBootstrap.refresh().catch(() => {});
                } else {
                  clearData();
                  publish({ status: "auth-error", connection, error });
                }
              },
            });
          instanceInvitations = administration;
        }
        if (
          snapshot.status === "ready" &&
          snapshot.bootstrap.instanceRole === "administrator" &&
          data &&
          effects.mutationStorage &&
          !instanceMemberResets
        ) {
          const administration: BrowserInstanceMemberReset =
            createBrowserInstanceMemberReset({
              context: snapshot.context,
              lifetime: scope.captureSession(snapshot.context).signal,
              projectReference: connection.projectReference,
              storage: effects.mutationStorage,
              data,
              readBatches,
              invalidated(error) {
                if (
                  closed ||
                  bootstrap !== currentBootstrap ||
                  instanceMemberResets !== administration
                )
                  return;
                instanceMemberResets = undefined;
                if (error.code === "denied") {
                  void currentBootstrap.refresh().catch(() => {});
                } else {
                  clearData();
                  publish({ status: "auth-error", connection, error });
                }
              },
            });
          instanceMemberResets = administration;
        }
        if (
          snapshot.status === "ready" &&
          data &&
          effects.mutationStorage &&
          !notifications
        ) {
          notifications = createPersonalNotificationsSession({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            projectReference: connection.projectReference,
            storage: effects.mutationStorage,
            data,
            readBatches,
            invalidated(error) {
              if (closed || bootstrap !== currentBootstrap) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
          });
        }
        if (
          snapshot.status === "ready" &&
          data &&
          budgets &&
          budgetNavigation &&
          effects.mutationStorage &&
          !personalSharing
        ) {
          const collection = budgets,
            navigation = budgetNavigation;
          personalSharing = createPersonalSharingSession({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            projectReference: connection.projectReference,
            storage: effects.mutationStorage,
            data,
            readBatches,
            async refreshAccess() {
              await Promise.all([
                collection.refresh(),
                ...(navigation.getSnapshot().confirmed
                  ? [navigation.refresh()]
                  : []),
              ]);
            },
            invalidated(error) {
              if (closed || bootstrap !== currentBootstrap) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
          });
        }
        if (
          snapshot.status === "ready" &&
          data &&
          portableRestore &&
          budgets &&
          effects.mutationStorage &&
          !restoreSetup
        ) {
          const captured = snapshot.context,
            lifetime = scope.captureSession(captured).signal,
            archive = portableRestore,
            jobs = data.restoreJobs,
            admission = data.restoreAdmission,
            collection = budgets,
            journal = createBrowserRestoreJournal(
              effects.mutationStorage,
              hostedPreferenceScope(connection.projectReference, captured),
            );
          restoreSetup = (adopt) => {
            scope.captureSession(captured);
            return createRestoreSetup({
              context: captured,
              lifetime,
              archive,
              jobs,
              admission,
              journal,
              adopt,
              async published() {
                await collection.refresh();
              },
            });
          };
        }
        if (
          snapshot.status === "ready" &&
          data &&
          recoveryCrypto &&
          !recoverySetup
        ) {
          const captured = snapshot.context;
          const keys = data.recoveryKeys;
          const crypto = recoveryCrypto;
          const lifetime = scope.captureSession(captured).signal;
          recoverySetup = (budgetId) => {
            scope.captureSession(captured);
            return createRecoverySetup({
              context: captured,
              budgetId,
              lifetime,
              keys,
              crypto,
            });
          };
        }
        if (
          snapshot.status === "ready" &&
          data &&
          budgetArchive &&
          effects.archiveDelivery &&
          effects.mutationStorage &&
          !budgetBackupSetup
        ) {
          const captured = snapshot.context,
            lifetime = scope.captureSession(captured).signal,
            activeData = data,
            archive = budgetArchive,
            delivery = effects.archiveDelivery,
            storage = effects.mutationStorage,
            slotOwner = {
              connectionId: captured.connectionId,
              generation: captured.generation,
              mode: captured.mode,
            },
            preferences = hostedPreferenceScope(
              connection.projectReference,
              captured,
            );
          budgetBackupSetup = (budgetId, retained = false) => {
            scope.captureSession(captured);
            const management = createBudgetBackupSetup({
              context: captured,
              budgetId,
              retained,
              lifetime,
              backups: activeData.backups,
              jobs: activeData.jobs,
              keys: activeData.recoveryKeys,
              journal: createBrowserBackupJournal(
                storage,
                preferences,
                budgetId,
              ),
              slots: {
                free: (wanted) => scope.hasDataSlots(slotOwner, wanted),
                released: (signal) => scope.dataSlotReleased(slotOwner, signal),
              },
              createId: () => crypto.randomUUID(),
            });
            const exporting = createBudgetExportSetup({
              context: captured,
              budgetId,
              lifetime,
              archive,
              delivery,
            });
            return {
              management,
              archive: exporting,
              dispose() {
                management.dispose();
                exporting.dispose();
              },
            };
          };
        }
        if (
          snapshot.status === "ready" &&
          recoveryCrypto &&
          personalArchive &&
          effects.archiveDelivery &&
          !personalExportSetup
        ) {
          const captured = snapshot.context;
          const crypto = recoveryCrypto;
          const archive = personalArchive;
          const delivery = effects.archiveDelivery;
          const lifetime = scope.captureSession(captured).signal;
          personalExportSetup = () => {
            scope.captureSession(captured);
            return createPersonalExportSetup({
              context: captured,
              lifetime,
              crypto,
              archive,
              delivery,
            });
          };
        }
        if (
          snapshot.status === "ready" &&
          budgets &&
          budgetNavigation &&
          effects.realtime &&
          !convergence &&
          data
        ) {
          const collection = budgets;
          const navigation = budgetNavigation;
          const sharing = personalSharing;
          const personalNotifications = notifications;
          const activeData = data;
          const lifetime = scope.captureSession(snapshot.context).signal;
          subscriptions = createHostedSubscriptions({
            configuration: {
              projectReference: connection.projectReference,
              publishableKey: connection.publishableKey,
              userId: snapshot.context.userId,
            },
            context: snapshot.context,
            scope,
            effects: {
              transport: effects.realtime.transport,
              credentials: (signal: AbortSignal) =>
                currentAuth.credentials(signal),
            },
          });
          // Budget reads can pass a change that the cursor has not reported yet, so
          // the next cursor read starts from the last one, never from the budgets.
          let cursorRevision = snapshot.bootstrap.scopeRevision;
          convergence = createCollectionConvergence({
            context: snapshot.context,
            lifetime,
            scope: { kind: "personal", id: snapshot.context.userId },
            revision: cursorRevision,
            subscriptions,
            refresh: async (signal) => {
              const revision = await readBatches.run(async () => {
                const cursor = await activeData.readChanges(
                  snapshot.context,
                  {
                    scope: { kind: "personal", id: snapshot.context.userId },
                    afterRevision: cursorRevision,
                  },
                  { signal },
                );
                if (closed || bootstrap !== currentBootstrap)
                  throw platformError("cancelled");
                if (
                  cursor.state === "resync" &&
                  cursor.reason === "revision-ahead"
                ) {
                  // An older server generation needs a fresh bootstrap baseline.
                  // Permit one automatic reset; recurring inconsistency requires
                  // an explicit bounded retry. The persistent write journal stays.
                  if (automaticResetUsed) {
                    clearData();
                    publish({
                      status: "auth-error",
                      connection,
                      error: platformError("retry_later"),
                    });
                  } else selectConnection(connection, true);
                  throw platformError("cancelled");
                }
                if (
                  cursor.state === "resync" ||
                  cursor.changes.some(
                    (change) => change.entityKind === "restore",
                  )
                ) {
                  // Restore can change session prerequisites as well as budgets.
                  // Missing cursor history may contain the same invalidation.
                  // The new bootstrap starts at the committed current revision.
                  selectConnection(connection, true);
                  throw platformError("cancelled");
                }
                // Hints contain no financial rows. Always use the existing mapped
                // snapshot read, including empty windows, to recheck revocation and
                // reconcile uncertain optimistic state without retiring its journal.
                const prerequisitesChanged =
                  cursor.state === "changes" &&
                  cursor.changes.some(
                    (change) => change.entityKind === "settings",
                  );
                // Changed session prerequisites must settle before dependent reads.
                // Their fan-out must not consume the bootstrap's admission slot.
                if (prerequisitesChanged) await currentBootstrap.refresh();
                if (closed || bootstrap !== currentBootstrap)
                  throw platformError("cancelled");
                await Promise.all([
                  collection.refresh(),
                  ...(navigation.getSnapshot().confirmed
                    ? [navigation.refresh()]
                    : []),
                ]);
                // A shared read can also be older than the cursor; advance only to both.
                const applied = collection.getSnapshot().scopeRevision;
                cursorRevision = Math.min(cursor.scopeRevision, applied);
                return applied;
              }, signal);
              if (closed || bootstrap !== currentBootstrap)
                throw platformError("cancelled");
              // Independent personal owners schedule after the cursor slot drains.
              const observed = await Promise.allSettled([
                personalNotifications?.refreshObserved(revision),
                (async () => {
                  // Role changes can replace this owner within the same session.
                  const administration = instanceInvitations;
                  try {
                    await administration?.refreshObserved(revision);
                  } catch (error) {
                    if (administration !== instanceInvitations) return;
                    throw error;
                  }
                })(),
                (async () => {
                  await sharing?.refreshObserved(revision);
                  await budgetSharing?.refreshObserved();
                })(),
              ]);
              const failure = observed.find(
                (result) => result.status === "rejected",
              );
              if (failure?.status === "rejected") throw failure.reason;
              return cursorRevision;
            },
            invalidated: (error) => {
              if (bootstrap !== currentBootstrap || closed) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
            ...(effects.realtime.foreground
              ? { foreground: effects.realtime.foreground }
              : {}),
          });
        }
        if (
          snapshot.status === "ready" &&
          data &&
          budgets &&
          effects.mutationStorage &&
          !budgetSharing
        ) {
          budgetSharing = createBudgetSharingSession({
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            projectReference: connection.projectReference,
            storage: effects.mutationStorage,
            data,
            budgets,
            readBatches,
            ...(subscriptions ? { subscriptions } : {}),
            ...(effects.realtime?.foreground
              ? { foreground: effects.realtime.foreground }
              : {}),
            invalidated(error) {
              if (closed || bootstrap !== currentBootstrap) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
          });
        }
        if (
          snapshot.status === "ready" &&
          !budgetAccounts &&
          budgetEntry &&
          data
        ) {
          budgetAccounts = createBudgetAccountSession({
            readBatches,
            invalidated: (error) => {
              if (bootstrap !== currentBootstrap || closed) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            entry: budgetEntry,
            data,
            ...(effects.mutationStorage
              ? {
                  journal: (budgetId: string) =>
                    createBrowserAccountJournal(
                      effects.mutationStorage!,
                      hostedPreferenceScope(
                        connection.projectReference,
                        snapshot.context,
                      ),
                      budgetId,
                    ),
                }
              : {}),
            ...(subscriptions ? { subscriptions } : {}),
            ...(effects.realtime?.foreground
              ? { foreground: effects.realtime.foreground }
              : {}),
          });
        }
        if (
          snapshot.status === "ready" &&
          !budgetCategories &&
          budgetEntry &&
          data
        ) {
          budgetCategories = createBudgetCategorySession({
            readBatches,
            invalidated: (error) => {
              if (bootstrap !== currentBootstrap || closed) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            entry: budgetEntry,
            data,
            ...(effects.mutationStorage
              ? {
                  journal: (budgetId: string) =>
                    createBrowserCategoryJournal(
                      effects.mutationStorage!,
                      hostedPreferenceScope(
                        connection.projectReference,
                        snapshot.context,
                      ),
                      budgetId,
                    ),
                }
              : {}),
            ...(subscriptions ? { subscriptions } : {}),
            ...(effects.realtime?.foreground
              ? { foreground: effects.realtime.foreground }
              : {}),
          });
        }
        if (
          snapshot.status === "ready" &&
          !budgetFlows &&
          budgetEntry &&
          data
        ) {
          budgetFlows = createBudgetFlowSession({
            readBatches,
            invalidated: (error) => {
              if (bootstrap !== currentBootstrap || closed) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            entry: budgetEntry,
            data,
            ...(effects.mutationStorage
              ? {
                  journal: (budgetId: string) =>
                    createBrowserFlowJournal(
                      effects.mutationStorage!,
                      hostedPreferenceScope(
                        connection.projectReference,
                        snapshot.context,
                      ),
                      budgetId,
                    ),
                }
              : {}),
            ...(subscriptions ? { subscriptions } : {}),
            ...(effects.realtime?.foreground
              ? { foreground: effects.realtime.foreground }
              : {}),
          });
        }
        if (
          snapshot.status === "ready" &&
          !budgetOccurrences &&
          budgetEntry &&
          data
        ) {
          budgetOccurrences = createBudgetOccurrenceSession({
            readBatches,
            invalidated: (error) => {
              if (bootstrap !== currentBootstrap || closed) return;
              clearData();
              publish({ status: "auth-error", connection, error });
            },
            context: snapshot.context,
            lifetime: scope.captureSession(snapshot.context).signal,
            entry: budgetEntry,
            data,
            ...(effects.mutationStorage
              ? {
                  journal: (budgetId: string) =>
                    createBrowserOccurrenceJournal(
                      effects.mutationStorage!,
                      hostedPreferenceScope(
                        connection.projectReference,
                        snapshot.context,
                      ),
                      budgetId,
                    ),
                }
              : {}),
            ...(subscriptions ? { subscriptions } : {}),
            ...(effects.realtime?.foreground
              ? { foreground: effects.realtime.foreground }
              : {}),
          });
        }
        if (
          snapshot.status === "ready" &&
          budgetOccurrences &&
          reportArchive &&
          recoveryCrypto &&
          effects.archiveDelivery &&
          !reportExportSetup
        ) {
          const captured = snapshot.context,
            source = budgetOccurrences,
            archive = reportArchive,
            crypto = recoveryCrypto,
            delivery = effects.archiveDelivery;
          const lifetime = scope.captureSession(captured).signal;
          reportExportSetup = () => {
            scope.captureSession(captured);
            return createReportExportSetup({
              context: captured,
              lifetime,
              archive,
              crypto,
              delivery,
              createId: () => globalThis.crypto.randomUUID(),
              captureRead(request) {
                if (budgetOccurrences !== source)
                  throw platformError("cancelled");
                return captureReportReadScope({
                  source,
                  expected: request,
                  lifetime,
                });
              },
            });
          };
        }
        publish({ ...snapshot, connection, identity: selectedIdentity });
      };
      unsubscribeBootstrap = currentBootstrap.subscribe(update);
      update();
      void currentBootstrap.ensure().catch(() => {});
    };
    provisioningOwnerAccess = createBrowserProvisioningOwnerAccess({
      connection,
      auth: currentAuth,
      renew() {
        // This closure outlives its selection; it must never clear a later one.
        const selected = () =>
          !closed &&
          !signingOut &&
          auth === currentAuth &&
          selection === connection;
        if (!selected()) throw platformError("cancelled");
        // Without an Auth session there is nothing to retire or start, and nothing is
        // published. The refusal says why: only a signed-out client means "sign in".
        const current = currentAuth.getSnapshot();
        if (current.status === "error") throw current.error;
        if (current.status !== "authenticated")
          throw platformError(
            current.status === "signed-out" ? "unauthenticated" : "retry_later",
          );
        // A repeated SIGNED_IN keeps its earlier generation, so retire it here
        // and let the current Auth session start a new scope and bootstrap owner.
        clearData();
        changed();
        const owned = bootstrap;
        // A listener may have replaced the selection while the new state published.
        if (!selected()) throw platformError("cancelled");
        // `changed` starts a generation for every authenticated session, so this is not
        // expected; if it ever happens nothing is known, which is a retry and not a sign-in.
        if (!owned) throw platformError("retry_later");
        // Its own read: the owner refuses once this generation is replaced or retired.
        return owned;
      },
    });
    unsubscribeAuth = currentAuth.subscribe(changed);
    changed();
  }
  function signOut(): Promise<void> {
    if (signingOut) return signingOut;
    let currentAuth: HostedAuth;
    try {
      currentAuth = activeAuth();
    } catch (error) {
      return Promise.reject(error);
    }
    const connection = selection;
    retireOwnerRecovery();
    retireMemberResetRedemption();
    retireAdmission();
    clearData();
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const settled = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const operation = settled.finally(() => {
      if (!closed && auth === currentAuth && selection === connection)
        select(connection);
      if (signingOut === operation) signingOut = undefined;
    });
    signingOut = operation;
    // Start synchronous credential deletion before notifying reentrant consumers.
    void currentAuth.signOut().then(resolve, reject);
    if (connection && auth === currentAuth)
      publish({ status: "signed-out", connection });
    return operation;
  }

  const stopStorage = effects.storageChanges?.((key) => {
    if (!selection || !auth || signingOut || closed) return;
    const selectedKey = `essential-budget:auth:${selection.projectReference}`;
    if (key !== null && key !== selectedKey) return;
    try {
      if (effects.storage.getItem(selectedKey) === null)
        void signOut().catch(() => {});
    } catch {
      retireOwnerRecovery();
      retireMemberResetRedemption();
      clearData();
      publish({
        status: "auth-error",
        connection: selection,
        error: platformError("retry_later"),
      });
    }
  });
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      if (closed) return () => {};
      listeners.add(listener);
      events.addEventListener("change", listener);
      return () => {
        listeners.delete(listener);
        events.removeEventListener("change", listener);
      };
    },
    select,
    disconnect() {
      if (closed) return;
      clearSelection();
      publish({ status: "unselected" });
    },
    async signIn(input: unknown) {
      await activeAuth().signIn(input);
    },
    signOut,
    /** The sign-out still waiting for its reply; owners are refused until it settles. */
    signOutInProgress: () => signingOut,
    /**
     * Ordinary owner sign-in for a public provisioning handoff, verified by a bootstrap
     * generation started after that sign-in. See `browser-provisioning-owner-access.ts`.
     */
    async signInProvisionedOwner(
      handoff: unknown,
      password: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      activeAuth();
      if (!provisioningOwnerAccess) throw platformError("retry_later");
      return provisioningOwnerAccess.signIn(handoff, password, options);
    },
    /**
     * Guided recovery after a reload or a return to setup: repeats the owner verification
     * from the Auth session already present, through a new bootstrap generation. It never
     * reads a stored outcome. `unauthenticated` means the owner must sign in.
     */
    async verifyProvisionedOwner(
      handoff: unknown,
      options: { signal?: AbortSignal } = {},
    ) {
      activeAuth();
      if (!provisioningOwnerAccess) throw platformError("retry_later");
      return provisioningOwnerAccess.verify(handoff, options);
    },
    ownerRecovery() {
      activeAuth();
      if (!ownerRecovery) throw platformError("retry_later");
      return ownerRecovery.current();
    },
    memberReset() {
      activeAuth();
      if (!memberResetRedemption) throw platformError("retry_later");
      return memberResetRedemption.current();
    },
    admission() {
      activeAuth();
      if (!instanceAdmission) throw platformError("retry_later");
      return instanceAdmission.current();
    },
    admissionRecoveryError() {
      return instanceAdmission?.getRecoveryError() ?? false;
    },
    reconnectAfterAdmission(requestId: unknown) {
      const currentAuth = activeAuth(),
        admission = instanceAdmission,
        connection = selection;
      if (!admission || !connection) throw platformError("retry_later");
      admission.requireAccepted(requestId);
      if (
        closed ||
        signingOut ||
        auth !== currentAuth ||
        selection !== connection ||
        instanceAdmission !== admission
      )
        throw platformError("cancelled");
      select(connection);
    },
    async refresh(options: { signal?: AbortSignal } = {}) {
      if (closed || !bootstrap || state.status !== "ready")
        throw platformError("cancelled");
      await bootstrap.refresh(options);
    },
    async retry() {
      if (closed) throw platformError("cancelled");
      if (bootstrap) {
        await bootstrap.retry();
        return;
      }
      if (selection) select(selection);
    },
    ready() {
      if (
        closed ||
        !data ||
        !restoreImages ||
        !restoreStage ||
        !personalImages ||
        !personalExport ||
        !budgets ||
        !home ||
        !budgetNavigation ||
        !timezone ||
        !budgetEntry ||
        !budgetAccounts ||
        !budgetCategories ||
        !budgetFlows ||
        !budgetOccurrences ||
        state.status !== "ready"
      )
        throw platformError("unauthenticated");
      scope.captureSession(state.context);
      return {
        data,
        restoreImages,
        restoreStage,
        portableRestore,
        personalImages,
        personalExport,
        personalArchive,
        budgets,
        home,
        ...(personalSharing ? { personalSharing } : {}),
        ...(notifications ? { notifications } : {}),
        ...(instanceInvitations ? { instanceInvitations } : {}),
        ...(instanceMemberResets ? { instanceMemberResets } : {}),
        ...(budgetSharing ? { budgetSharing } : {}),
        budgetNavigation,
        timezone,
        budgetEntry,
        budgetAccounts,
        budgetCategories,
        budgetFlows,
        budgetOccurrences,
        recoverySetup,
        personalExportSetup,
        budgetBackupSetup,
        reportExportSetup,
        restoreSetup,
        convergence,
        context: state.context,
        bootstrap: state.bootstrap,
      };
    },
    dispose() {
      if (closed) return;
      closed = true;
      clearSelection();
      state = Object.freeze({ status: "unselected" });
      events.dispatchEvent(new Event("change"));
      stopStorage?.();
      for (const listener of listeners)
        events.removeEventListener("change", listener);
      listeners.clear();
    },
  };
}
export type BrowserSession = ReturnType<typeof createBrowserSession>;
