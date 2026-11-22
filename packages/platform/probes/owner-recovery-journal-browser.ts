/** Test-only entry for native browser Storage; absent from application composition. */
import { createBrowserInstanceOwnerRecoveryJournal } from "../src/instance-owner-recovery-journal.js";
const probe = { create: createBrowserInstanceOwnerRecoveryJournal };
export type OwnerRecoveryJournalBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_OWNER_RECOVERY_JOURNAL__", {
  value: probe,
});
