import { z } from "zod";
import {
  countSchema,
  DomainError,
  instantSchema,
  uuidSchema,
} from "./primitives.js";
import { archiveJobSchema } from "./archive-staging.js";
import { archiveDeliveryOfferSchema } from "./archive-delivery.js";
import {
  recoveryKeyMaterialSchema,
  decodeRecoveryIdentity,
} from "./recovery-keys.js";
import { reportTableSchema } from "./report-table.js";
import { reportWorkbookLabelsSchema } from "./report-workbook.js";
import {
  reportArchiveReceiptSchema,
  reportManifestMaxBytes,
} from "./report-archive.js";
import { platformErrorSchema, type PlatformError } from "./errors.js";
import type { budgetPermissionSchema } from "./budgets.js";

const capture = {
  budgetId: uuidSchema,
  scopeRevision: countSchema,
  table: reportTableSchema,
};
/** Captured feature reads, never caller-supplied permission grants. The parent
 * must bind this revision to its actual current budget collection. */
export const reportExportInputSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("csv"), ...capture }),
    z.strictObject({
      kind: z.literal("xlsx"),
      ...capture,
      labels: reportWorkbookLabelsSchema,
    }),
  ])
  .refine((value) => value.table.title.length <= reportManifestMaxBytes);
export type ReportExportInput = z.infer<typeof reportExportInputSchema>;

/** Read the actual scoped collection, not a permission flag from a form. Any
 * changed revision requires a fresh explicit capture, never a silent rebase. */
export function requireReportReadScope(
  expected: Pick<ReportExportInput, "budgetId" | "scopeRevision">,
  current: {
    budgetId: string;
    scopeRevision: number;
    latestRevision: number;
    closed: boolean;
    status: "loading" | "ready" | "denied" | "error" | "closed";
    permission: z.infer<typeof budgetPermissionSchema> | null;
    error: PlatformError | null;
    recoveryError: boolean;
    refreshing: boolean;
    pending: readonly unknown[];
  },
): void {
  if (current.closed || current.budgetId !== expected.budgetId)
    throw new DomainError("cancelled");
  if (current.error) throw new DomainError(current.error.code);
  if (current.permission === null) throw new DomainError("denied");
  if (
    current.status !== "ready" ||
    current.recoveryError ||
    current.refreshing ||
    current.pending.length > 0 ||
    current.scopeRevision !== expected.scopeRevision ||
    current.scopeRevision < current.latestRevision
  )
    throw new DomainError("retry_later");
}

/** Only protected key material crosses the archive Worker boundary. */
export const reportWorkerStartSchema = z
  .strictObject({
    operation: z.literal("start"),
    job: archiveJobSchema,
    input: reportExportInputSchema,
    key: recoveryKeyMaterialSchema,
    createdAt: instantSchema,
  })
  .refine(
    (value) =>
      value.job.state === "active" && value.job.owner.mode === "hosted",
  );
export type ReportWorkerStart = z.infer<typeof reportWorkerStartSchema>;
export const reportWorkerCancelSchema = z.strictObject({
  operation: z.literal("cancel"),
  jobId: uuidSchema,
});
export const reportWorkerNoticeSchema = z.discriminatedUnion("state", [
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("progress"),
    sequence: countSchema.positive(),
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("ready"),
    kind: z.enum(["csv", "xlsx"]),
    offer: archiveDeliveryOfferSchema,
    receipt: reportArchiveReceiptSchema,
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("complete"),
    delivery: z.enum(["delivered", "cancelled"]),
    cleanup: z.enum(["complete", "pending", "foreign"]),
  }),
  z.strictObject({
    jobId: uuidSchema,
    state: z.literal("failed"),
    error: platformErrorSchema,
  }),
]);
export type ReportWorkerNotice = z.infer<typeof reportWorkerNoticeSchema>;

/** Reject a wrong job/profile/key/size before exposing a download capability. */
export function requireReportWorkerReady(
  value: unknown,
  command: ReportWorkerStart,
) {
  const bound = reportWorkerStartSchema.parse(command);
  const notice = reportWorkerNoticeSchema.parse(value);
  if (
    notice.state !== "ready" ||
    notice.jobId !== bound.job.id ||
    notice.kind !== bound.input.kind ||
    notice.offer.id !== bound.job.id ||
    notice.offer.kind !== "report" ||
    notice.offer.bytes !== notice.receipt.bytes ||
    notice.receipt.key.sha256 !== bound.key.identitySha256 ||
    notice.receipt.key.bytes !==
      decodeRecoveryIdentity(bound.key.encryptedIdentity).length
  )
    throw new DomainError("recovery_invalid");
  return notice;
}
