import type { ImageVerification } from "@essential-budget/core/files";
import type { RestoreAdmission } from "@essential-budget/core/restore-intent";
import type {
  PersonalExportRequest,
  PersonalExportResult,
} from "@essential-budget/core/personal-export";
import type {
  RestoreImageRequest,
  RestoreImageWork,
} from "@essential-budget/core/portable-restore-image";
import type { ImageMetadata } from "@essential-budget/core/images";
import type {
  RestoreCommitRequest,
  RestoreCommitReceipt,
  RestoreJobReadRequest,
  RestoreJobResult,
} from "@essential-budget/core/restore-jobs";
import type {
  RestoreStageRequest,
  RestoreStageResult,
} from "@essential-budget/core/restore-staging";
import type {
  BackupExportRequest,
  BackupExportResult,
} from "@essential-budget/core/backup-export-metadata";
import type {
  BackupDownloadLeaseRequest,
  BackupDownloadLeaseResult,
} from "@essential-budget/core/backup-download-lease";
import type {
  RecoveryKeyRotation,
  RecoveryKeyRotationReceipt,
} from "@essential-budget/core/recovery-rotation";
import type {
  RecoveryKeyReadRequest,
  RecoveryKeyReadResult,
  RecoveryKeyEnrollment,
  RecoveryKeyEnrollmentReceipt,
} from "@essential-budget/core/recovery-enrollment";
import type {
  ConnectionContext,
  LocalStartupProgress,
  PlatformInformation,
  SessionContext,
  SubscriptionRequest,
  ChangeEnvelope,
  ReconciliationReason,
  JobReadRequest,
  JobCancelRequest,
  JobStatus,
  JobCancellationResult,
  PlatformError,
  ImageUploadRequest,
  ImageUploadTicket,
  ImageObjectRequest,
  ConfirmedImage,
  PersonalSecretRequest,
  PersonalSecretStatus,
  PersonalSecretAuthorizationRequest,
  PersonalSecretAuthorization,
  PersonalSecretConsume,
  PersonalSecretStore,
  JobScheduleRead,
  JobScheduleUpdate,
  JobSchedule,
  JobScheduleResult,
  FileSelectionRequest,
  FileSelectionResult,
  FileGrantRequest,
  SelectedImageImport,
  NotificationPermission,
  NotificationDeliveryRequest,
  NotificationDeliveryResult,
  BackupListRequest,
  BackupGenerationPage,
  BackupJobPage,
  BackupReadRequest,
  BackupGeneration,
  BackupCreateRequest,
  BackupVerifyRequest,
  BackupDownloadRequest,
  BackupRestoreRequest,
  BackupOperationReceipt,
} from "@essential-budget/core";

/** Connection context is the explicit exception before bootstrap establishes identity. */
export interface PlatformInformationCapability {
  read(
    context: ConnectionContext,
    options?: CapabilityOptions,
  ): Promise<PlatformInformation>;
}

export interface CapabilityOptions {
  signal?: AbortSignal;
}

/** Disposal must release underlying listeners even after scope cancellation. */
export interface ChangeSubscription {
  dispose(): Promise<void>;
}

/** Hints request authorized reconciliation; they never confirm a mutation. */
export interface SubscriptionCapability {
  subscribe(
    context: SessionContext,
    request: SubscriptionRequest,
    observer: {
      change(envelope: ChangeEnvelope): void;
      reconcile(reason: ReconciliationReason): void;
      error(error: PlatformError): void;
    },
    options?: CapabilityOptions,
  ): Promise<ChangeSubscription>;
}

/** Workers and feature-specific enqueue commands remain separate capabilities. */
export interface JobCapability {
  read(
    context: SessionContext,
    request: JobReadRequest,
    options?: CapabilityOptions,
  ): Promise<JobStatus>;
  cancel(
    context: SessionContext,
    request: JobCancelRequest,
    options?: CapabilityOptions,
  ): Promise<JobCancellationResult>;
}

/** Implementations validate bytes and committed metadata before returning content. */
export interface ImageFilesCapability {
  importSelection(
    context: SessionContext,
    request: SelectedImageImport,
    options?: CapabilityOptions,
  ): Promise<ConfirmedImage>;
  prepare(
    context: SessionContext,
    request: ImageUploadRequest,
    options?: CapabilityOptions,
  ): Promise<ImageUploadTicket>;
  upload(
    context: SessionContext,
    ticket: ImageUploadTicket,
    bytes: Uint8Array,
    options?: CapabilityOptions,
  ): Promise<ConfirmedImage>;
  read(
    context: SessionContext,
    request: ImageObjectRequest,
    options?: CapabilityOptions,
  ): Promise<{ image: ConfirmedImage; bytes: Uint8Array }>;
  retire(
    context: SessionContext,
    request: ImageObjectRequest,
    options?: CapabilityOptions,
  ): Promise<true>;
}

/** No method returns plaintext credentials. Authorization receipts are ephemeral. */
export interface PersonalSecretsCapability {
  status(
    context: SessionContext,
    request: PersonalSecretRequest,
    options?: CapabilityOptions,
  ): Promise<PersonalSecretStatus>;
  authorize(
    context: SessionContext,
    request: PersonalSecretAuthorizationRequest,
    options?: CapabilityOptions,
  ): Promise<PersonalSecretAuthorization>;
  store(
    context: SessionContext,
    request: PersonalSecretStore,
    options?: CapabilityOptions,
  ): Promise<PersonalSecretStatus>;
  remove(
    context: SessionContext,
    request: PersonalSecretConsume,
    options?: CapabilityOptions,
  ): Promise<PersonalSecretStatus>;
}

export interface SchedulingCapability {
  read(
    context: SessionContext,
    request: JobScheduleRead,
    options?: CapabilityOptions,
  ): Promise<JobSchedule>;
  update(
    context: SessionContext,
    request: JobScheduleUpdate,
    options?: CapabilityOptions,
  ): Promise<JobScheduleResult>;
}

/** Selection requires user action; grants expire with the captured session scope. */
export interface DialogsCapability {
  select(
    context: SessionContext,
    request: FileSelectionRequest,
    options?: CapabilityOptions,
  ): Promise<FileSelectionResult>;
  release(context: SessionContext, request: FileGrantRequest): Promise<void>;
}

export interface NotificationsCapability {
  permission(
    context: SessionContext,
    options?: CapabilityOptions,
  ): Promise<NotificationPermission>;
  /** Invoke from an explicit user gesture, never automatic bootstrap. */
  requestPermission(
    context: SessionContext,
    options?: CapabilityOptions,
  ): Promise<NotificationPermission>;
  deliver(
    context: SessionContext,
    request: NotificationDeliveryRequest,
    options?: CapabilityOptions,
  ): Promise<NotificationDeliveryResult>;
}

/** Receipts acknowledge durable work, not successful verification or recovery.
 * Passphrases must remain ephemeral and never enter persisted job parameters. */
export interface BackupsCapability {
  read(
    context: SessionContext,
    request: BackupReadRequest,
    options?: CapabilityOptions,
  ): Promise<BackupGeneration>;
  create(
    context: SessionContext,
    request: BackupCreateRequest,
    options?: CapabilityOptions,
  ): Promise<BackupOperationReceipt>;
  verify(
    context: SessionContext,
    request: BackupVerifyRequest,
    options?: CapabilityOptions,
  ): Promise<BackupOperationReceipt>;
  download(
    context: SessionContext,
    request: BackupDownloadRequest,
    options?: CapabilityOptions,
  ): Promise<BackupOperationReceipt>;
  restore(
    context: SessionContext,
    request: BackupRestoreRequest,
    options?: CapabilityOptions,
  ): Promise<BackupOperationReceipt>;
}

/** A temporary generation hold; this does not itself download or verify an archive. */
export interface BackupDownloadLeaseCapability {
  lease(
    context: SessionContext,
    request: BackupDownloadLeaseRequest,
    options?: CapabilityOptions,
  ): Promise<BackupDownloadLeaseResult>;
}

/** Implemented hosted management; archive verification/download/restore remain separate. */
export interface BackupManagementCapability extends Pick<
  BackupsCapability,
  "read" | "create"
> {
  list(
    context: SessionContext,
    request: BackupListRequest,
    options?: CapabilityOptions,
  ): Promise<BackupGenerationPage>;
  jobs(
    context: SessionContext,
    request: BackupListRequest,
    options?: CapabilityOptions,
  ): Promise<BackupJobPage>;
}

/** Connection-scoped hints only; progress never establishes identity or recovery. */
export interface LocalStartupProgressCapability {
  read(
    context: ConnectionContext,
    options?: CapabilityOptions,
  ): Promise<LocalStartupProgress>;
}

/** Hosted budget owners enroll encrypted identities; secret phrases never cross this boundary. */
export interface RecoveryKeysCapability {
  read(
    context: SessionContext,
    request: RecoveryKeyReadRequest,
    options?: CapabilityOptions,
  ): Promise<RecoveryKeyReadResult>;
  enroll(
    context: SessionContext,
    request: RecoveryKeyEnrollment,
    options?: CapabilityOptions,
  ): Promise<RecoveryKeyEnrollmentReceipt>;
  rotate(
    context: SessionContext,
    request: RecoveryKeyRotation,
    options?: CapabilityOptions,
  ): Promise<RecoveryKeyRotationReceipt>;
}

/** Read immutable captured metadata while the current user holds the generation. */
export interface BackupExportMetadataCapability {
  read(
    context: SessionContext,
    request: BackupExportRequest,
    options?: CapabilityOptions,
  ): Promise<BackupExportResult>;
}

/** Isolated restore preparation; publication is a separate durable operation. */
export interface RestoreStagingCapability {
  stage(
    context: SessionContext,
    request: RestoreStageRequest,
    options?: CapabilityOptions,
  ): Promise<RestoreStageResult>;
}

/** Durable restore submission and correlated completion under the current session. */
export interface RestoreAdmissionCapability {
  resolve(
    context: SessionContext,
    request: RestoreCommitRequest,
    options?: CapabilityOptions,
  ): Promise<RestoreAdmission>;
}

export interface RestoreJobsCapability {
  commit(
    context: SessionContext,
    request: RestoreCommitRequest,
    options?: CapabilityOptions,
  ): Promise<RestoreCommitReceipt>;
  read(
    context: SessionContext,
    request: RestoreJobReadRequest,
    options?: CapabilityOptions,
  ): Promise<RestoreJobResult>;
}

/** Bounded immutable image upload with current-user restore confirmation. */
export interface RestoreImagesCapability {
  upload(
    context: SessionContext,
    request: RestoreImageRequest,
    image: {
      bytes: Uint8Array<ArrayBuffer>;
      mimeType: ImageMetadata["mimeType"];
    },
    options?: CapabilityOptions,
  ): Promise<RestoreImageWork>;
}

/** Coherent personal capture, bounded reads and explicit disposal for portable export. */
export interface PersonalExportsCapability {
  execute(
    context: SessionContext,
    request: PersonalExportRequest,
    options?: CapabilityOptions,
  ): Promise<PersonalExportResult>;
}

/** Current-session personal image signing and exact captured byte reads. */
export interface PersonalImageDownloadsCapability {
  read(
    context: SessionContext,
    image: ImageVerification,
    options?: CapabilityOptions,
  ): Promise<Uint8Array<ArrayBuffer>>;
}
