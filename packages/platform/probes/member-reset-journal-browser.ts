/** Test-only entry for native browser Storage; absent from application composition. */
import { createBrowserInstanceMemberResetJournal } from "../src/instance-member-reset-journal.js";
const probe = { create: createBrowserInstanceMemberResetJournal };
export type MemberResetJournalBrowserProbe = typeof probe;
Object.defineProperty(globalThis, "__EB_MEMBER_RESET_JOURNAL__", {
  value: probe,
});
