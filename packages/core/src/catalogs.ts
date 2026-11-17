import type { DomainErrorCode } from "./primitives.js";
import type { TranslationOf } from "./localization.js";

export const commonEn = {
  groupEmailSettingsResend: "Resend",
  groupEmailSettingsSmtp: "SMTP",
  groupEmailSettingsTls: "TLS",
  groupEmailSettingsStarttls: "STARTTLS",
  groupEmailSettingsTitle: "Email settings",
  groupEmailSettingsHelp:
    "Set up optional group invitation emails. Saving settings does not send a message. Copied invitation links remain available.",
  groupEmailSettingsCurrent: "Current settings",
  groupEmailSettingsNone: "Invitation email has not been configured.",
  groupEmailSettingsDeployment:
    "Invitation email uses the settings supplied with this group’s hosting.",
  groupEmailSettingsActive:
    "Invitation email uses this group’s saved settings.",
  groupEmailSettingsDisabled: "Invitation email is disabled for this group.",
  groupEmailSettingsConfigure: "Set up email",
  groupEmailSettingsReplace: "Replace email settings",
  groupEmailSettingsSave: "Save email settings",
  groupEmailSettingsDisable: "Disable invitation email",
  groupEmailSettingsDisableConfirm:
    "Disable future invitation emails for this group? Earlier emails are unaffected. Hosting defaults will stay disabled until you explicitly save new settings.",
  groupEmailSettingsRefresh: "Refresh current settings",
  groupEmailSettingsRefreshNeeded:
    "Refresh current settings before making another change.",
  groupEmailSettingsReadError:
    "Current settings could not be checked. Refresh to try again.",
  groupEmailSettingsChanged:
    "The reviewed settings changed. Go back and refresh before making a new choice.",
  groupEmailSettingsCredentialsHelp:
    "Enter the complete provider credentials for this save. Existing credentials are never displayed. The form clears them after each save attempt or when closed.",
  groupEmailSettingsProvider: "Email provider",
  groupEmailSettingsSender: "Verified sender email",
  groupEmailSettingsSenderHelp:
    "Use a sender verified by your provider. Enter a lowercase email address, up to 254 characters.",
  groupEmailSettingsGroup: "Group name in emails",
  groupEmailSettingsGroupHelp:
    "The name recipients will see, up to 120 characters.",
  groupEmailSettingsSite: "Invitation website",
  groupEmailSettingsSiteHelp:
    "The HTTPS site where recipients open invitations. Use its origin without a path, trailing slash, query or fragment.",
  groupEmailSettingsApiKey: "Resend API key",
  groupEmailSettingsApiKeyHelp:
    "Paste the complete key starting with re_, from 8 to 256 characters. Spaces are not removed.",
  groupEmailSettingsHost: "SMTP hostname",
  groupEmailSettingsHostHelp:
    "Use the provider’s lowercase server name, such as smtp.example.com.",
  groupEmailSettingsPort: "SMTP port",
  groupEmailSettingsPortHelp:
    "Use the provider’s supported port, from 1 to 65535. Ports 25 and 587 are unavailable. TLS commonly uses 465; some providers offer STARTTLS on 2525.",
  groupEmailSettingsSecurity: "Connection security",
  groupEmailSettingsUsername: "SMTP username",
  groupEmailSettingsUsernameHelp:
    "Enter the exact provider username, up to 1024 characters. Spaces are preserved.",
  groupEmailSettingsPassword: "SMTP password",
  groupEmailSettingsPasswordHelp:
    "Paste the complete provider password, up to 4096 characters. Spaces are preserved.",
  groupEmailSettingsFieldError: "Check {{field}} using the guidance above.",
  groupEmailSettingsHistory: "Earlier settings changes",
  groupEmailSettingsHistoryHelp:
    "These results describe earlier save attempts. Only Current settings shows what is active now. Checking an original never saves settings again.",
  groupEmailSettingsNoHistory:
    "No settings changes are saved for this administrator on this device.",
  groupEmailSettingsAttempt: "Settings change {{number}}",
  groupEmailSettingsConfigureAction: "Save provider settings",
  groupEmailSettingsDisableAction: "Disable invitation email",
  groupEmailSettingsRecorded: "This original settings change was saved.",
  groupEmailSettingsRecordedAt: "Saved: {{when}}",
  groupEmailSettingsUnknown:
    "The result of this attempt is unknown. Check the original before entering credentials for a new change.",
  groupEmailSettingsAbsent:
    "No saved result is recorded for this original yet. A delayed request may still finish. Check again later; a new change requires a fresh review and credential entry.",
  groupEmailSettingsCheckOriginal: "Check original settings change",
  groupEmailSettingsUnsaved:
    "This change was confirmed, but its receipt has not been saved on this device.",
  groupEmailSettingsSaveReceipt: "Save this receipt",
  groupEmailSettingsRecoveryError:
    "Some saved history could not be read or saved. Reload history or save a displayed receipt before making a new change.",
  groupEmailSettingsReloadHistory: "Reload settings history",
  ownerRecoveryTitle: "Recover group owner access",
  ownerRecoveryIntroduction:
    "Recover an existing group administrator account using your Supabase project management access. You can start without email delivery or an earlier sign-in. This does not create an account or change anyone’s role.",
  ownerRecoveryProject: "Supabase project: {{project}}",
  ownerRecoveryFind: "Find administrator account",
  ownerRecoveryEmail: "Administrator email",
  ownerRecoveryToken: "Supabase Management access token",
  ownerRecoveryTokenHelp:
    "Use a token authorized to read this project and reveal its secret API keys. A project key or your group password will not work. The token is used for this request and is not saved by the app. Paste it again for each lookup, new code or original-request check.",
  ownerRecoveryShowToken: "Show access token",
  ownerRecoverySelected: "Selected administrator: {{email}}",
  ownerRecoveryMissing: "No administrator account matches this email address.",
  ownerRecoveryIneligible:
    "This account is not an active group administrator eligible for owner recovery.",
  ownerRecoveryReplace:
    "A new code replaces earlier codes for this account. The password changes only when the code is used to complete recovery.",
  ownerRecoveryCheckHelp:
    "Check the original code request for {{email}} using current project management access. This does not create another code or change a password.",
  ownerRecoveryOriginalOnly:
    "This code request has a saved original. Close this form and check that original request below before creating another code.",
  ownerRecoveryNoHistory:
    "No owner recovery code requests are saved for this group connection on this device.",
  ownerRecoveryIssued:
    "This original code request was recorded. It does not confirm a password change or that the code is still usable.",
  ownerRecoveryCodeHelp:
    "Select and copy the complete code. Choose Use a reset code to set a new password, then sign in again. If recovering access for someone else, send the code privately to that administrator. Closing this recovery page removes your copy of the code.",
  memberResetAdminTitle: "Member password recovery",
  memberResetAdminIntroduction:
    "Find an active group member and create a temporary code for them to choose a new password. Group owner recovery is a separate process.",
  memberResetAdminFindMember: "Find member",
  memberResetAdminSelected: "Selected member: {{email}}",
  memberResetAdminMissing: "No group member matches this email address.",
  memberResetAdminAmbiguous:
    "More than one account matches this address. Resolve the duplicate accounts before creating a reset code.",
  memberResetAdminIneligible:
    "This account is not an active ordinary member eligible for this recovery process.",
  memberResetAdminCreate: "Create a new reset code",
  memberResetAdminViewCode: "View reset code",
  memberResetAdminCodeHelp:
    "Select and copy the complete code, then send it privately to this member. They must choose Use a reset code on the group sign-in screen. Closing this recovery page removes your copy of the code.",
  memberResetAdminExpires: "Expires: {{when}}",
  memberResetAdminHistory: "Earlier code requests",
  memberResetAdminNoHistory:
    "No code requests are saved for this administrator on this device.",
  memberResetAdminIssued:
    "This original code request was recorded. It does not confirm that the member changed their password or that the code is still usable.",
  memberResetAdminAbsent:
    "No receipt is recorded for this original request yet. Check the original again later.",
  memberResetAdminUnknown:
    "The result of this original code request is unknown. Check the original before creating another code.",
  memberResetAdminNoMaterial:
    "The code is no longer available in this view. Saved history cannot recreate it.",
  memberResetAdminCheckGrant: "Check original code request",
  memberResetAdminConfirm:
    "Create a temporary password reset code for {{email}}? It expires after 30 minutes.",
  memberResetAdminReplaceWarning:
    "A new code replaces earlier codes for this member. Their password changes only when they use the code to complete recovery.",

  memberResetTitle: "Password recovery",
  memberResetGroup: "Group: {{name}}",
  memberResetIntroduction:
    "Use a temporary code from your group administrator to choose a new password. You can also check an earlier reset attempt.",
  memberResetUseCode: "Use a reset code",
  memberResetSetPassword: "Set new password",
  memberResetCheckOriginal: "Check original attempt",
  memberResetOriginalFormTitle: "Check an earlier reset",
  memberResetNewFormTitle: "Choose a new password",
  memberResetCode: "Temporary reset code",
  memberResetCodeHelp:
    "Paste the complete code for this group. Keep it private and use it only on this recovery screen.",
  memberResetOriginalCodeHelp:
    "Paste the same code used for this attempt. This only checks its recorded result and does not change your password.",
  memberResetNewPassword: "New password",
  memberResetPasswordHelp:
    "Choose a new password for this group. The group’s password requirements apply. You can paste a password from your password manager.",
  memberResetShowPassword: "Show password",
  memberResetUseOriginal:
    "An earlier attempt is saved. Close this form and check that original attempt below before using another code.",
  memberResetReloadHistory: "Reload saved attempts",
  memberResetStorageError:
    "Some saved history could not be read or saved. Reload the saved attempts, or save any displayed result that still needs saving.",
  memberResetHistory: "Earlier reset attempts",
  memberResetNoHistory:
    "No reset attempts are saved for this account on this device.",
  memberResetAttempt: "Reset attempt {{number}}",
  memberResetCommitted:
    "This original reset was completed. Sign in with your current password to confirm access.",
  memberResetRefused:
    "This original reset was refused. Ask your group administrator for a new code if you still need help.",
  memberResetAttempting:
    "This original attempt has no final result yet. Check it again later.",
  memberResetAbsent:
    "No result is recorded for this original attempt yet. A delayed request may still finish. Check it again later.",
  memberResetUnknown:
    "The result of this original attempt is unknown. Check it with the same reset code.",
  memberResetUnsaved:
    "This result is visible now but has not been saved on this device.",
  memberResetRepairStorage: "Save this result",
  memberResetSignInAgain: "Sign in again",
  memberResetRetired:
    "This recovery view has closed. Open password recovery again for the selected group and account.",
  memberResetUnavailable:
    "Password recovery is unavailable in this connection.",

  groupInvitationEmailInvalidRecipient:
    "Enter one valid email address of no more than 254 characters.",
  groupInvitationSendEmail: "Send invitation email",
  groupInvitationEmailConsent:
    "This email contains a single-use invitation link. Send it only to someone you want to join this group.",
  groupInvitationEmailOptional:
    "Email delivery must be configured for this group. You can also copy the invitation link.",
  groupInvitationEmailRecipient: "Recipient email",
  groupInvitationEmailLanguage: "Email language",
  groupInvitationEmailEnglish: "English",
  groupInvitationEmailSpanish: "Spanish",
  groupInvitationEmailRepeatWarning:
    "If an earlier delivery was not confirmed, check that attempt before sending again to avoid duplicate email.",
  groupInvitationEmailHistory: "Invitation emails",
  groupInvitationEmailHistoryHelp:
    "Checking an original result never sends another email. Provider acceptance does not confirm inbox delivery or group membership.",
  groupInvitationEmailTo: "Email to {{recipient}}",
  groupInvitationEmailSending: "Sending invitation email…",
  groupInvitationEmailChecking: "Checking the original result…",
  groupInvitationEmailAttempting:
    "The original delivery attempt is still in progress. Check its result shortly.",
  groupInvitationEmailAccepted: "The email provider accepted the message.",
  groupInvitationEmailRejected:
    "The email was not sent. Check the email settings or copy the invitation link.",
  groupInvitationEmailUnknown:
    "Delivery could not be confirmed. Check the original result before deciding whether to send again.",
  groupInvitationEmailAbsent:
    "No original attempt was found. An earlier request may still be finishing. Check again before deciding whether to send another email.",
  groupInvitationEmailRecoveryError:
    "This browser could not read or save email recovery information. Check saved actions before sending another email.",
  groupInvitationEmailSaveError:
    "The result was confirmed, but this browser could not save it. Keep this page open and check the original result to try saving it again.",

  groupInvitationEmailSubject: "Your Essential Budget group invitation",
  groupInvitationEmailIntro:
    "You have been invited to join a group in Essential Budget.",
  groupInvitationEmailGroup: "Group",
  groupInvitationEmailExpires: "Expires",
  groupInvitationEmailInstructions:
    "Open the link to review the group and choose how to join. This link can be used once. Joining does not share any budget automatically.",
  groupInvitationEmailPrivacy:
    "Keep this link private. If you did not expect this invitation, you can ignore this email.",

  groupInvitationsRefresh: "Refresh invitations",
  groupInvitationsTitle: "Group invitations",
  groupInvitationsUnavailable:
    "Group invitations require current administrator access.",
  groupInvitationsHelp:
    "Create a single-use link to invite someone to this group. Joining does not grant access to any budget.",
  groupInvitationCreate: "Create invitation",
  groupInvitationRevoke: "Revoke invitation",
  groupInvitationConfirmIssue:
    "This link expires after seven days and can be used once. Share it privately with the intended person. Copy it before leaving this page.",
  groupInvitationConfirmRevoke:
    "This invitation will stop working. Revoking a link does not remove someone who has already joined.",
  groupInvitationChanged:
    "This invitation has changed. Close this dialog and review its current status.",
  groupInvitationSaved: "The change is confirmed.",
  groupInvitationPending: "Ready to use",
  groupInvitationAccepted: "Used",
  groupInvitationRevoked: "Revoked",
  groupInvitationDeclined: "Declined",
  groupInvitationExpired: "Expired",
  groupInvitationCreated: "Invitation created {{date}}",
  groupInvitationExpires: "Expires {{date}}",
  groupInvitationsEmpty: "No group invitations yet.",
  groupInvitationsLoadMore: "Load more invitations",
  groupInvitationViewLink: "View invitation link",
  groupInvitationLinkUnavailable:
    "This link is no longer available to copy. To send a new link, revoke this invitation and create another one.",
  groupInvitationLinkHelp:
    "Share this link privately. Select the text to copy it manually. The link will no longer be available here after you leave or reload this page.",
  groupInvitationLinkLabel: "Invitation link",
  groupInvitationCopy: "Copy link",
  groupInvitationCopied: "Link copied.",
  groupInvitationRecoveryTitle: "Unconfirmed invitations",
  groupInvitationRecoveryHelp:
    "Check the original result before repeating an action. Checking never creates a replacement link. A link from an earlier visit cannot be copied again.",
  groupInvitationRecoverIssue: "Request {{number}}: create invitation",
  groupInvitationRecoverRevoke: "Request {{number}}: revoke invitation",
  groupInvitationRetryOriginal: "Check original result",
  groupInvitationRecoveryError:
    "Saved invitation actions could not be checked. Check saved actions before making another change.",
  groupInvitationCheckSaved: "Check saved actions",

  notificationsTitle: "Notifications",
  notificationsUnavailable: "Notifications are not available in this group.",
  notificationsEmpty: "No notifications yet.",
  notificationsEmptyHelp: "New notifications will appear here.",
  notificationsUnread_one: "{{count}} unread notification",
  notificationsUnread_other: "{{count}} unread notifications",
  notificationsUnread: "Unread",
  notificationsEarlier: "Earlier",
  notificationsOpenPage: "View all notifications",
  notificationsSelect: "Select a notification to see its details.",
  notificationsMarkRead: "Mark as read",
  notificationsMarkAllRead: "Mark all read",
  notificationsLoadMore: "Load more notifications",
  notificationsPreparing: "Loading the remaining notifications…",
  notificationsSaved: "Read state confirmed.",
  notificationsResults: "Read results",
  notificationsResultCounts:
    "Confirmed: {{succeeded}}. Failed: {{failed}}. Unconfirmed: {{uncertain}}.",
  notificationsResultItem: "{{count}} notifications: {{status}}",
  notificationsPending_one:
    "The result of marking {{count}} notification as read is not confirmed.",
  notificationsPending_other:
    "The result of marking {{count}} notifications as read is not confirmed.",
  notificationsReadAction_one: "Mark {{count}} selected notification as read.",
  notificationsReadAction_other:
    "Mark {{count}} selected notifications as read.",
  notificationsRecoveryError:
    "Saved notification actions could not be read. Check saved actions before making another change.",
  notificationsCheckSaved: "Check saved actions",
  notificationsRetryOriginal: "Check original result",
  notificationsRefreshRequired:
    "Refresh notifications to see their current state.",
  notificationsReadConflict:
    "A selected notification changed. Refresh and review it before making another choice.",
  notificationsReadPending: "Saving read state…",
  notificationBudgetInviteTitle: "Budget invitation",
  notificationInstanceInviteTitle: "Group invitation",
  notificationBudgetUpdatedTitle: "Budget updated",
  notificationAccessChangedTitle: "Access changed",
  notificationAccessRevokedTitle: "Access removed",
  notificationBudgetDeletedTitle: "Budget deleted",
  notificationUserLeftTitle: "Member left budget",
  notificationOwnerDemotedTitle: "Owner access ended",
  notificationBankReauthTitle: "Bank connection needs attention",
  notificationBankRestoredTitle: "Bank connection restored",
  notificationPriceLowTitle: "Lower receipt price",
  notificationAnnualRecapTitle: "Annual receipt recap",
  notificationAccountRemovalTitle: "Account removal notice",
  notificationDigestTitle: "Bills due",
  notificationSystemTitle: "Announcement",
  notificationSystemMessage: "You have a new notification.",
  notificationBudgetInviteMessage: "{{actor}} invited you to {{budget}}.",
  notificationInstanceInviteMessage:
    "{{actor}} invited you to the group {{group}}.",
  notificationHistoricalRole: "Permission in this notice: {{role}}.",
  notificationPreviousRole: "Previous permission: {{role}}.",
  notificationCurrentConsent:
    "Review the current invitation before responding.",
  notificationInvitationUnavailable:
    "This invitation is no longer pending or available to this account.",
  notificationAdministrator: "Administrator",
  notificationMember: "Member",
  notificationBudgetUpdatedMessage: "{{actor}} updated {{budget}}.",
  notificationAccessChangedMessage:
    "{{actor}} changed your access to {{budget}}.",
  notificationAccessRevokedMessage:
    "{{actor}} removed your access to {{budget}}.",
  notificationBudgetDeletedMessage: "{{actor}} deleted {{budget}}.",
  notificationUserLeftMessage: "{{actor}} left {{budget}}.",
  notificationOwnerDemotedMessage: "Your owner access to {{budget}} ended.",
  notificationChangedBy: "Changed by {{actor}}.",
  notificationBankLogin: "Sign in again to reconnect {{institution}}.",
  notificationBankPermission: "Permission for {{institution}} was revoked.",
  notificationBankEnded: "The connection to {{institution}} ended.",
  notificationBankRestoredMessage:
    "The connection to {{institution}} was restored.",
  notificationPriceLowMessage: "{{product}} was found for {{amount}}.",
  notificationStore: "Store: {{store}}",
  notificationBudget: "Budget: {{budget}}",
  notificationAnnualRecapMessage: "Your receipt recap for {{year}} is ready.",
  notificationReceiptsScanned_one: "{{count}} receipt scanned.",
  notificationReceiptsScanned_other: "{{count}} receipts scanned.",
  notificationAccountRemovalMessage_one:
    "This account is scheduled for removal after a {{count}}-day grace period.",
  notificationAccountRemovalMessage_other:
    "This account is scheduled for removal after a {{count}}-day grace period.",
  notificationDigestDate: "Prepared for {{date}}",
  notificationDigestWindow_one: "Includes bills due within {{count}} day.",
  notificationDigestWindow_other: "Includes bills due within {{count}} days.",
  notificationBillDue: "Due {{date}}",
  notificationTotals: "Totals by currency",
  notificationBillName: "{{budget}}: {{flow}}",
  notificationNoBills: "No bills in this notice.",
  notificationAccepted: "Accepted",
  notificationDeclined: "Declined",
  notificationDeclinedBlocked: "Declined and inviter blocked",
  notificationResponded: "Responded",
  notificationOpenBudget: "Open budget",
  notificationHistoricalBudget:
    "This notice does not provide current access to the budget.",
  notificationUpdateTitle: "Application update ready",
  notificationUpdateHelp:
    "Save your changes before applying the update. This notice stays unread until the update is applied.",
  notificationApplyUpdate: "Apply update",
  notificationApplyingUpdate: "Applying update…",
  notificationShowBills: "Show bills",
  notificationHideBills: "Hide bills",

  budgetSharingModeTitle: "Personal or shared",
  budgetSharingModeHelp:
    "Choose how this budget is grouped. Sharing access and invitations are reviewed before making it personal.",
  budgetSharingModeCurrent: "Current mode: {{mode}}",
  budgetSharingModePersonal: "Personal",
  budgetSharingModeShared: "Shared",
  budgetSharingModeMakePersonal: "Review personal mode",
  budgetSharingModeMakeShared: "Review shared mode",
  budgetSharingModeConfirm: "Confirm budget mode",
  budgetSharingModePersonalHelp:
    "Making this budget personal removes View/Edit access and cancels pending View/Edit invitations, including expired invitations. Owners and pending Owner invitations stay. Financial data is preserved.",
  budgetSharingModeSharedHelp:
    "Shared mode changes the budget grouping. It does not invite anyone or grant access, and it can have just one owner.",
  budgetSharingModeRemoveCount: "Members losing View/Edit access: {{count}}",
  budgetSharingModeCancelCount:
    "Pending View/Edit invitations canceled: {{count}}",
  budgetSharingModeOwnerCount: "Owners keeping access: {{count}}",
  budgetSharingModeOwnerOfferCount: "Pending Owner invitations kept: {{count}}",
  budgetSharingModeRecover:
    "Recover the original request to make this budget {{mode}}.",
  budgetSharingTitle: "Budget sharing",
  budgetSharingOpen: "Sharing",
  budgetSharingBudgetUnavailable: "Budget no longer available",
  budgetSharingMembers: "Members",
  budgetSharingMembersHelp:
    "Accepted members have the permissions shown below. Pending invitations are listed separately.",
  budgetSharingSaved: "Sharing change confirmed.",
  budgetSharingMemberUnavailable:
    "This member is no longer available. Refresh to review current access.",
  budgetSharingReadOnly: "Only a budget owner can manage sharing.",
  budgetSharingCoOwner:
    "Other owners manage their own access. You cannot change or remove this owner.",
  budgetSharingLastOwner:
    "You are the last active owner. Promote another active member before changing or removing your own access.",
  budgetSharingInactive: "Account inactive or no longer in this group.",
  budgetSharingDetailsHidden:
    "The owner has hidden sharing details. You can still leave this budget.",
  budgetSharingAccessRemoved:
    "Current access to this budget is unavailable. Saved requests can still be reviewed below.",
  budgetSharingYou: "You",
  budgetSharingAccepted: "Accepted access",
  budgetSharingPermission: "Permission",
  budgetSharingPermissionFor: "Permission for {{name}}",
  budgetSharingRemoveSelf: "Remove my access",
  budgetSharingRemove: "Remove member",
  budgetSharingLeave: "Leave budget",
  budgetSharingConfirmMember: "Confirm member change",
  budgetSharingConfirm: "Confirm change",
  budgetSharingRecoverLeave: "Leave this budget.",
  budgetSharingRecoverRemove: "Remove the selected member’s access.",
  budgetSharingRecoverRole: "Set the selected member’s permission to {{role}}.",
  budgetSharingPromoteHelp:
    "An owner can manage access and delete this budget. You cannot later change or remove another owner’s access.",
  budgetSharingSelfChangeHelp:
    "You will lose owner controls. Another owner must restore your access if you need it again.",
  budgetSharingRemoveHelp:
    "This removes access without deleting the budget. Restoring access requires a new invitation.",
  budgetSharingChanged:
    "These details changed. Close this dialog and review the current details before making a new choice.",
  budgetSharingInvitations: "Pending invitations",
  budgetSharingInvitationsHelp:
    "An invitation offers access. It does not add an accepted member until the recipient agrees.",
  budgetSharingInvite: "Invite by email",
  budgetSharingEmail: "Recipient email",
  budgetSharingOfferRole: "Offered permission",
  budgetSharingReviewInvite: "Review invitation",
  budgetSharingConfirmInvitation: "Confirm invitation change",
  budgetSharingRecoverIssue: "Invite {{email}} with {{role}} permission.",
  budgetSharingRecoverInvitationRole:
    "Change this invitation’s offered permission to {{role}}.",
  budgetSharingRecoverBind:
    "Link this invitation to the account currently using its saved recipient email.",
  budgetSharingRecoverCancel: "Cancel this invitation.",
  budgetSharingBind: "Link recipient account",
  budgetSharingBindHelp:
    "An invitation with no linked account stays unlinked until you confirm this action. Existing budget access does not change.",
  budgetSharingCancelInvitation: "Cancel invitation",
  budgetSharingCancelHelp:
    "The recipient will no longer be able to accept this invitation. Existing accepted access is unchanged.",
  budgetSharingRecipientLinked: "Recipient account linked",
  budgetSharingRecipientUnlinked: "Recipient account not linked",
  budgetSharingInvitationFrom: "Invited by {{name}}",
  budgetSharingVisibility: "Sharing details",
  budgetSharingVisibilityHelp:
    "Choose whether other members can see the member list and pending invitations.",
  budgetSharingShowDetails: "Show full sharing details",
  budgetSharingHideDetails: "Hide sharing details from other members",
  budgetSharingConfirmVisibility: "Confirm sharing visibility",
  budgetSharingRecoverSettings:
    "Check the original saved budget settings change.",
  budgetSharingRecoveryTitle: "Sharing requests",
  budgetSharingRecoveryHelp:
    "Review saved member, invitation and budget mode requests, including budgets no longer in your list. A retry checks the original request and does not restore access removed later. Pending budget setting changes can also be checked from Budgets.",
  budgetSharingRecoveryEmpty: "No saved sharing requests.",
  budgetSharingRecoveryCount: "Saved requests: {{count}}",
  budgetSharingRecoveryOpen: "Review saved requests",
  budgetSharingRecoveryMissing: "Unavailable budget {{number}}",
  budgetSharingRecoveryCheck: "Check saved requests",
  sharingResultItem: "{{name}}: {{status}}",
  invitationsTitle: "Budget Invitations",
  invitationsHelp:
    "Review each offered role before responding. Your budget list refreshes after a response.",
  invitationsAcceptAll: "Accept all",
  invitationsDeclineAll: "Decline all",
  invitationsAccept: "Accept",
  invitationsDecline: "Decline",
  invitationsDeclineBlock: "Decline and block inviter",
  invitationsEmpty: "No pending invitations.",
  sharingUnavailable:
    "Sharing requires an online group, a signed-in account, and available browser storage for recovery.",
  sharingRoleView: "View",
  sharingRoleEdit: "Edit",
  sharingRoleOwner: "Owner",
  sharingInvitedBy: "Invited by {{name}}",
  sharingOfferedRole: "Offered permission: {{role}}",
  sharingAccountUnavailable: "Account details unavailable",
  sharingConfirmResponse: "Confirm invitation response",
  sharingConfirm: "Confirm response",
  sharingBulkConfirm:
    "Confirm these individual responses. Each invitation can have a different result. This action does not block anyone.",
  sharingRecoverAccept: "Accept the invitation with {{role}} permission.",
  sharingRecoverDecline: "Decline the invitation offering {{role}} permission.",
  sharingRecoverDeclineBlock:
    "Decline the invitation offering {{role}} permission and privately block its inviter.",
  sharingOfferChanged:
    "This offer changed or is no longer pending. Close this dialog and review the current invitations before responding.",
  sharingResponseSaved:
    "Your response was confirmed. Current access comes from the refreshed budget list.",
  sharingBlockHelp:
    "Blocking is private. It stops invitation notifications from that account. Pending offers remain visible, and existing budget access does not change.",
  sharingBlocksEmpty: "You have not blocked anyone.",
  sharingUnblock: "Unblock",
  sharingUnblockConfirm:
    "Unblock {{name}}? Pending invitation notifications from this account can appear again.",
  sharingBlockChanged:
    "This block changed or was removed. Close this dialog and review the current list.",
  sharingBlockSaved: "Your privacy change was confirmed.",
  sharingRecoverUnblock: "Recover a previous unblock request.",
  sharingRecoverBlock: "Recover a previous private block request.",
  sharingRecoveryError:
    "Pending requests could not be read or cleared from browser storage. Check recovery before making another change.",
  sharingRecover: "Check pending requests",
  sharingRefreshRequired:
    "Current information could not be refreshed. A confirmed change remains confirmed.",
  sharingRefresh: "Refresh",
  sharingSaving: "Waiting for confirmation…",
  sharingUncertain:
    "The outcome is unknown. Retry the original request to recover its result. Closing this page keeps the recovery request.",
  sharingRetryOriginal: "Retry original request",
  sharingReviewConflict: "Review unsuccessful response",
  sharingConflictHelp:
    "This request was not confirmed. Review the current list before starting a new change. Dismissing this notice does not send a request.",
  sharingDismissConflict: "Dismiss reviewed notice",
  sharingResults: "Response results",
  sharingResultCounts:
    "Confirmed: {{succeeded}}. Unsuccessful: {{failed}}. Unknown: {{uncertain}}.",
  sharingPreviousInvitation: "Previous invitation",
  sharingCommitted: "Confirmed",
  sharingUnknown: "Unknown outcome",
  sharingFailed: "Not completed",
  balanceChanged: "{{account}}: {{before}} to {{after}}",
  homeBudgetSettings: "Budget Click Destination",
  homeBudgetPrompt: "When clicking a budget, navigate to:",
  homePlannerGrid: "Planner Grid",
  homePlannerCalendar: "Planner Calendar",
  homeCharts: "Charts",
  homeChartPrompt: "Chart to display:",
  homeDestinationUnavailable:
    "Your saved destination is not available yet. Budgets open in Planner Grid until you choose another destination.",
  homeRecentReceipts: "Recent Receipts",
  homeRecentShoppingLists: "Recent Shopping Lists",
  homeRecentRecipes: "Recent Recipes",
  homeThemes: "Themes",
  homeIconSets: "Icon Sets",
  homeNotifications: "Notifications",
  homeNoReceipts: "No receipts yet",
  homeNoShoppingLists: "No shopping lists yet",
  homeNoRecipes: "No recipes yet",
  homeNoThemes: "No themes yet",
  homeNoIconSets: "No icon sets yet",
  homeReceipt: "Receipt",
  homeLaterFeature: "This feature will be available in a future update.",
  homeReceiptsHelp: "Your most recent receipts will appear here.",
  homeShoppingListsHelp: "Your most recent shopping lists will appear here.",
  homeRecipesHelp: "Your most recent recipes will appear here.",
  homeThemesHelp: "Your saved themes will appear here.",
  homeIconSetsHelp: "Your saved icon sets will appear here.",
  homeNotificationsHelp:
    "Updates will appear here when notifications are available.",
  reportExportTitle: "Export Report",
  reportExportFormat: "File format",
  reportExportWorkbook: "Excel workbook (.xlsx)",
  reportExportCsv: "CSV (.csv)",
  reportExportScope:
    "This encrypted report contains all matching rows and visible columns. It is not a complete backup and cannot restore a budget or its images.",
  reportExportCaptureHelp:
    "The report captures your current filters, column order, language, and regional format when you select Create. Planner includes the entire filtered forecast with its complete section totals; History includes every matching record.",
  reportExportWait:
    "Wait for the current data to finish loading, or close this dialog and refresh before creating a report.",
  reportExportPassphrase: "Report passphrase",
  reportExportConfirm: "Confirm report passphrase",
  reportExportSheetTitle: "Report recovery sheet",
  reportExportSheetHelp:
    "Keep this exact passphrase somewhere you can access without this device. Opening the report requires its ZIP and this passphrase. Keep this sheet separately from the ZIP and protect it from other people.",
  reportExportCreate: "Create encrypted report",
  reportExportPreparing: "Preparing and verifying your encrypted report…",
  reportExportSending: "Sending the download to your browser…",
  reportExportCancelling: "Canceling and cleaning up…",
  reportExportReady:
    "Your encrypted report is verified and ready. Select Save within one minute, or retry to prepare a new download.",
  reportExportSave: "Save encrypted report",
  reportExportRetry:
    "The download did not finish. Try again uses the same captured report and passphrase while your access and the data remain current.",
  reportExportComplete:
    "The download was sent to your browser. Check that the ZIP finished saving. Opening it requires this ZIP and its report passphrase.",
  reportExportCleanup:
    "Temporary archive cleanup is not confirmed. It will be checked when temporary storage is recovered.",
  reportExportStorageHelp:
    "Keep the passphrase separately from the ZIP. A copy stored only on this device does not protect against losing it.",
  reportExportCsvHelp:
    "CSV uses UTF-8, commas, and a decimal point for money. Import identifiers and exact amounts as text. A protective apostrophe is added to text that could be interpreted as a spreadsheet formula; keep that prefix for untrusted values.",
  reportExportWorkbookHelp:
    "Excel retains headings and section styles. Amounts beyond spreadsheet numeric precision stay exact as text. Large workbooks use browser memory; choose CSV if memory or Excel cell and worksheet limits prevent preparation.",
  reportExportOpen: "How to open the encrypted report",
  reportExportOpenHelp:
    "Extract the ZIP into a private folder. Using age, run these commands in that folder and enter the report passphrase when prompted. Read manifest.json to confirm the document format and select the matching filename extension.",
  reportExportManifestCommand:
    "age --decrypt --identity key.age --output manifest.json manifest.age",
  reportExportDocumentCommand:
    "age --decrypt --identity key.age --output report.{{extension}} document.age",
  reportExportOpenWarning:
    "The recovered document and manifest are unencrypted. Store them privately and remove copies you no longer need. The original installation is not required.",
  reportExportYes: "Yes",
  reportExportNo: "No",
  reportExportDifference: "Difference",
  reportExportHistoryWorksheet: "History Report",

  reportSankey: "Cash Flow Diagram",
  reportSankeySettings: "Chart Settings - Cash Flow Diagram",
  reportSankeyNoLevels:
    "No events have one of the selected display levels. Choose more levels in Report Settings.",
  reportSankeyKeyboardHelp:
    "Tab to a node or flow link. Use the Arrow keys, Home or End to move between nodes. Press Enter or Space to select, then use Open Selected Item to inspect or edit. Press Escape to clear selection. Double-click or double-tap to open.",
  reportInnerLabels: "Show Inner Labels",
  reportAmounts: "Show Amounts",
  reportPercentages: "Show Percentages",
  reportPercentDecimals: "Decimal Places: {{count}}",
  reportNodeSpacing: "Node Spacing: {{percent}}",
  reportNodeWidth: "Node Width: {{percent}}",
  reportColumnSpacing: "Column Spacing: {{percent}}",
  reportSankeyDetailHelp:
    "Individual events are hidden in quarterly and yearly views. Quarterly and yearly schedules remain grouped under their flow.",
  reportResetSankey: "Reset Diagram Settings",
  reportCashflowSettings: "Chart Settings - Cash Flow Bar Chart",
  reportPositiveAmount: "+{{amount}}",
  reportSeriesPeriod: "{{label}}, {{period}}",
  reportAmountAndCount: "{{amount}}, {{events}}",
  reportCashflowBars: "Cash Flow Bar Chart",
  reportNetFlow: "Net Flow",
  reportCashflowIncome: "Income",
  reportCashflowExpense: "Expenses",
  reportTrendLine: "Show Trend Line",
  reportWeek: "Week {{count}}",
  reportEventCount_one: "{{count}} event",
  reportEventCount_other: "{{count}} events",
  reportCashflowEmpty:
    "No cash flow data for this period and the visible accounts.",
  reportAggregateView: "Aggregated View",
  reportAggregateExplanation:
    "This view shows totals for each period. Each bar includes all events of that type within the period.",
  reportAggregateDensity:
    "With many events per period, showing each one individually would make the chart difficult to read.",
  reportAggregateEdit:
    "To view and edit individual events, switch to a shorter period such as weekly, pay period, or monthly.",
  reportCashflowKeyboardHelp:
    "Tab to a segment. Use Left and Right Arrow, Home or End to move between segments. Press Enter or Space to select an event and use Open Selected Item to inspect or edit. Press Escape to clear selection. Double-click or double-tap to open. Aggregate bars open an explanation of the view.",
  reportUnresolvedExpenses: "Unresolved Expenses",
  reportTotalUnpaid: "Total Unpaid",
  reportShowDateRangeExpenses: "Show Date Range Expenses",
  reportNormalizeHeights: "Normalize Bar Heights",
  reportNormalizeExplanation:
    "Compresses large values so smaller ones stay visible. Bars with jagged tops exceed their displayed height. Labels show the actual amounts.",
  reportBillLabel: "{{name}}: {{date}}, {{amount}}",
  reportBillAmount: "Amount: {{amount}}",
  reportBillDue: "Due: {{date}}",
  reportDaysOverdue_one: "{{count}} day overdue",
  reportDaysOverdue_other: "{{count}} days overdue",
  reportDueToday: "Due today",
  reportDaysUntil_one: "Due in {{count}} day",
  reportDaysUntil_other: "Due in {{count}} days",
  reportDueSoon: "Due Soon!",
  reportDueThisWeek: "This Week",
  reportCaughtUp: "You're all caught up!",
  reportNoUpcomingExpenses:
    "No upcoming expenses for this period and the visible accounts.",
  reportNoScheduledExpenses:
    "No expenses scheduled for this period and the visible accounts.",
  reportTryAnotherPeriod: "Try another period or change the report settings.",
  reportUnresolvedKeyboardHelp:
    "Tab to an expense. Use Left and Right Arrow, Home or End to move between expenses. Press Enter or Space to select it, then use Open Selected Item to inspect or edit. Press Escape to clear selection. Double-click or double-tap to open.",

  reportSelect: "Select Report",
  reportCategory: "Category Breakdown",
  reportShowAccounts: "Show Accounts",
  reportShowCategories: "Show Categories",
  reportShowSubcategories: "Show Subcategories",
  reportShowFlows: "Show Flows",
  reportShowEvents: "Show Individual Events",
  reportIncludeEventName: "Include Event Names",
  reportResetCategory: "Reset Category Settings",
  reportOpenSelection: "Open Selected Item",
  reportDeleteSelection: "Delete Selected Item",
  reportExpandGroup: "Expand {{name}}",
  reportCollapseGroup: "Collapse {{name}}",
  reportCollapsedAmount:
    "{{amount}} belongs to groups hidden by these display levels.",
  reportRecordedGroup: "Choose a recorded event to inspect its saved details.",
  reportCategoryHidden: "Choose at least one display level in Report Settings.",
  reportCategoryNoLevels:
    "No expenses have one of the selected display levels. Choose more levels in Report Settings.",
  reportCategoryZero:
    "These events total zero. Their details are available in the report legend.",
  reportCategoryEmpty: "No expenses in this period for the visible accounts.",
  reportCategoryKeyboardHelp:
    "Tab to a segment and press Enter or Space to select it. Use Open Selected Item to inspect or edit. Press Escape to clear selection. Double-click or double-tap a segment to open it.",

  reportSettings: "Report Settings",
  reportVisibleAccounts: "Visible Accounts",
  reportOpenAccount: "Open Account: {{name}}",
  reportTransferFrom: "Transfer from {{name}}",
  reportTransferTo: "Transfer to {{name}}",
  reportEventsOn: "Events on {{date}}",
  reportNoEvents: "No events on this date.",
  reportZoomIn: "Zoom In",
  reportZoomOut: "Zoom Out",
  reportResetZoom: "Reset Zoom",
  reportAccountBalances: "Account Balances",
  reportTotal: "Total",
  reportBalanceChange: "{{start}} → {{end}}",
  reportLabelValue: "{{label}}: {{value}}",
  reportNoAccounts: "Add an account to this budget to display balances.",
  reportNoVisibleAccounts:
    "Choose visible accounts in Report Settings to display balances.",
  reportChartKeyboardHelp:
    "Use Left and Right Arrow to move between dates, Up and Down Arrow to choose an account, and Enter to inspect events. Press Escape to dismiss the balance details.",
  reportLegend: "Report Details",
  reportResizeLegend: "Resize Report Details",
  reports: "Reports",
  reportsOpening: "Opening reports…",
  reportsRefresh: "Refresh Reports",
  reportChangePeriod: "Change Time Period",
  reportTimePeriod: "Time Period",
  reportPeriod_daily: "Daily",
  reportPeriod_weekly: "Weekly",
  reportPeriod_payperiod: "Pay Period",
  reportPeriod_monthly: "Monthly",
  reportPeriod_quarterly: "Quarterly",
  reportPeriod_yearly: "Yearly",
  plannerMoveAction: "Move Event",
  plannerMoveEvent: "Move {{name}}",
  plannerMoveInstructions:
    "Drag to move this event. Use Alt+Up Arrow or Alt+Down Arrow to move one row.",
  plannerMoveChanged:
    "The Planner changed since this move began. Review the current event and destination before applying the move again.",
  plannerMoveOriginal: "Original move: {{name}}, from {{from}} to {{to}}.",
  plannerMoveOriginalPosition: "Original position: {{position}}.",
  plannerMoveCurrent: "Current event: {{name}}, scheduled for {{date}}.",
  plannerMoveAfter: "Place After",
  plannerMoveFirst: "Start of Day",
  plannerMoveAnchorMissing:
    "The original neighboring event is no longer on this date. Choose another position.",
  plannerMovePeer: "{{name}} (due {{date}}, event {{position}})",
  plannerMoveOrderHelp:
    "Income, transfers, and expenses keep their order by type. Events hidden by search or forecast settings are included.",
  plannerMoveUnavailable:
    "This event is no longer available to move. Close this dialog and refresh the Planner.",
  plannerMoveConfirmCurrent: "Apply Reviewed Move",
  historyResolvedDate: "Resolved Date",
  historyDeletedDate: "Deleted Date",
  historyUndoResolutionAction: "Undo Resolution",
  historyUndoDeletionAction: "Undo Deletion",
  historyUndoWill: "This action will:",
  historyRestorePlanner: "Restore to Planner",
  historyReverseBalanceHelp:
    "Adjust your account balance to reverse the transaction.",
  historyCurrentFlowName: "Current flow: {{name}}",
  historyNoResolved: "No Resolved Events",
  historyNoDeleted: "No Deleted Events",
  historyPaymentCount: "Recorded payments: {{count}}",
  history: "History",
  historySearch: "Search History",
  historyOpening: "Opening history…",
  historyView: "View History Item",
  historyTitle: "Event History",
  historyEvent: "Event",
  historyEventName: "Event Name",
  historyAction: "Action",
  historyResolved: "Resolved",
  historyDeleted: "Deleted",
  historyAmount: "Amount",
  historyActualAmount: "Actual Amount",
  historyBudgetedAmount: "Budgeted Amount",
  historyPaid: "Paid",
  historyActionDate: "Action Date",
  historyNotes: "Notes",
  historyDestination: "Transfer to Account",
  historyFilter: "Filter by Status",
  historyEmpty: "No History",
  historyNoResults: "No Matching History",
  historyEmptyDescription: "Resolved and deleted events appear here.",
  historyNoResultsDescription:
    "Try another search or change the status filter.",
  historyNoStatuses: "Choose a Status",
  historyNoStatusesDescription: "Select Resolved or Deleted to show history.",
  historyRefresh: "Refresh History",
  historyStale: "History changed. Refresh to load the current records.",
  historyCurrentFlowHelp:
    "This is the current flow. Its details may differ from the recorded event.",
  historyMissingFlow:
    "The original flow is no longer available. Its recorded event details are preserved.",
  historyRecordedPayments: "These are the payments recorded with this event.",
  historyRemove: "Delete History Record",
  historyRemoveTitle: "Delete History for {{name}}",
  historyRemovePermanent:
    "This permanently removes this record from History and reports.",
  historyRemoveClosed:
    "The occurrence stays closed and will not return to the Planner.",
  historyRemoveBalances:
    "Account balances stay the same. Recorded payments are kept.",
  historyRemoveProtected:
    "A recorded payment is managed by another source. This History record cannot be deleted here.",
  historyRemoveChanged:
    "The budget changed after you opened this record. Review the current event and payments before deleting it.",
  historyRemoveReview: "Review History for Deletion",
  historyRemoveUnconfirmed:
    "Deletion of {{name}} is not confirmed. Retry the original request to check its outcome.",
  historyUndo: "Undo Action",
  historyUndoResolution: "Undo Resolution of {{name}}",
  historyUndoDeletion: "Undo Deletion of {{name}}",
  historyUndoHelp: "This event will return to the Planner.",
  historyUndoPayments:
    "Recorded payments will become active again. Their balance changes will be kept.",
  historyUndoDeleted: "Account balances will stay the same.",
  historyReverseBalance: "Reverse Balance Change",
  historyReverseBalanceOn:
    "Undo the account balance change made when this event was resolved.",
  historyReverseBalanceOff:
    "Keep the account balance change made when this event was resolved.",
  historyUndoMissingParent:
    "This event cannot return to the Planner because its original flow or schedule is missing.",
  historyUndoVersionLimit: "This record cannot accept another version.",
  historyUndoMissingMarker:
    "The original event is no longer marked as closed. Refresh before continuing.",
  historyUndoChangedSchedule:
    "The original schedule has changed for this event. It cannot be restored safely.",
  historyUndoChangedReferences:
    "The original accounts or category have changed. This event cannot be restored safely.",
  historyUndoProtectedPayment:
    "A recorded payment is managed by another source and cannot be restored here.",
  historyUndoChanged:
    "The event or its flow changed after you opened it. Review the current event and payments before retrying.",
  historyUndoReview: "Review Current Event",
  transactionDuplicate_one:
    "A transaction with this date and amount is already listed. Save only if this is another payment.",
  transactionDuplicate_other:
    "{{count}} transactions with this date and amount are already listed. Save only if this is another payment.",
  transactionHelp:
    "Add transactions manually to track actual amounts against this budgeted flow.\n\nChanges stay in this editor until you save the event.",
  transactionSummary: "{{date}}: {{amount}}",
  transactionSummaryDescription: "{{date}}: {{amount}} · {{description}}",
  transactions: "Transactions",
  addTransaction: "Add transaction",
  editTransaction: "Edit transaction",
  deleteTransaction: "Delete transaction",
  saveTransaction: "Save transaction",
  cancelTransaction: "Cancel transaction",
  transactionDeleteAction: "Delete",
  transactionDate: "Date",
  transactionDateRequired: "Choose a valid transaction date.",
  transactionAmount: "Transaction amount",
  transactionAmountPositive: "Enter an amount greater than zero.",
  transactionDescription: "Description (optional)",
  transactionDescriptionPlaceholder: "e.g., Grocery purchase",
  transactionDescriptionInvalid:
    "Enter a valid description of up to 1,000 characters.",
  transactionProgress: "Transaction progress",
  transactionProgressAmounts: "{{total}} of {{planned}}",
  transactionOver: "({{amount}} over)",
  transactionUnder: "({{amount}} under)",
  transactionDeletePrompt: "Delete {{amount}} transaction?",
  transactionProtected: "This transaction cannot be edited here.",
  transactionTotalUnavailable:
    "The transaction total is outside the supported amount range.",
  transactionNone: "No transactions.",
  transactionConflictHelp:
    "Current transactions are shown below. Retry applies only your staged changes. A changed or removed payment may require reopening the event.",
  resolveOccurrence: "Resolve Event",
  deleteOccurrence: "Delete Event",
  deleteOccurrenceConfirm: "Confirm Delete",
  resolveNoTransactions: "No Transactions Recorded",
  resolveNoTransactionsHelp:
    "This flow is due over a date range, but no transactions have been recorded on this event. Would you like to add a transaction before resolving?",
  resolveAnyway: "Resolve Anyway",
  occurrenceResolving: "Resolving event...",
  deleteOccurrenceQuestion: 'Are you sure you want to delete event "{{name}}"?',
  deleteOccurrencePosition:
    "Event #{{position}} will be removed from the planner and recorded in history.",
  deleteOccurrenceBalanceTitle: "Account balance won't be adjusted.",
  deleteOccurrenceBalanceHelp:
    "The transactions on this event already changed your account balance. Deleting the event archives the transactions and leaves those balance changes in place.",
  occurrenceResolutionProtected:
    "This event includes protected transactions or has reached its version limit. It cannot be resolved or deleted here.",
  occurrenceResolutionChanged:
    "This event changed after you selected it. Review the current event and every recorded transaction before retrying this action.",
  editOccurrenceAction: "Edit Event",
  viewOccurrenceAction: "View Event",
  editOccurrence: "Edit Flow Event",
  viewOccurrence: "View Flow Event",
  occurrenceName: "Name",
  occurrenceNamePlaceholder: "Enter name",
  occurrenceNameRequired: "Enter an event name.",
  occurrencePayOn: "Pay On",
  occurrencePaid: "Paid/Spent",
  occurrenceStatusHelp:
    "Scheduled: The event is upcoming or past due and not yet paid.\n\nPaid/Spent: You have marked the event as paid, but the bank has not moved your account balance yet. It stays in Planner with a paid checkmark and remains in your projection.",
  occurrenceReferenceMissing: "No longer available",
  occurrenceSearchOptions: "Search options...",
  occurrenceNoOptions: "No options available",
  occurrencePayment: "Payment #{{position}}",
  occurrencePaymentPeriod: "Payment #{{position}} ({{period}})",
  occurrenceParent: "Go to parent flow",
  occurrenceChangedSinceOpen:
    "This event changed after you opened it. Review its current values before applying your draft.",
  occurrenceUnconfirmed:
    "An event change has not been confirmed. Retry to check the original request.",
  plannerOpenAccount: "Open account {{name}}",
  plannerPaid: "Paid",
  plannerNetFlow: "Net Flow",
  plannerNetTotal: "Net Flow: <amount>{{amount}}</amount>",
  plannerAmountHelp:
    "Top: the amount you planned. Bottom: what is left after the transactions recorded on this event. A receipt the bank has not posted is still in the running balance.",
  plannerPeriod_day_one: "{{count}} day",
  plannerPeriod_day_other: "{{count}} days",
  plannerPeriod_week_one: "{{count}} week",
  plannerPeriod_week_other: "{{count}} weeks",
  plannerPeriod_month_one: "{{count}} month",
  plannerPeriod_month_other: "{{count}} months",
  plannerPeriod_quarter_one: "{{count}} quarter",
  plannerPeriod_quarter_other: "{{count}} quarters",
  plannerPeriod_year_one: "{{count}} year",
  plannerPeriod_year_other: "{{count}} years",
  plannerBadge: "{{position}} {{period}}",
  plannerProgressLabel: "{{amount}} ({{percent}})",
  plannerIncomeAmount: "+{{amount}}",
  planner: "Planner",
  plannerOpening: "Opening planner...",
  plannerRefresh: "Refresh planner",
  plannerStale:
    "This forecast may be out of date. Retry to load current financial data.",
  plannerCalendarView: "Switch to Calendar View",
  plannerGridView: "Switch to Grid View",
  plannerForecast: "Forecast Period",
  plannerForecastYears_one: "Forecast: {{count}} year",
  plannerForecastYears_other: "Forecast: {{count}} years",
  plannerGrouping: "Group Events",
  plannerGroup_none: "None",
  plannerGroup_week: "Week",
  plannerGroup_month: "Month",
  plannerGroup_quarter: "Quarter",
  plannerGroup_year: "Year",
  "plannerGroup_pay-period": "Pay Period",
  plannerCalendarOptions: "Calendar Options",
  plannerView_dayGridMonth: "Month",
  plannerView_dayGridWeek: "Week",
  plannerView_dayGridDay: "Day",
  plannerPrevious: "Previous Period",
  plannerNext: "Next Period",
  plannerToday: "Go to Today",
  plannerGoToDate: "Go to Date",
  plannerEventsPerDay_one: "{{count}} event per day",
  plannerEventsPerDay_other: "{{count}} events per day",
  plannerAllEvents: "All events per day",
  plannerMoreEvents_one: "+{{count}} more",
  plannerMoreEvents_other: "+{{count}} more",
  plannerSelectEvent: "Select {{name}} on {{date}}",
  plannerNoResults: "No events match your search.",
  plannerNoEvents: "No Flow Events",
  plannerEventsDescription: "Events are generated from your flow schedules.",
  plannerProgress: "Spending progress",
  plannerIncomeTotal: "Income: {{amount}}",
  plannerExpenseTotal: "Expenses: {{amount}}",
  plannerDue: "Due",
  plannerStatus: "Status",
  plannerPending: "Pending",
  plannerScheduled: "Scheduled",
  flowReorder: "Reorder flows",
  flowOrderChanged:
    "Flows changed while you were moving them. Review the updated list, then move the flow again.",
  flowMove: "Move {{name}}",
  flowMoveInstructions:
    "Hold Alt and press Up Arrow or Down Arrow to move this flow.",
  scheduleAmountNonnegative: "Enter an amount of zero or more.",
  schedulePositionInvalid: "Enter a valid positive whole payment number.",
  scheduleIntervalInvalid: "Enter a whole interval from 1 to 10,000.",
  scheduleDaysRequired: "Select at least one weekday.",
  scheduleDatesRequired: "Select at least one date of the month.",
  scheduleDateRequired: "Choose a valid payment date.",
  scheduleStartRequired: "Choose a valid start date.",
  scheduleStartSelection: "Choose a start date that matches the selected days.",
  scheduleEndInvalid: "Choose a valid end date.",
  scheduleEndRequired: "Choose an end date for this date range.",
  scheduleEndAfterStart: "The end date must be after the start date.",
  scheduleEndOnAfterStart: "The end date must be on or after the payment date.",

  flowNameHelp:
    "Name displayed in planner grid/calendar, history, charts, etc.",
  flowBankHelp:
    "The merchant name as it appears on your bank statement. Used to match bank and uploaded transactions to this flow's scheduled payments.",

  fieldMoreInformation: "More information about {{field}}",
  flowProgressHelp:
    "Show a progress bar on this flow's planner rows as transactions are recorded against the planned amount.",
  flowRangeHelp:
    "The expense covers the stretch from each occurrence to the day before the next, like groceries across the month, instead of falling due on a single date. The event shows the date range and resolves once its recorded transactions reach the planned amount.",
  scheduleSummaryOnce: "{{amount}} on {{start}}",
  scheduleSummaryRange: "{{amount}} from {{start}} to {{end}}",
  scheduleSummaryRecurring:
    "{{amount}} {{frequency}} on {{days}}{{dates}} ({{events}})",
  scheduleSummaryStarting: " starting {{start}}",
  scheduleSummaryBounds: " from {{start}} to {{end}}",
  scheduleCountAnnual: "{{count}}/year",
  scheduleCountTotal_one: "{{count}} event",
  scheduleCountTotal_other: "{{count}} events",
  scheduleCountUnavailable: "event count unavailable",
  scheduleEveryWeeks: "Every {{count}} weeks",
  scheduleEveryMonths: "Every {{count}} months",
  scheduleLast: "Last",
  scheduleOrdinal_ordinal_one: "{{count}}st",
  scheduleOrdinal_ordinal_two: "{{count}}nd",
  scheduleOrdinal_ordinal_few: "{{count}}rd",
  scheduleOrdinal_ordinal_other: "{{count}}th",
  scheduleSun: "Sun",
  scheduleMon: "Mon",
  scheduleTue: "Tue",
  scheduleWed: "Wed",
  scheduleThu: "Thu",
  scheduleFri: "Fri",
  scheduleSat: "Sat",

  datePickerShowYear: "Show year picker",
  datePickerHideYear: "Hide year picker",
  datePickerPreviousMonth: "Previous month",
  datePickerNextMonth: "Next month",
  datePickerMonth: "Select a month",
  datePickerYear: "Select a year",
  scheduleAmountLabel: "Schedule {{number}}: {{amount}}",
  gridFlow: "Flow",
  gridCategory: "Category",
  flowAutoPay: "Auto Pay",
  flowDateRange: "Date Range",
  flowSpansPeriod: "Due Over a Date Range",
  flowShowProgress: "Show Spending Progress",
  flowPending: "Awaiting confirmation",
  refreshFlows: "Refresh Flows",
  deleteFlow: "Delete Flow",
  flowDeleting: "Deleting...",
  flowDeleteAnalyzing: "Analyzing flow...",
  flowDeleteAnalysisFailed:
    'We could not check what deleting "{{name}}" would affect.',
  flowDeleteAnalysisHelp:
    "Check your connection and retry before deleting this flow.",
  flowDeleteChanged:
    "The flow or its references changed. Review the current impact and choose any product reassignment again before deleting.",
  flowDeleteQuestion: 'Are you sure you want to permanently delete "{{name}}"?',
  flowDeleteSchedules_one:
    "This will delete {{count}} schedule and all future planner events.",
  flowDeleteSchedules_other:
    "This will delete {{count}} schedules and all future planner events.",
  flowDeleteSchedulesWithChanges_one:
    "This will delete {{count}} schedule and all future planner events, along with {{changes}}.",
  flowDeleteSchedulesWithChanges_other:
    "This will delete {{count}} schedules and all future planner events, along with {{changes}}.",
  flowDeleteCustomChanges_one: "{{count}} custom event change",
  flowDeleteCustomChanges_other: "{{count}} custom event changes",
  flowDeleteNote: "Note:",
  flowDeleteHistory:
    "Your payment history ({{resolved}} resolved, {{deleted}} deleted events) will be preserved.",
  flowDeletePayments:
    "Existing payments, receipt links and account balances will be preserved.",
  flowDeleteSyncRules_one:
    "{{count}} receipt sync rule for this flow will be removed.",
  flowDeleteSyncRules_other:
    "{{count}} receipt sync rules for this flow will be removed.",
  flowDeleteMappedProducts_one:
    "<strong>{{count}}</strong> shopping product is mapped to this flow and will be unmapped. To keep it, reassign to another flow first.",
  flowDeleteMappedProducts_other:
    "<strong>{{count}}</strong> shopping products are mapped to this flow and will be unmapped. To keep them, reassign to another flow first.",
  flowDeleteReassignHelp_one:
    "Choose another flow to keep this product mapped. Reassignment and deletion will be saved together.",
  flowDeleteReassignHelp_other:
    "Choose another flow to keep these {{count}} products mapped. Reassignment and deletion will be saved together.",
  flowDeleteReassign: "Reassign to another flow",
  flowDeleteRemoveMappings: "Remove mappings instead",
  flowDeleteReplacement: "Replacement flow",
  flowDeleteSelect: "Select a flow",
  flowDeleteNoReplacements:
    "There are no other flows in this budget. Deleting this flow will remove its product mappings.",
  flowDeleteUnconfirmed:
    "This flow deletion needs confirmation. Retry to check the original deletion and product reassignment choice.",
  flowDeleteChangeName_one: "{{count}} name change",
  flowDeleteChangeName_other: "{{count}} name changes",
  flowDeleteChangeDescription_one: "{{count}} description change",
  flowDeleteChangeDescription_other: "{{count}} description changes",
  flowDeleteChangeAmount_one: "{{count}} amount change",
  flowDeleteChangeAmount_other: "{{count}} amount changes",
  flowDeleteChangePaymentDate_one: "{{count}} payment date change",
  flowDeleteChangePaymentDate_other: "{{count}} payment date changes",
  flowDeleteChangeStatus_one: "{{count}} status change",
  flowDeleteChangeStatus_other: "{{count}} status changes",
  flowDeleteChangeCategory_one: "{{count}} category change",
  flowDeleteChangeCategory_other: "{{count}} category changes",
  flowDeleteChangeAccount_one: "{{count}} account change",
  flowDeleteChangeAccount_other: "{{count}} account changes",
  flowDeleteChangeTransfer_one: "{{count}} destination account change",
  flowDeleteChangeTransfer_other: "{{count}} destination account changes",
  flowDeleteChangeOrder_one: "{{count}} order change",
  flowDeleteChangeOrder_other: "{{count}} order changes",
  flowDeleteChangePaidDate_one: "{{count}} paid date change",
  flowDeleteChangePaidDate_other: "{{count}} paid date changes",
  createFlow: "Add Flow",
  editFlow: "Edit Flow",
  viewFlow: "View Flow",
  flowName: "Flow Name",
  flowNamePlaceholder: "Enter flow name",
  flowNameRequired: "Enter a flow name.",
  flowNameInvalid: "Use a name of up to 200 characters.",
  flowNameDuplicate: 'A flow named "{{name}}" already exists.',
  flowBankDescription: "Bank Transaction Merchant Name",
  flowBankPlaceholder: "e.g., online shop, music service",
  flowBankInvalid: "Use a bank description of up to 50 characters.",
  flowNotes: "Notes (optional)",
  flowNotesPlaceholder: "Enter notes",
  flowFromAccount: "From Account",
  flowToAccount: "To Account",
  flowSelectCategory: "Select category",
  flowSelectAccount: "Select account",
  flowSelectSource: "Select source account",
  flowSelectDestination: "Select destination account",
  flowDifferentAccounts: "Source and destination accounts must be different.",
  flowNoAccounts: "No accounts available",
  searchAccounts: "Search accounts...",
  flowUnconfirmed:
    "This flow change needs confirmation. Retry to check the original save.",
  flowChangedSinceOpen:
    "This flow or its schedules changed after you opened the form. Review the current details before retrying your complete changes.",
  flowScheduleCount: "Schedules",
  flowEnabled: "Enabled",
  flowDisabled: "Disabled",
  flowOpening: "Opening flows...",
  noFlowResults: "No flows match your search.",
  flowsEmptyTitle: "Schedule Your Bills & Income",
  flowsEmptyDescription:
    "Flows are your one-time or recurring expenses (bills, groceries, gas, etc.) and income (salary, side gigs, tax returns, etc.). Add them once and see them automatically appear on your planner as events.",
  flowsEmptyWhy:
    "This is where the magic happens! Scheduled flows let you see your future balance before bills hit.",
  flowExampleRent: "Monthly rent on the 1st",
  flowExamplePaycheck: "Paycheck every 2 weeks",
  flowExampleSubscription: "Streaming service subscription",
  flowExampleInsurance: "Car insurance quarterly",
  scheduleAmount: "Amount",
  scheduleFirstPayment: "First payment #",
  scheduleFrequency: "Frequency",
  scheduleOneTime: "One-Time",
  scheduleRecurring: "Recurring",
  scheduleWeekly: "Weekly",
  scheduleBiweekly: "Bi-weekly",
  scheduleMonthly: "Monthly",
  scheduleQuarterly: "Quarterly",
  scheduleSemiannual: "Semi-annually",
  scheduleAnnual: "Annually",
  scheduleEvery: "Every ...",
  scheduleInterval: "Interval",
  schedulePeriod: "Period Type",
  scheduleWeeks_one: "week",
  scheduleWeeks_other: "weeks",
  scheduleMonths_one: "month",
  scheduleMonths_other: "months",
  scheduleOnDays: "On the days",
  scheduleOnDates: "On the dates",
  scheduleSelectDays: "Select the days",
  scheduleLastDay: "Last",
  scheduleSunday: "Sunday",
  scheduleMonday: "Monday",
  scheduleTuesday: "Tuesday",
  scheduleWednesday: "Wednesday",
  scheduleThursday: "Thursday",
  scheduleFriday: "Friday",
  scheduleSaturday: "Saturday",
  scheduleOnDate: "On Date",
  scheduleStartDate: "Start date",
  scheduleEndDate: "End date",
  scheduleNoEndDate: "No end date",
  scheduleCheckFields:
    "Check the amount, selected days and dates. A recurring start must match a selected day, and its end must be after the start.",
  scheduleOneTimeRange: "One event covers the start date through the end date.",
  scheduleRecurringRange:
    "Each event covers the days up to the next occurrence.",
  scheduleLabel: "Schedule {{number}}",
  scheduleAdd: "Add Schedule",
  scheduleRemove: "Delete Schedule",
  scheduleRemoveQuestion:
    "Remove this schedule from your draft? The change takes effect when you save the flow.",
  scheduleDeleteQuestion:
    "Are you sure you want to delete Schedule #{{number}}?",
  scheduleDeleteStaged:
    "This change takes effect when you save the flow. Canceling the flow editor keeps the schedule.",
  scheduleDeleteAnalyzing: "Checking this schedule's current records…",
  scheduleDeleteReadFailed:
    "This schedule's current records could not be checked.",
  scheduleDeleteReadHelp: "Retry the review before deleting the schedule.",
  scheduleDeletePermanent: "This will permanently delete:",
  scheduleDeleteChanges_one: "{{count}} event customization",
  scheduleDeleteChanges_other: "{{count}} event customizations",
  scheduleDeleteHistory_one:
    "{{count}} recorded event stays in History, but it can no longer be undone once this schedule is gone.",
  scheduleDeleteHistory_other:
    "{{count}} recorded events stay in History, but they can no longer be undone once this schedule is gone.",
  scheduleDeletePayments_one:
    "{{count}} recorded payment and its effect on your balance are preserved.",
  scheduleDeletePayments_other:
    "{{count}} recorded payments and their effects on your balances are preserved.",
  scheduleDeleteReceipts_one:
    "{{count}} receipt remains in Receipts. Any live link to this schedule is removed.",
  scheduleDeleteReceipts_other:
    "{{count}} receipts remain in Receipts. Any live links to this schedule are removed.",
  scheduleDeleteReview: "Schedules to delete when you retry this save",
  scheduleReviewLoading: "Checking current schedule records…",
  scheduleCustomizations_one: "{{count}} customization.",
  scheduleCustomizations_other: "{{count}} customizations.",
  scheduleClosedCounts: "{{resolved}} resolved, {{deleted}} deleted",
  scheduleTimingUnchanged:
    "This timing change keeps existing customizations and recorded occurrences.",
  scheduleTimingTruncate: "Only occurrences after {{date}} are affected.",
  scheduleTimingRemove_one:
    "Saving this timing change removes {{count}} event customization.",
  scheduleTimingRemove_other:
    "Saving this timing change removes {{count}} event customizations.",
  scheduleTimingAffected:
    "Affected records: History: {{history}}; payments: {{payments}}; receipts: {{receipts}}.",
  scheduleTimingClosed:
    "Affected closed occurrences stay closed: {{resolved}} resolved, {{deleted}} deleted.",
  scheduleTimingPreserved:
    "History, payments, balances, and receipt associations are preserved. Affected records keep their original context and lose obsolete links to this schedule.",
  scheduleTimingReview: "Timing changes when you retry this save",

  selectionAddNew: "Add new",
  datePickerNone: "NONE",
  clearDate: "Clear {{field}}",
  categoryDragRefused:
    "This category cannot move here. Keep categories within the same type and use at most two levels.",
  categoryReorder: "Reorder categories",
  categoryOrderConflict:
    "Categories changed while you were moving this item. Review the refreshed list and move it again.",
  categoryDragRole: "Sortable category",
  categoryDragInstructions:
    "Press Space to pick up a category. Use Up and Down to move, Left and Right to change its level. Press Space to drop or Escape to cancel.",
  categoryDragStarted: "Picked up {{name}}.",
  categoryDragOver: "Moving {{name}} over {{target}}.",
  categoryDragInvalid: "This position is unavailable.",
  categoryDragEnded: "Finished moving {{name}}.",
  categoryDragCancelled: "Category move canceled.",

  categoryTypeField: "Type",
  flows: "Flows",
  categories: "Categories",
  refreshCategories: "Refresh Categories",
  createCategory: "New Category",
  editCategory: "Edit Category",
  viewCategory: "View Category",
  deleteCategory: "Delete Category",
  categoryName: "Category Name",
  categoryNamePlaceholder: "Enter category name",
  categoryNameRequired: "Enter a category name.",
  categoryNameInvalid: "Use a name of up to 200 characters.",
  categoryNameDuplicate: 'A category named "{{name}}" already exists.',
  categoryDescription: "Description",
  categoryDescriptionPlaceholder: "Enter category description",
  categoryDescriptionInvalid: "Use a description of up to 1,000 characters.",
  categoryType: "Category Type",
  categoryIncome: "Income",
  categoryExpense: "Expense",
  categoryTransfer: "Transfer",
  categoryIncomeGroup: "Income",
  categoryExpenseGroup: "Expenses",
  categoryTransferGroup: "Transfers",
  categoryParent: "Parent Category",
  categoryNoParent: "None (Top-level)",
  categorySelectParent: "Select Parent Category",
  categoryNoParents: "No categories available",
  searchCategories: "Search categories...",
  categoryIcon: "Category Icon",
  categoryInheritedType: "(Inherited from parent)",
  categoryTypeCascade: "Changing type will update all subcategories",
  categoryChangedSinceOpen:
    "This category or its subcategories changed after you opened the form. Review the current details before retrying your changes.",
  categoryChildren: "Subcategories",
  categoryNoChildren: "None",
  categoryUnconfirmed:
    "This category change needs confirmation. Retry to check the original save.",
  categoryDeleteAnalyzing:
    "Please wait while we analyze the impact of deleting this category...",
  categoryDeleteAnalysisFailed:
    'We could not check what deleting "{{name}}" would affect.',
  categoryDeleteAnalysisHelp:
    "Deleting a category moves the budget flows filed under it to another category, so it is not safe to continue without that list. Check your connection and try again.",
  categoryDeleteChanged:
    "The category or its references changed. Review the current impact and choose the replacement again before deleting.",
  categoryDeleteChildren_one:
    "has {{count}} subcategory. Please delete or move the subcategory first.",
  categoryDeleteChildren_other:
    "has {{count}} subcategories. Please delete or move the subcategories first.",
  categoryDeleteNoCandidates_one:
    "is used by {{count}} flow. Create another {{type}} category first, then delete this one and move the flow to it.",
  categoryDeleteNoCandidates_other:
    "is used by {{count}} flows. Create another {{type}} category first, then delete this one and move the flows to it.",
  categoryDeleteQuestion:
    'Are you sure you want to permanently delete "{{name}}"?',
  categoryDeleteFlows_one: "{{count}} flow currently uses this category.",
  categoryDeleteFlows_other: "{{count}} flows currently use this category.",
  categoryDeleteQuotedName: '"{{name}}"',
  categoryDeleteReplacement: "Replacement Category",
  categoryDeleteSelect: "Select category",
  categoryDeleteReassigned:
    "Flows will be reassigned to the selected category.",
  categoryDeleteOverrides_one:
    "{{count}} occurrence override will return to its flow's category. Applied manual payments will follow that category's income or expense direction, which can change account balances.",
  categoryDeleteOverrides_other:
    "{{count}} occurrence overrides will return to their flows' categories. Applied manual payments will follow those categories' income or expense directions, which can change account balances.",
  categoryDeleteHistory:
    "Historical entries keep their original category labels and amounts. Entries that used this category cannot be reopened after it is deleted.",
  categoryDeleteUnconfirmed:
    "This category deletion needs confirmation. Retry to check the original deletion and replacement choice.",
  categoryDeleting: "Deleting...",
  categoryOpening: "Opening Categories",
  noCategoryResults: "No categories match your search query.",
  categoriesEmptyTitle: "Organize with Categories",
  categoriesEmptyDescription:
    "Categories help you group and organize your spending. Create categories and subcategories for income, transfers and expenses.",
  categoriesEmptyWhy:
    "Categories make it easy to see where your money goes and find transactions quickly.",
  categoryExampleHousing: "Housing (Rent, Utilities)",
  categoryExampleTransport: "Transportation (Car, Gas)",
  categoryExampleFood: "Food (Groceries, Dining)",
  categoryExampleIncome: "Income (Salary, Side Gigs, Tax Returns)",
  selectCategory: "Select {{name}}",
  collapseCategory: "Collapse {{name}}",
  expandCategory: "Expand {{name}}",

  refreshAccounts: "Refresh Accounts",
  search: "Search",
  searchBar: "Search bar",
  searchResults: "Results",
  noAccountResults: "No accounts match your search query.",
  accountsEmptyTitle: "Add Your Accounts",
  accountsEmptyDescription:
    "Accounts represent where your money lives. Add your bank accounts to track your balances.",
  accountsEmptyWhy:
    "Your account balances are the foundation of your budget. They show you exactly how much money you have available after scheduled income and expenses. You must keep the balance updated if you spend money that is not budgeted.",
  setupExamples: "Examples:",
  accountExampleChecking: "Checking Account",
  accountExampleSavings: "Savings Account",
  accountExampleCash: "Cash",
  accountOpening: "Opening Accounts",
  backToBudgets: "Back to Budgets",
  badgeOverflow: "99+",
  openBudget: "Open Budget",
  budgetOpening: "Opening budget…",
  accounts: "Accounts",
  gridAccount: "Account",
  gridAccountType: "Type",
  gridBalance: "Balance",
  accountPending: "Needs confirmation",
  accountDescriptionInvalid: "Use a description of up to 1,000 characters.",
  iconBank: "Bank",
  iconSavings: "Savings",
  iconCreditCard: "Credit Card",
  iconCash: "Cash",
  iconBills: "Bills",
  iconCurrency: "Currency",
  iconStockMarket: "Stock Market",
  iconGold: "Gold",
  iconSafe: "Safe",
  iconCheck: "Check",
  iconBusiness: "Business",
  iconHandshake: "Handshake",
  iconDocuments: "Documents",
  iconMeeting: "Meeting",
  iconHome: "Home",
  iconRent: "Rent",
  iconMortgage: "Mortgage",
  iconFurniture: "Furniture",
  iconGarden: "Garden",
  iconTools: "Tools",
  iconSecurity: "Security",
  iconCar: "Car",
  iconBus: "Bus",
  iconTrain: "Train",
  iconFuel: "Fuel",
  iconParking: "Parking",
  iconTaxi: "Taxi",
  iconBicycle: "Bicycle",
  iconElectricity: "Electricity",
  iconInternet: "Internet",
  iconPhone: "Phone",
  iconTrash: "Trash",
  iconCleaning: "Cleaning",
  iconGroceries: "Groceries",
  iconRestaurant: "Restaurant",
  iconCoffee: "Coffee",
  iconBar: "Bar",
  iconMedical: "Medical",
  iconHospital: "Hospital",
  iconDental: "Dental",
  iconVision: "Vision",
  iconPharmacy: "Pharmacy",
  iconInsurance: "Insurance",
  iconHaircut: "Haircut",
  iconSpa: "Spa",
  iconGym: "Gym",
  iconClothing: "Clothing",
  iconSchool: "School",
  iconBooks: "Books",
  iconSupplies: "Supplies",
  iconMovies: "Movies",
  iconMusic: "Music",
  iconGaming: "Gaming",
  iconStreaming: "Streaming",
  iconSports: "Sports",
  iconFlights: "Flights",
  iconHotel: "Hotel",
  iconLuggage: "Luggage",
  iconPassport: "Passport",
  iconBeach: "Beach",
  iconCamping: "Camping",
  iconChildren: "Children",
  iconPaw: "Paw",
  iconDog: "Dog",
  iconCat: "Cat",
  iconFish: "Fish",
  iconRabbit: "Rabbit",
  iconSquirrel: "Squirrel",
  iconTurtle: "Turtle",
  iconActivities: "Activities",
  iconGifts: "Gifts",
  iconHolidays: "Holidays",
  iconBirthday: "Birthday",
  iconWedding: "Wedding",
  iconParty: "Party",
  iconAIServices: "AI Services",
  iconSoftware: "Software",
  iconMembership: "Membership",
  iconBudget: "Budget",
  iconGoals: "Goals",
  iconCategories: "Categories",
  iconCalendar: "Calendar",
  iconCategoryBankingAndFinance: "Banking & Finance",
  iconCategoryBusinessAndWork: "Business & Work",
  iconCategoryHousing: "Housing",
  iconCategoryTransportation: "Transportation",
  iconCategoryUtilities: "Utilities",
  iconCategoryFood: "Food",
  iconCategoryHealthcare: "Healthcare",
  iconCategoryPersonal: "Personal",
  iconCategoryEducation: "Education",
  iconCategoryEntertainment: "Entertainment",
  iconCategoryTravel: "Travel",
  iconCategoryFamilyAndPets: "Family & Pets",
  iconCategorySpecial: "Special",
  iconCategorySubscriptions: "Subscriptions",
  iconCategoryTracking: "Tracking",
  selectIcon: "Select Icon",
  searchIcons: "Search icons",
  iconNone: "None",
  iconCustom: "Custom icon",
  iconNoMatches: "No matching icons.",
  accountName: "Account Name",
  accountNamePlaceholder: "Enter account name",
  accountNameRequired: "Enter an account name.",
  accountNameInvalid: "Use a name of 1 to 200 characters.",
  accountNameDuplicate: 'An account named "{{name}}" already exists.',
  accountBalance: "Current Balance",
  accountType: "Account Type",
  accountChecking: "Checking",
  accountSavings: "Savings",
  accountBankType: "Account type is set by your bank.",
  accountDescription: "Description",
  accountDescriptionPlaceholder: "Enter account description",
  accountIcon: "Account Icon",
  createAccount: "New Account",
  editAccount: "Edit Account",
  viewAccount: "View Account",
  deleteAccount: "Delete Account",
  accountDeleteAnalyzing: "Analyzing impact...",
  accountDeleteAnalysisFailed:
    'We could not check what deleting "{{name}}" would remove.',
  accountDeleteAnalysisHelp:
    "Check your connection and try again before continuing.",
  accountDeleteChanged:
    "The account or its related data changed. Review the updated details and choose again before deleting.",
  accountDeleteWarning: 'You are about to delete "{{name}}".',
  accountDeleteAffected:
    "Budget flows: {{flows}}. Schedules: {{schedules}}. Scheduled changes: {{changes}}.",
  accountDeleteThoseFlows: "Those flows",
  accountDeleteChoice: "What happens to those flows",
  accountDeleteMove: "Move them to {{name}}",
  accountDeleteBlockedReplacement: "{{name}} (would transfer to itself)",
  accountDeleteRemoveFlows: "Delete them too",
  accountDeleteKeepFlows:
    "The flows and their schedules are kept and will use the account you picked.",
  accountDeleteRemoveHelp:
    "The affected flows, schedules and scheduled changes will be permanently removed.",
  accountDeleteHistoryKept:
    "Recorded payments, receipts and history are kept, including their original historical details.",
  accountDeleteMoveBalance:
    "The effect of payments on active schedules moves to the selected account. Opening balances and archived payments are excluded.",
  accountDeleteKeepBalances:
    "Balances in your remaining accounts stay the same.",
  accountDeleteImports:
    "Unfinished imports for this account are canceled. Existing payment matches are kept.",
  accountDeleteCannotUndo: "This deletion cannot be undone.",
  accountDeleteUnconfirmed:
    "Deletion needs confirmation. Retry checks the same request; it does not start another deletion.",
  accountDeleting: "Deleting...",
  accountChangedSinceOpen: "This account changed since you opened it.",
  accountReorder: "Reorder accounts",
  accountOrderChanged:
    "The accounts changed. Review the current order, then drag again.",
  accountUnconfirmed:
    "Your save needs confirmation. Save again to check the same request before making other changes.",
  amountRequired: "Enter an amount.",
  amountInvalid: "Enter a valid amount for this currency.",

  moreOptions: "More Options",
  gridSettings: "Grid Settings",
  gridColumnLayout: "Column Layout",
  gridFlexColumns: "Flex Columns",
  gridFixedColumns: "Fixed Width Columns",
  gridAutoSize: "Auto-Size Columns",
  gridVisibleColumns: "Visible Columns",
  gridColumnsTab: "Columns",
  plannerRowHeaders: "Row Headers",
  plannerHeader_none: "No Headers",
  plannerHeader_week: "Week Headers",
  plannerHeader_month: "Month Headers",
  plannerHeader_quarter: "Quarterly Headers",
  plannerHeader_year: "Yearly Headers",
  "plannerHeader_pay-period": "Pay Period Headers",
  gridReset: "Reset to Defaults",
  gridMoveColumn: "Move {{name}} column",
  gridBudget: "Budget",
  gridTheme: "Theme",
  gridIconSet: "Icon Set",
  gridSharing: "Sharing",
  gridPersonal: "Personal",
  gridPrivate: "Private",
  gridShared: "Shared",
  gridUpdating: "Updating budgets",
  gridCustom: "Custom",
  gridDefault: "Default",
  gridReorder: "Reorder budgets",

  welcomeTitle: "Welcome",
  welcomeHeading: "Welcome to Essential Budget!",
  welcomeSubtitle: "Your personal finance command center",
  welcomeDescription:
    "See exactly how much you’ll have next week, next month, or next payday. No more surprises, no more overdrafts.",
  welcomeGetStarted: "Get Started",
  welcomeHowItWorks: "How it works",
  welcomeContinue: "Continue",
  welcomePlan: "Plan",
  welcomePlanHelp:
    "Schedule your income and expenses to see your future cash flow",
  welcomeAdapt: "Adapt",
  welcomeAdaptHelp: "Adjust your budget as life changes and stay on track",
  welcomeRelax: "Relax",
  welcomeRelaxGlyph: "Re<umbrella/>ax",
  welcomeRelaxHelp: "Know exactly what you can afford before you spend",
  welcomeChoose: "How would you like to start?",
  welcomeBudgetFirst: "Start with a budget",
  welcomeBudgetFirstHelp:
    "Set up your budget now: use a sample or build it yourself.",
  welcomeReceiptsFirst: "Start by capturing receipts",
  welcomeReceiptsUnavailable: "Receipt capture is not available yet.",
  welcomeRecommended: "Recommended",
  welcomeSampleTitle: "Start with Sample Budget",
  welcomeSampleHelp:
    "Perfect for exploring the app or modifying to fit your finances!",
  welcomeManualTitle: "Start from Scratch",
  welcomeManualHelp: "Create your budget manually.",
  welcomeSampleName: "Sample Budget",
  welcomeSampleConfirm:
    "Choose your currency and the date to start the sample schedules. All amounts are examples that you can change.",
  welcomeStartDate: "Sample start date",
  welcomeCreateSample: "Create sample budget",
  welcomeSamplePending:
    "Your sample request needs confirmation. Retry to check the same request before starting another budget.",
  welcomeWorking: "Confirming your changes…",
  welcomeBack: "Back",

  budgetBackupRetainedHelp:
    "This budget was deleted. Download an existing encrypted backup to recover the data saved at that time. Use the passphrase saved for that backup.",
  budgetDeleteSchedules: "Schedules",
  budgetDeleteOccurrenceChanges: "Changed occurrences",
  budgetDeleteReceipts: "Receipts",
  budgetDeleteShoppingLists: "Shopping lists",
  budgetDeleteRecipes: "Recipes",
  budgetDeleteBankConnections: "Budget bank connections",
  budgetDeleteBankTransactions: "Imported bank transactions",
  budgetDeleteBlockedData:
    "This budget contains data that cannot be safely deleted yet.",
  budgetDeleteBlockedFiles:
    "This budget contains files that cannot be safely removed yet. Deletion is unavailable while those files remain.",
  budgetDeleteBlockedDeliveries:
    "A notification delivery is still pending or needs confirmation. Check again after it finishes.",
  budgetDeleteBlockedWork:
    "Background work must finish or have its outcome confirmed before this budget can be deleted.",
  budgetDeleteReading: "Reviewing this budget…",
  budgetDeleteAffected: "Records to delete",
  budgetDeleteEmpty: "This budget has no financial records.",
  budgetDeleteBackups_one:
    "One completed encrypted backup will remain available.",
  budgetDeleteBackups_other:
    "{{count}} completed encrypted backups will remain available.",
  budgetDeleteBackupHelp:
    "Existing backups and their images remain available under Deleted budgets on the Budgets page. A backup contains only the data saved when it was created; deletion does not create a new backup.",
  budgetDeleteNoBackup:
    "There is no completed backup to recover this budget. Cancel and create a backup first if you want to keep a recovery copy.",
  budgetDeleteJobs_one:
    "One active background job will be settled before deletion.",
  budgetDeleteJobs_other:
    "{{count}} active background jobs will be settled before deletion.",
  budgetDeleteJobSchedules_one: "One automatic job schedule will be disabled.",
  budgetDeleteJobSchedules_other:
    "{{count}} automatic job schedules will be disabled.",
  budgetDeleteReviewAgain: "Review again",
  budgetDeleteChanged:
    "This budget changed after your review. Review the current records before confirming deletion.",
  retainedBudgetsTitle: "Deleted budgets",
  retainedBudgetsHelp:
    "Open a deleted budget to download its retained encrypted backups. Recovery requires the passphrase for the chosen backup.",
  retainedBudgetsEmpty:
    "No deleted budgets with completed backups are available.",
  retainedBudgetDeletedAt: "Deleted {{date}}",
  retainedBudgetOpen: "Open backups for {{name}}",
  retainedBudgetsOlder: "Show older deleted budgets",
  budgetBackupTitle: "Budget backups",
  budgetBackupHelp:
    "Create a backup of this budget, then download a verified encrypted ZIP. Keep your settings and personal assets in a separate export. Recovery uses the passphrase configured for this budget.",
  budgetBackupBackgroundHelp:
    "Closing this dialog does not cancel backup work already submitted. Reopen it to check progress.",
  budgetBackupCreate: "Create budget backup",
  budgetBackupRefresh: "Refresh backups",
  budgetBackupMissingKey:
    "Set up and save your budget backup passphrase before creating its first backup.",
  budgetBackupPending_one:
    "One backup request needs confirmation. Confirm it before starting another backup.",
  budgetBackupPending_other:
    "{{count}} backup requests need confirmation. Confirm them before starting another backup.",
  budgetBackupConfirm: "Confirm pending request",
  budgetBackupSaved: "Saved backups",
  budgetBackupNone: "No completed backup is available yet.",
  budgetBackupOlder: "Show older backups",
  budgetBackupLatest: "Latest completed backup",
  budgetBackupDownload: "Download backup from {{date}}",
  budgetBackupJobs: "Backup activity",
  budgetBackupNoJobs: "No backup work has been submitted.",
  budgetBackupOlderJobs: "Show older activity",
  budgetBackupCheck: "Check progress",
  budgetBackupCancelJob: "Cancel backup work",
  budgetBackupCancelRetry: "Confirm cancellation",
  budgetBackupStopChecking: "Stop waiting",
  budgetBackupWorking: "Checking your backup request…",
  budgetBackupQueued: "Waiting to start",
  budgetBackupRunning: "Creating and verifying backup",
  budgetBackupRetryWait: "Waiting to retry",
  budgetBackupUncertain: "Completion needs confirmation",
  budgetBackupSucceeded: "Backup completed",
  budgetBackupFailed: "Backup could not finish",
  budgetBackupCancelled: "Backup canceled",
  budgetBackupCancelling: "Cancellation requested",
  budgetBackupRetryDownload:
    "Try again to download this same saved backup, or choose another backup.",
  budgetBackupChooseAnother: "Choose another backup",
  budgetBackupHoldCleanup:
    "Temporary download access is still closing. It will expire automatically.",
  budgetBackupTrackedJob: "Current backup request",
  archiveCleanupPending:
    "Some temporary backup files still need cleanup. You can keep using the app and try again.",
  archiveCleanupPreserved:
    "Some temporary files could not be verified and were preserved. You can keep using the app and try again.",
  restoreTitle: "Restore Backups",
  restoreNotSubmitted:
    "This restore was not submitted, and its temporary preparation has ended. Continue to select and verify the backups again.",
  restoreDependencies:
    "Include the budget backups referenced by your personal settings and any personal export referenced by a budget. Select and verify the complete set again.",
  restoreScope:
    "Select complete encrypted ZIP backups to restore into your current group. You can select several budget backups and one export of settings and personal assets together.",
  restoreFiles: "Backup ZIP files",
  restorePassphraseHelp:
    "Enter the exact passphrase for each backup. Spaces and capitalization matter. Passphrases are used for this restore only.",
  restorePassphraseFor: "Passphrase for {{name}}",
  restoreVerify: "Verify backups",
  restorePreparing: "Verifying and preparing your backups…",
  restoreProgress: "Backup {{current}} of {{total}}",
  restoreReview:
    "Your selected backups have been verified. Review the restore before continuing.",
  restoreSummary:
    "Budgets: {{budgets}}. Records: {{rows}}. Images: {{images}}.",
  restoreReviewHelp:
    "Keep these choices unchecked to retain your current settings. Device preferences are applied only after the restore succeeds.",
  restoreSettings: "Use saved settings from the personal backup.",
  restoreNotifications:
    "Use notification preferences from the personal backup.",
  restoreDevice:
    "Use this backup’s language, regional format, appearance, text size, grid layouts, where budgets open, Planner choices, and report choices on this device.",
  restoreConfirm: "Restore selected backups",
  restoreSubmitting: "Submitting your restore…",
  restoreChecking: "Checking restore progress…",
  restorePendingHelp:
    "Your restore is being tracked. You can close this dialog and return to Restore Backups to check it. Wait for a confirmed result before restoring these files again.",
  restoreCheck: "Check restore {{number}}",
  restoreFinishing: "Applying your choices and refreshing your budgets…",
  restoreFinishRetry:
    "Your data is restored. Retry to finish applying your device preferences and refreshing the screen.",
  restoreComplete:
    "Restore completed and verified. Your restored budgets and personal assets are ready.",
  restoreFailed:
    "The restore did not complete. Review the error before trying again.",
  restoreAnother: "Continue",
  restoreCleanup: "Temporary cleanup has not yet been confirmed.",
  personalExportTitle: "Export Settings and Personal Assets",
  personalExportScope:
    "Includes your saved settings, themes, icons, product information, and notifications. Budget data requires a separate budget backup.",
  personalExportSheetTitle: "Personal export recovery sheet",
  personalExportDevice:
    "Include this device’s language, regional format, appearance, text size, grid layouts, where budgets open, Planner choices, and report choices.",
  personalExportCreate: "Create encrypted export",
  personalExportPreparing: "Preparing and verifying your encrypted export…",
  personalExportSending: "Sending the download to your browser…",
  personalExportCancelling: "Cancelling and cleaning up…",
  personalExportReady:
    "Your encrypted export is verified and ready. Select Save within one minute, or retry to prepare a new download.",
  personalExportSave: "Save encrypted export",
  personalExportRetry:
    "The download did not finish. Retry to prepare a new export with the same passphrase.",
  personalExportComplete:
    "The download was sent to your browser. Check that the ZIP finished saving and keep it with your backups. Recovery requires this ZIP and its passphrase.",
  personalExportCleanup:
    "Temporary archive cleanup is not confirmed. It will be checked when temporary storage is recovered.",
  personalExportCaptureCleanup:
    "Temporary server capture cleanup is not confirmed. Automatic cleanup will remove it after it expires.",
  personalExportStorageHelp:
    "Keep a copy on another drive or in separately accessible storage. A backup stored only on this device does not protect against losing it.",

  pwa_update_ready: "A new version is ready. Save your changes, then reload.",
  pwa_setup_failed:
    "Offline setup could not finish. You can keep using the website and try again.",
  pwa_later: "Later",
  pwa_retry: "Try again",
  pwa_reload: "Reload",
  recoveryTitle: "Backup Passphrase",
  recoveryBudget: "Budget: {{name}}",
  recoveryCompleteSetHelp:
    "Recovery requires a complete backup set and its passphrase, even if you lose this device.",
  recoveryPassphraseHelp:
    "Choose several randomly selected words with at least 20 characters. You can paste from a password manager. Spaces and capitalization matter.",
  recoveryPassphrase: "Backup passphrase",
  recoveryConfirm: "Confirm backup passphrase",
  recoveryShow: "Show passphrase and confirmation",
  recoverySheet: "Show recovery sheet",
  recoverySheetTitle: "Budget recovery sheet",
  recoverySheetHelp:
    "Keep this exact passphrase somewhere you can access without this device. You will also need a complete backup set. A copy stored only on the same drive does not protect against losing that drive. Protect this sheet from other people.",
  recoveryIndependent:
    "I can retrieve this passphrase without this device, for example from a printed record or a separately accessible password manager.",
  recoveryEnroll: "Set backup passphrase",
  recoveryVerified:
    "Passphrase verified. Keep your complete backup set and passphrase in separately accessible places.",
  recoveryConfigured:
    "A backup passphrase is already set. Enter it to verify access.",
  recoveryVerify: "Verify passphrase",
  recoveryChange: "Change backup passphrase",
  recoveryCurrentPassphrase: "Current backup passphrase",
  recoveryNewPassphrase: "New backup passphrase",
  recoveryNewConfirm: "Confirm new backup passphrase",
  recoveryRotate: "Save new passphrase",
  recoveryRotating:
    "Verifying your current passphrase and preparing the change…",
  recoveryRotated:
    "Backup passphrase changed and verified. New backups will use the new passphrase.",
  recoveryRotationHelp:
    "Previously created backups still need the passphrase they were created with. Keep password-manager history or the recovery sheet for each passphrase while you keep those backups. Changing the passphrase does not update existing copies.",
  recoveryUnconfirmed:
    "This save is not confirmed. Try again to check it safely before making another change.",
  recoveryPreparing: "Preparing your recovery key…",
  recoveryVerifying: "Verifying your passphrase…",
  recoverySheetBlocked:
    "Allow popups to open your recovery sheet, then try again.",
  recoveryNotBackup: "Setting a passphrase does not create a backup.",
  print: "Print",
  liveUpdatesInterrupted:
    "Live updates are interrupted. You can retry the connection.",
  createBudget: "Create Budget",
  editBudget: "Edit Budget",
  budgetFormName: "Name",
  budgetNamePlaceholder: "Enter budget name",
  requiredIndicator: "*",
  budgetNameRequired: "Required",
  budgetNameInvalid: "Use a name of 1 to 200 characters.",
  budgetNameDuplicate: "A budget named “{{name}}” already exists.",
  budgetManual: "Manual",
  budgetGenerated: "AI Generated",
  budgetFromReceipts: "From Receipts",
  budgetSourcesUnavailable:
    "AI generation and receipt-based creation are not available yet.",
  budgetTheme: "Theme",
  budgetIconSet: "Icon Set",
  budgetDefault: "Default",
  budgetCustom: "Custom",
  budgetAppearanceUnavailable:
    "Theme and icon set selection are not available yet.",
  budgetSharingUnavailable: "Sharing controls are not available yet.",
  updateConflict: "Update Conflict",
  conflictChanged: '"{{name}}" has changed',
  budgetChangedSinceOpen: "This budget changed since you opened it.",
  conflictOverwrite:
    "Your changes could not be saved because they would overwrite the other changes.",
  conflictServerVersion: "Current server version:",
  conflictUseServer: "Use Server Version",
  conflictRetryChanges: "Retry My Changes",
  conflictUseServerHelp:
    "<action>Use Server Version</action> will discard your changes and keep the current server state.",
  conflictRetryHelp:
    "<action>Retry My Changes</action> will attempt to save your changes again, which may overwrite the newer changes.",
  conflictWorking: "Checking your budget…",
  conflictReview: "Review conflict",
  cannotDeleteBudget: "Cannot Delete Budget",
  budgetOwnerCount: "This budget has {{count}} owners.",
  budgetOnlyRemoveOwnAccess: "You can only remove your own access.",
  budgetToDelete: "To delete this budget:",
  budgetOtherOwnersLeave: "Other owners must remove themselves first",
  budgetLastOwnerDelete:
    "When you are the last owner, you can then delete the budget",
  budgetCheckingOwners: "Checking budget ownership…",
  deleteBudget: "Delete Budget",
  refreshBudgets: "Refresh budgets",
  budgetName: "Budget name",
  budgetCurrency: "Currency code",
  budgetAccess: "Access",
  budgetOwner: "Owner",
  budgetEditor: "Can edit",
  budgetViewer: "Can view",
  budgetRowStatus: "{{currency}} · {{status}}",
  budgetPending: "Unconfirmed",
  deleteBudgetConfirm: "Delete “{{name}}”? This cannot be undone.",
  budgetUnconfirmed:
    "The result of this change is not confirmed. Retry to check it safely before making another change.",
  budgetRecoveryError:
    "Pending changes could not be recovered. Check that browser storage is available and retry.",
  budgetConflictHelp:
    "This budget changed elsewhere. Close this dialog, review the updated budget, and try again.",

  groups: "Groups",
  chooseGroup: "Choose a group",
  groupLink: "Group connection link",
  groupLinkHelp:
    "Paste the connection or invitation link shared by your group owner.",
  groupJoinConfirm:
    "Join this group only if you recognize its owner. Your account and group data will be stored at the address below.",
  joinGroup: "Join {{name}}",
  groupJoinCreateAccount: "Set up an account",
  groupJoinExistingAccount: "I already have an account",
  groupJoinAccept: "Join group",
  groupJoinRecover: "Continue this attempt",
  groupJoinWorking: "Joining…",
  groupJoinAttempt: "Attempt {{number}}",
  groupJoinCurrentAccount:
    "Join with your signed-in account. Your password will stay the same.",
  groupJoinRecoverOriginal:
    "An earlier attempt is saved. Continue that attempt to check its result safely.",
  groupJoinRecoveryFailed:
    "Saved joining attempts could not be read or cleared. Check that browser storage is available and retry.",
  groupJoinSaveReceipt:
    "Your account was accepted, but the result could not be saved on this device. Continue this attempt to save it before signing in.",
  groupJoinSignInToFinish:
    "Your account was accepted. Sign in to confirm access to the group.",
  groupJoinCheckingMembership: "Checking your access to the group…",
  groupJoinAccessConfirmed: "Your access to the group is confirmed.",
  groupJoinWrongAccount:
    "This invitation was accepted by a different account. Sign out and use the account from that attempt.",
  groupLinkInvalid:
    "This group link is invalid. Ask your group owner for a new link.",
  openGroup: "Open a group",
  groupConfirm: "Sign in to this group using your existing email and password.",
  groupsLoadFailed:
    "Saved groups could not be loaded. Check that browser storage is available.",
  groupsSaveFailed:
    "This group could not be saved. Check that browser storage is available and try again.",
  continue: "Continue",
  signIn: "Sign in",
  signingIn: "Signing in…",
  signInToGroup: "Sign in to {{name}}",
  signOut: "Sign out",
  email: "Email",
  password: "Password",
  openGroupHelp: "Open your group to access your budgets.",
  switchGroup: "Switch group",
  groupMembershipRequired:
    "Your account does not have access to this group. Ask the group owner for an invitation.",
  budgets: "Budgets",
  noBudgets: "No budgets yet",
  noBudgetsHelp: "Create a budget or ask an owner to share one with you.",

  local_startup_waiting: "Waiting for local startup…",
  local_startup_preparing: "Preparing local storage…",
  local_startup_credentials: "Opening local credentials…",
  local_startup_initializing: "Setting up your local database…",
  local_startup_recovering: "Recovering your local database…",
  local_startup_schema: "Preparing your local database…",
  local_startup_finishing: "Finishing local startup…",
  local_startup_failed: "Local startup needs another attempt.",
  local_startup_progress_unavailable: "Startup progress is unavailable",
  local_startup_progress_retry:
    "Local startup may still be running. Try reading its progress again.",
  local_startup_stop_waiting: "Stop waiting",
  local_startup_stopped: "You stopped waiting",
  local_startup_stopped_description:
    "Local startup may continue in the background.",
  loading_caption: "Loading...",
  brand: "Essential Budget",
  welcome: "Make room for what matters.",
  preferences: "Settings",
  dashboard: "Dashboard",
  app: "App",
  versionLabel: "v{{version}}",
  couldNotLoad: "Could not load",
  menu: "Menu",
  mainMenu: "Main Menu",
  user: "User",
  goHome: "Go to home",
  switchLight: "Switch to Light Mode",
  switchDark: "Switch to Dark Mode",
  home: "Home",
  back: "Back",
  close: "Close",
  save: "Save",
  saving: "Saving…",
  loading: "Loading…",
  retry: "Try again",
  cancel: "Cancel",
  discard: "Discard changes",
  keepEditing: "Keep editing",
  unsaved: "Discard your unsaved changes?",
  english: "English",
  spanish: "Español",
  sampleLabel: "Example: {{amount}} on {{date}}",
  items_one: "{{count}} item",
  items_other: "{{count}} items",
  oneTime: "Once on {{date}}",
  weekly_one: "Every week on {{days}}",
  weekly_other: "Every {{count}} weeks on {{days}}",
  monthly_one: "Every month on {{days}}",
  monthly_other: "Every {{count}} months on {{days}}",
  lastDay: "last day",
  group_none: "All dates",
  group_week: "Start of Week: {{date}}",
  group_month: "Start of Month: {{date}}",
  group_quarter: "Start of Quarter: {{date}}",
  group_year: "Start of Year: {{date}}",
  "group_pay-period": "Start of Pay Period: {{date}}",
  plannerAvailable: "Available",
  plannerPlanned: "Planned",
  plannerRemaining: "Remaining",
} as const;
export const commonEs = {
  groupEmailSettingsResend: "Resend",
  groupEmailSettingsSmtp: "SMTP",
  groupEmailSettingsTls: "TLS",
  groupEmailSettingsStarttls: "STARTTLS",
  groupEmailSettingsTitle: "Configuración de correo",
  groupEmailSettingsHelp:
    "Configura correos opcionales de invitación al grupo. Guardar la configuración no envía ningún mensaje. Los enlaces de invitación copiados siguen disponibles.",
  groupEmailSettingsCurrent: "Configuración actual",
  groupEmailSettingsNone: "El correo de invitación no está configurado.",
  groupEmailSettingsDeployment:
    "El correo de invitación usa la configuración del alojamiento de este grupo.",
  groupEmailSettingsActive:
    "El correo de invitación usa la configuración guardada de este grupo.",
  groupEmailSettingsDisabled:
    "El correo de invitación está desactivado para este grupo.",
  groupEmailSettingsConfigure: "Configurar correo",
  groupEmailSettingsReplace: "Reemplazar configuración de correo",
  groupEmailSettingsSave: "Guardar configuración de correo",
  groupEmailSettingsDisable: "Desactivar correo de invitación",
  groupEmailSettingsDisableConfirm:
    "¿Quieres desactivar los futuros correos de invitación de este grupo? Los correos anteriores no cambian. La configuración del alojamiento seguirá desactivada hasta que guardes una nueva configuración.",
  groupEmailSettingsRefresh: "Actualizar configuración actual",
  groupEmailSettingsRefreshNeeded:
    "Actualiza la configuración actual antes de hacer otro cambio.",
  groupEmailSettingsReadError:
    "No se pudo consultar la configuración actual. Actualiza para intentarlo de nuevo.",
  groupEmailSettingsChanged:
    "La configuración revisada cambió. Vuelve atrás y actualiza antes de elegir de nuevo.",
  groupEmailSettingsCredentialsHelp:
    "Introduce las credenciales completas del proveedor para guardarlas. Las credenciales existentes nunca se muestran. El formulario las borra después de cada intento de guardado o al cerrarlo.",
  groupEmailSettingsProvider: "Proveedor de correo",
  groupEmailSettingsSender: "Correo del remitente verificado",
  groupEmailSettingsSenderHelp:
    "Usa un remitente verificado por tu proveedor. Introduce un correo en minúsculas, de hasta 254 caracteres.",
  groupEmailSettingsGroup: "Nombre del grupo en los correos",
  groupEmailSettingsGroupHelp:
    "El nombre que verán los destinatarios, de hasta 120 caracteres.",
  groupEmailSettingsSite: "Sitio web de invitaciones",
  groupEmailSettingsSiteHelp:
    "El sitio HTTPS donde los destinatarios abren las invitaciones. Usa su origen sin ruta, barra final, parámetros de consulta ni fragmentos.",
  groupEmailSettingsApiKey: "Clave API de Resend",
  groupEmailSettingsApiKeyHelp:
    "Pega la clave completa que empieza por re_, de 8 a 256 caracteres. Los espacios no se eliminan.",
  groupEmailSettingsHost: "Nombre del servidor SMTP",
  groupEmailSettingsHostHelp:
    "Usa el nombre del servidor del proveedor en minúsculas, como smtp.example.com.",
  groupEmailSettingsPort: "Puerto SMTP",
  groupEmailSettingsPortHelp:
    "Usa un puerto compatible del proveedor, de 1 a 65535. Los puertos 25 y 587 no están disponibles. TLS suele usar 465; algunos proveedores ofrecen STARTTLS en 2525.",
  groupEmailSettingsSecurity: "Seguridad de la conexión",
  groupEmailSettingsUsername: "Usuario SMTP",
  groupEmailSettingsUsernameHelp:
    "Introduce el usuario exacto del proveedor, de hasta 1024 caracteres. Los espacios se conservan.",
  groupEmailSettingsPassword: "Contraseña SMTP",
  groupEmailSettingsPasswordHelp:
    "Pega la contraseña completa del proveedor, de hasta 4096 caracteres. Los espacios se conservan.",
  groupEmailSettingsFieldError:
    "Revisa {{field}} siguiendo las indicaciones anteriores.",
  groupEmailSettingsHistory: "Cambios anteriores de configuración",
  groupEmailSettingsHistoryHelp:
    "Estos resultados describen intentos anteriores de guardado. Solo Configuración actual muestra lo que está activo ahora. Consultar un intento original nunca vuelve a guardar la configuración.",
  groupEmailSettingsNoHistory:
    "No hay cambios de configuración guardados para este administrador en este dispositivo.",
  groupEmailSettingsAttempt: "Cambio de configuración {{number}}",
  groupEmailSettingsConfigureAction: "Guardar configuración del proveedor",
  groupEmailSettingsDisableAction: "Desactivar correo de invitación",
  groupEmailSettingsRecorded:
    "Este cambio original de configuración se guardó.",
  groupEmailSettingsRecordedAt: "Guardado: {{when}}",
  groupEmailSettingsUnknown:
    "El resultado de este intento es desconocido. Consulta el original antes de introducir credenciales para un nuevo cambio.",
  groupEmailSettingsAbsent:
    "Aún no hay un resultado guardado para este original. Una solicitud demorada puede completarse. Consulta de nuevo más tarde; un nuevo cambio requiere otra revisión y nuevas credenciales.",
  groupEmailSettingsCheckOriginal: "Consultar cambio original de configuración",
  groupEmailSettingsUnsaved:
    "Este cambio se confirmó, pero su comprobante no se ha guardado en este dispositivo.",
  groupEmailSettingsSaveReceipt: "Guardar este comprobante",
  groupEmailSettingsRecoveryError:
    "No se pudo leer o guardar parte del historial. Vuelve a cargarlo o guarda un comprobante mostrado antes de hacer otro cambio.",
  groupEmailSettingsReloadHistory:
    "Volver a cargar el historial de configuración",
  ownerRecoveryTitle: "Recuperar acceso de propietario del grupo",
  ownerRecoveryIntroduction:
    "Recupera una cuenta administradora existente con tu acceso de administración del proyecto de Supabase. Puedes empezar sin recibir correo ni haber iniciado sesión antes. Esto no crea una cuenta ni cambia el rol de nadie.",
  ownerRecoveryProject: "Proyecto de Supabase: {{project}}",
  ownerRecoveryFind: "Buscar cuenta administradora",
  ownerRecoveryEmail: "Correo de la cuenta administradora",
  ownerRecoveryToken: "Token de acceso de administración de Supabase",
  ownerRecoveryTokenHelp:
    "Usa un token autorizado para consultar este proyecto y revelar sus claves de API secretas. Una clave del proyecto o tu contraseña del grupo no sirven. El token se usa para esta solicitud y la aplicación no lo guarda. Pégalo de nuevo para cada búsqueda, código nuevo o consulta de una solicitud original.",
  ownerRecoveryShowToken: "Mostrar token de acceso",
  ownerRecoverySelected: "Cuenta administradora seleccionada: {{email}}",
  ownerRecoveryMissing:
    "Ninguna cuenta administradora coincide con esta dirección de correo.",
  ownerRecoveryIneligible:
    "Esta cuenta no es una cuenta administradora activa del grupo que pueda usar la recuperación de propietario.",
  ownerRecoveryReplace:
    "Un código nuevo reemplaza los códigos anteriores de esta cuenta. La contraseña solo cambia cuando se usa el código para completar la recuperación.",
  ownerRecoveryCheckHelp:
    "Consulta la solicitud original de código para {{email}} con acceso actual de administración del proyecto. Esto no crea otro código ni cambia una contraseña.",
  ownerRecoveryOriginalOnly:
    "Esta solicitud de código tiene un original guardado. Cierra este formulario y consulta esa solicitud original abajo antes de crear otro código.",
  ownerRecoveryNoHistory:
    "No hay solicitudes de códigos de recuperación de propietario guardadas para esta conexión del grupo en este dispositivo.",
  ownerRecoveryIssued:
    "Esta solicitud original de código se registró. No confirma un cambio de contraseña ni que el código todavía se pueda usar.",
  ownerRecoveryCodeHelp:
    "Selecciona y copia el código completo. Elige Usar un código de recuperación para establecer una contraseña nueva y vuelve a iniciar sesión. Si recuperas el acceso de otra persona, envía el código de forma privada a esa cuenta administradora. Al cerrar esta página de recuperación se elimina tu copia del código.",
  memberResetAdminTitle: "Recuperación de contraseñas de miembros",
  memberResetAdminIntroduction:
    "Busca a un miembro activo del grupo y crea un código temporal para que elija una contraseña nueva. La recuperación de quien es propietario del grupo es un proceso separado.",
  memberResetAdminFindMember: "Buscar miembro",
  memberResetAdminSelected: "Miembro seleccionado: {{email}}",
  memberResetAdminMissing:
    "Ningún miembro del grupo coincide con esta dirección de correo.",
  memberResetAdminAmbiguous:
    "Más de una cuenta coincide con esta dirección. Resuelve las cuentas duplicadas antes de crear un código de recuperación.",
  memberResetAdminIneligible:
    "Esta cuenta no es un miembro ordinario activo que pueda usar este proceso de recuperación.",
  memberResetAdminCreate: "Crear un código de recuperación nuevo",
  memberResetAdminViewCode: "Ver código de recuperación",
  memberResetAdminCodeHelp:
    "Selecciona y copia el código completo y envíalo de forma privada a este miembro. Debe elegir Usar un código de recuperación en la pantalla de inicio de sesión del grupo. Al cerrar esta página de recuperación se elimina tu copia del código.",
  memberResetAdminExpires: "Vence: {{when}}",
  memberResetAdminHistory: "Solicitudes de códigos anteriores",
  memberResetAdminNoHistory:
    "No hay solicitudes de códigos guardadas para esta cuenta administradora en este dispositivo.",
  memberResetAdminIssued:
    "Esta solicitud original de código se registró. No confirma que el miembro haya cambiado su contraseña ni que el código todavía se pueda usar.",
  memberResetAdminAbsent:
    "Aún no hay un comprobante registrado para esta solicitud original. Vuelve a consultarla más tarde.",
  memberResetAdminUnknown:
    "Se desconoce el resultado de esta solicitud original de código. Consulta la solicitud original antes de crear otro código.",
  memberResetAdminNoMaterial:
    "El código ya no está disponible en esta vista. El historial guardado no puede recrearlo.",
  memberResetAdminCheckGrant: "Consultar solicitud original del código",
  memberResetAdminConfirm:
    "¿Quieres crear un código temporal de recuperación de contraseña para {{email}}? Vence después de 30 minutos.",
  memberResetAdminReplaceWarning:
    "Un código nuevo reemplaza los códigos anteriores de este miembro. Su contraseña solo cambia cuando usa el código para completar la recuperación.",

  memberResetTitle: "Recuperación de contraseña",
  memberResetGroup: "Grupo: {{name}}",
  memberResetIntroduction:
    "Usa un código temporal de quien administra tu grupo para elegir una contraseña nueva. También puedes consultar un intento anterior.",
  memberResetUseCode: "Usar un código de recuperación",
  memberResetSetPassword: "Establecer contraseña nueva",
  memberResetCheckOriginal: "Consultar intento original",
  memberResetOriginalFormTitle: "Consultar una recuperación anterior",
  memberResetNewFormTitle: "Elegir una contraseña nueva",
  memberResetCode: "Código temporal de recuperación",
  memberResetCodeHelp:
    "Pega el código completo de este grupo. Mantenlo privado y úsalo solo en esta pantalla de recuperación.",
  memberResetOriginalCodeHelp:
    "Pega el mismo código que usaste en este intento. Esto solo consulta su resultado registrado y no cambia tu contraseña.",
  memberResetNewPassword: "Contraseña nueva",
  memberResetPasswordHelp:
    "Elige una contraseña nueva para este grupo. Se aplican los requisitos de contraseña del grupo. Puedes pegar una contraseña de tu gestor de contraseñas.",
  memberResetShowPassword: "Mostrar contraseña",
  memberResetUseOriginal:
    "Hay un intento anterior guardado. Cierra este formulario y consulta ese intento original abajo antes de usar otro código.",
  memberResetReloadHistory: "Volver a cargar intentos guardados",
  memberResetStorageError:
    "No se pudo leer o guardar parte del historial. Vuelve a cargar los intentos guardados o guarda los resultados mostrados que aún lo necesiten.",
  memberResetHistory: "Intentos de recuperación anteriores",
  memberResetNoHistory:
    "No hay intentos de recuperación guardados para esta cuenta en este dispositivo.",
  memberResetAttempt: "Intento de recuperación {{number}}",
  memberResetCommitted:
    "Esta recuperación original se completó. Inicia sesión con tu contraseña actual para confirmar el acceso.",
  memberResetRefused:
    "Esta recuperación original fue rechazada. Pide un código nuevo a quien administra tu grupo si aún necesitas ayuda.",
  memberResetAttempting:
    "Este intento original aún no tiene un resultado final. Vuelve a consultarlo más tarde.",
  memberResetAbsent:
    "Aún no hay un resultado registrado para este intento original. Una solicitud retrasada todavía puede terminar. Vuelve a consultarlo más tarde.",
  memberResetUnknown:
    "Se desconoce el resultado de este intento original. Consúltalo con el mismo código de recuperación.",
  memberResetUnsaved:
    "Este resultado se muestra ahora, pero no se ha guardado en este dispositivo.",
  memberResetRepairStorage: "Guardar este resultado",
  memberResetSignInAgain: "Volver a iniciar sesión",
  memberResetRetired:
    "Esta vista de recuperación se ha cerrado. Abre de nuevo la recuperación de contraseña para el grupo y la cuenta seleccionados.",
  memberResetUnavailable:
    "La recuperación de contraseña no está disponible en esta conexión.",

  groupInvitationEmailInvalidRecipient:
    "Escribe una dirección de correo válida de hasta 254 caracteres.",
  groupInvitationSendEmail: "Enviar invitación por correo",
  groupInvitationEmailConsent:
    "Este correo contiene un enlace de invitación de un solo uso. Envíalo solo a alguien que quieras invitar a este grupo.",
  groupInvitationEmailOptional:
    "El envío de correo debe estar configurado para este grupo. También puedes copiar el enlace de invitación.",
  groupInvitationEmailRecipient: "Correo del destinatario",
  groupInvitationEmailLanguage: "Idioma del correo",
  groupInvitationEmailEnglish: "Inglés",
  groupInvitationEmailSpanish: "Español",
  groupInvitationEmailRepeatWarning:
    "Si no se confirmó un envío anterior, consulta ese intento antes de volver a enviar para evitar correos duplicados.",
  groupInvitationEmailHistory: "Correos de invitación",
  groupInvitationEmailHistoryHelp:
    "Consultar un resultado original no envía otro correo. La aceptación del proveedor no confirma la entrega en la bandeja de entrada ni la incorporación al grupo.",
  groupInvitationEmailTo: "Correo para {{recipient}}",
  groupInvitationEmailSending: "Enviando correo de invitación…",
  groupInvitationEmailChecking: "Consultando el resultado original…",
  groupInvitationEmailAttempting:
    "El intento de envío original sigue en curso. Consulta su resultado en unos momentos.",
  groupInvitationEmailAccepted: "El proveedor de correo aceptó el mensaje.",
  groupInvitationEmailRejected:
    "No se envió el correo. Revisa la configuración del correo o copia el enlace de invitación.",
  groupInvitationEmailUnknown:
    "No se pudo confirmar el envío. Consulta el resultado original antes de decidir si quieres volver a enviar.",
  groupInvitationEmailAbsent:
    "No se encontró el intento original. Puede que una solicitud anterior siga finalizando. Consulta de nuevo antes de decidir si quieres enviar otro correo.",
  groupInvitationEmailRecoveryError:
    "Este navegador no pudo leer o guardar la información de recuperación del correo. Revisa las acciones guardadas antes de enviar otro correo.",
  groupInvitationEmailSaveError:
    "Se confirmó el resultado, pero este navegador no pudo guardarlo. Mantén esta página abierta y consulta el resultado original para intentar guardarlo de nuevo.",

  groupInvitationEmailSubject: "Tu invitación a un grupo de Essential Budget",
  groupInvitationEmailIntro:
    "Te han invitado a unirte a un grupo en Essential Budget.",
  groupInvitationEmailGroup: "Grupo",
  groupInvitationEmailExpires: "Caduca",
  groupInvitationEmailInstructions:
    "Abre el enlace para revisar el grupo y elegir cómo unirte. Este enlace se puede usar una sola vez. Unirse no comparte ningún presupuesto automáticamente.",
  groupInvitationEmailPrivacy:
    "Mantén este enlace en privado. Si no esperabas esta invitación, puedes ignorar este correo.",

  groupInvitationsRefresh: "Actualizar invitaciones",
  groupInvitationsTitle: "Invitaciones al grupo",
  groupInvitationsUnavailable:
    "Las invitaciones al grupo requieren acceso de administrador vigente.",
  groupInvitationsHelp:
    "Crea un enlace de un solo uso para invitar a alguien a este grupo. Unirse no da acceso a ningún presupuesto.",
  groupInvitationCreate: "Crear invitación",
  groupInvitationRevoke: "Revocar invitación",
  groupInvitationConfirmIssue:
    "Este enlace caduca después de siete días y se puede usar una sola vez. Compártelo en privado con la persona indicada. Cópialo antes de salir de esta página.",
  groupInvitationConfirmRevoke:
    "Esta invitación dejará de funcionar. Revocar un enlace no elimina a quien ya se haya unido.",
  groupInvitationChanged:
    "Esta invitación ha cambiado. Cierra este diálogo y revisa su estado actual.",
  groupInvitationSaved: "Se confirmó el cambio.",
  groupInvitationPending: "Lista para usar",
  groupInvitationAccepted: "Usada",
  groupInvitationRevoked: "Revocada",
  groupInvitationDeclined: "Rechazada",
  groupInvitationExpired: "Caducada",
  groupInvitationCreated: "Invitación creada el {{date}}",
  groupInvitationExpires: "Caduca el {{date}}",
  groupInvitationsEmpty: "Todavía no hay invitaciones al grupo.",
  groupInvitationsLoadMore: "Cargar más invitaciones",
  groupInvitationViewLink: "Ver enlace de invitación",
  groupInvitationLinkUnavailable:
    "Este enlace ya no está disponible para copiar. Para enviar un enlace nuevo, revoca esta invitación y crea otra.",
  groupInvitationLinkHelp:
    "Comparte este enlace en privado. Selecciona el texto para copiarlo manualmente. El enlace ya no estará disponible aquí después de salir o recargar esta página.",
  groupInvitationLinkLabel: "Enlace de invitación",
  groupInvitationCopy: "Copiar enlace",
  groupInvitationCopied: "Enlace copiado.",
  groupInvitationRecoveryTitle: "Invitaciones sin confirmar",
  groupInvitationRecoveryHelp:
    "Comprueba el resultado original antes de repetir una acción. Comprobarlo nunca crea un enlace de reemplazo. No se puede volver a copiar un enlace de una visita anterior.",
  groupInvitationRecoverIssue: "Solicitud {{number}}: crear invitación",
  groupInvitationRecoverRevoke: "Solicitud {{number}}: revocar invitación",
  groupInvitationRetryOriginal: "Comprobar resultado original",
  groupInvitationRecoveryError:
    "No se pudieron comprobar las acciones de invitación guardadas. Compruébalas antes de hacer otro cambio.",
  groupInvitationCheckSaved: "Comprobar acciones guardadas",

  notificationsTitle: "Notificaciones",
  notificationsUnavailable:
    "Las notificaciones no están disponibles en este grupo.",
  notificationsEmpty: "Aún no hay notificaciones.",
  notificationsEmptyHelp: "Las nuevas notificaciones aparecerán aquí.",
  notificationsUnread_one: "{{count}} notificación sin leer",
  notificationsUnread_other: "{{count}} notificaciones sin leer",
  notificationsUnread: "Sin leer",
  notificationsEarlier: "Anteriores",
  notificationsOpenPage: "Ver todas las notificaciones",
  notificationsSelect: "Selecciona una notificación para ver sus detalles.",
  notificationsMarkRead: "Marcar como leída",
  notificationsMarkAllRead: "Marcar todas como leídas",
  notificationsLoadMore: "Cargar más notificaciones",
  notificationsPreparing: "Cargando las notificaciones restantes…",
  notificationsSaved: "Estado de lectura confirmado.",
  notificationsResults: "Resultados de lectura",
  notificationsResultCounts:
    "Confirmadas: {{succeeded}}. Fallidas: {{failed}}. Sin confirmar: {{uncertain}}.",
  notificationsResultItem: "{{count}} notificaciones: {{status}}",
  notificationsPending_one:
    "No se ha confirmado el resultado de marcar {{count}} notificación como leída.",
  notificationsPending_other:
    "No se ha confirmado el resultado de marcar {{count}} notificaciones como leídas.",
  notificationsReadAction_one:
    "Marcar {{count}} notificación seleccionada como leída.",
  notificationsReadAction_other:
    "Marcar {{count}} notificaciones seleccionadas como leídas.",
  notificationsRecoveryError:
    "No se pudieron leer las acciones guardadas de notificaciones. Revísalas antes de hacer otro cambio.",
  notificationsCheckSaved: "Revisar acciones guardadas",
  notificationsRetryOriginal: "Comprobar resultado original",
  notificationsRefreshRequired:
    "Actualiza las notificaciones para ver su estado actual.",
  notificationsReadConflict:
    "Una notificación seleccionada cambió. Actualízala y revísala antes de elegir otra acción.",
  notificationsReadPending: "Guardando estado de lectura…",
  notificationBudgetInviteTitle: "Invitación a un presupuesto",
  notificationInstanceInviteTitle: "Invitación a un grupo",
  notificationBudgetUpdatedTitle: "Presupuesto actualizado",
  notificationAccessChangedTitle: "Acceso modificado",
  notificationAccessRevokedTitle: "Acceso eliminado",
  notificationBudgetDeletedTitle: "Presupuesto eliminado",
  notificationUserLeftTitle: "Un miembro dejó el presupuesto",
  notificationOwnerDemotedTitle: "Terminó el acceso de propietario",
  notificationBankReauthTitle: "La conexión bancaria requiere atención",
  notificationBankRestoredTitle: "Conexión bancaria restablecida",
  notificationPriceLowTitle: "Precio más bajo en un recibo",
  notificationAnnualRecapTitle: "Resumen anual de recibos",
  notificationAccountRemovalTitle: "Aviso de eliminación de cuenta",
  notificationDigestTitle: "Facturas por vencer",
  notificationSystemTitle: "Anuncio",
  notificationSystemMessage: "Tienes una nueva notificación.",
  notificationBudgetInviteMessage: "{{actor}} te invitó a {{budget}}.",
  notificationInstanceInviteMessage: "{{actor}} te invitó al grupo {{group}}.",
  notificationHistoricalRole: "Permiso indicado en este aviso: {{role}}.",
  notificationPreviousRole: "Permiso anterior: {{role}}.",
  notificationCurrentConsent: "Revisa la invitación actual antes de responder.",
  notificationInvitationUnavailable:
    "Esta invitación ya no está pendiente o no está disponible para esta cuenta.",
  notificationAdministrator: "Administrador",
  notificationMember: "Miembro",
  notificationBudgetUpdatedMessage: "{{actor}} actualizó {{budget}}.",
  notificationAccessChangedMessage: "{{actor}} cambió tu acceso a {{budget}}.",
  notificationAccessRevokedMessage: "{{actor}} eliminó tu acceso a {{budget}}.",
  notificationBudgetDeletedMessage: "{{actor}} eliminó {{budget}}.",
  notificationUserLeftMessage: "{{actor}} dejó {{budget}}.",
  notificationOwnerDemotedMessage:
    "Terminó tu acceso de propietario a {{budget}}.",
  notificationChangedBy: "Modificado por {{actor}}.",
  notificationBankLogin:
    "Vuelve a iniciar sesión para reconectar {{institution}}.",
  notificationBankPermission: "Se revocó el permiso para {{institution}}.",
  notificationBankEnded: "Terminó la conexión con {{institution}}.",
  notificationBankRestoredMessage:
    "Se restableció la conexión con {{institution}}.",
  notificationPriceLowMessage: "Se encontró {{product}} por {{amount}}.",
  notificationStore: "Tienda: {{store}}",
  notificationBudget: "Presupuesto: {{budget}}",
  notificationAnnualRecapMessage:
    "Tu resumen de recibos de {{year}} está listo.",
  notificationReceiptsScanned_one: "{{count}} recibo analizado.",
  notificationReceiptsScanned_other: "{{count}} recibos analizados.",
  notificationAccountRemovalMessage_one:
    "Esta cuenta está programada para eliminarse después de un período de gracia de {{count}} día.",
  notificationAccountRemovalMessage_other:
    "Esta cuenta está programada para eliminarse después de un período de gracia de {{count}} días.",
  notificationDigestDate: "Preparado para {{date}}",
  notificationDigestWindow_one:
    "Incluye facturas que vencen dentro de {{count}} día.",
  notificationDigestWindow_other:
    "Incluye facturas que vencen dentro de {{count}} días.",
  notificationBillDue: "Vence el {{date}}",
  notificationTotals: "Totales por moneda",
  notificationBillName: "{{budget}}: {{flow}}",
  notificationNoBills: "Este aviso no incluye facturas.",
  notificationAccepted: "Aceptada",
  notificationDeclined: "Rechazada",
  notificationDeclinedBlocked: "Rechazada y remitente bloqueado",
  notificationResponded: "Respondida",
  notificationOpenBudget: "Abrir presupuesto",
  notificationHistoricalBudget:
    "Este aviso no proporciona acceso actual al presupuesto.",
  notificationUpdateTitle: "Actualización de la aplicación disponible",
  notificationUpdateHelp:
    "Guarda tus cambios antes de aplicar la actualización. Este aviso seguirá sin leerse hasta que se aplique la actualización.",
  notificationApplyUpdate: "Aplicar actualización",
  notificationApplyingUpdate: "Aplicando actualización…",
  notificationShowBills: "Mostrar facturas",
  notificationHideBills: "Ocultar facturas",

  budgetSharingModeTitle: "Personal o compartido",
  budgetSharingModeHelp:
    "Elige cómo se agrupa este presupuesto. El acceso y las invitaciones se revisan antes de convertirlo en personal.",
  budgetSharingModeCurrent: "Modo actual: {{mode}}",
  budgetSharingModePersonal: "Personal",
  budgetSharingModeShared: "Compartido",
  budgetSharingModeMakePersonal: "Revisar modo personal",
  budgetSharingModeMakeShared: "Revisar modo compartido",
  budgetSharingModeConfirm: "Confirmar modo del presupuesto",
  budgetSharingModePersonalHelp:
    "Convertir este presupuesto en personal elimina el acceso de lectura/edición y cancela las invitaciones pendientes de lectura/edición, incluidas las vencidas. Se conservan las personas propietarias y sus invitaciones pendientes. Los datos financieros se conservan.",
  budgetSharingModeSharedHelp:
    "El modo compartido cambia la agrupación del presupuesto. No invita a nadie ni concede acceso, y puede tener una sola persona propietaria.",
  budgetSharingModeRemoveCount:
    "Miembros que perderán acceso de lectura/edición: {{count}}",
  budgetSharingModeCancelCount:
    "Invitaciones pendientes de lectura/edición canceladas: {{count}}",
  budgetSharingModeOwnerCount:
    "Personas propietarias que conservarán el acceso: {{count}}",
  budgetSharingModeOwnerOfferCount:
    "Invitaciones pendientes de propietario conservadas: {{count}}",
  budgetSharingModeRecover:
    "Recuperar la solicitud original para convertir este presupuesto en {{mode}}.",
  budgetSharingTitle: "Compartir presupuesto",
  budgetSharingOpen: "Compartir",
  budgetSharingBudgetUnavailable: "Presupuesto no disponible",
  budgetSharingMembers: "Miembros",
  budgetSharingMembersHelp:
    "Los miembros aceptados tienen los permisos que aparecen abajo. Las invitaciones pendientes se muestran por separado.",
  budgetSharingSaved: "Cambio confirmado.",
  budgetSharingMemberUnavailable:
    "Este miembro ya no está disponible. Actualiza para revisar el acceso actual.",
  budgetSharingReadOnly:
    "Solo una persona propietaria del presupuesto puede administrar el acceso.",
  budgetSharingCoOwner:
    "Las demás personas propietarias administran su propio acceso. No puedes cambiar ni eliminar este acceso.",
  budgetSharingLastOwner:
    "Eres la última persona propietaria activa. Asigna la propiedad a otro miembro activo antes de cambiar o eliminar tu acceso.",
  budgetSharingInactive: "Cuenta inactiva o que ya no pertenece a este grupo.",
  budgetSharingDetailsHidden:
    "La persona propietaria ha ocultado los detalles del acceso. Aún puedes salir de este presupuesto.",
  budgetSharingAccessRemoved:
    "El acceso actual a este presupuesto no está disponible. Puedes revisar las solicitudes guardadas abajo.",
  budgetSharingYou: "Tú",
  budgetSharingAccepted: "Acceso aceptado",
  budgetSharingPermission: "Permiso",
  budgetSharingPermissionFor: "Permiso de {{name}}",
  budgetSharingRemoveSelf: "Eliminar mi acceso",
  budgetSharingRemove: "Eliminar miembro",
  budgetSharingLeave: "Salir del presupuesto",
  budgetSharingConfirmMember: "Confirmar cambio de miembro",
  budgetSharingConfirm: "Confirmar cambio",
  budgetSharingRecoverLeave: "Salir de este presupuesto.",
  budgetSharingRecoverRemove: "Eliminar el acceso del miembro seleccionado.",
  budgetSharingRecoverRole:
    "Cambiar el permiso del miembro seleccionado a {{role}}.",
  budgetSharingPromoteHelp:
    "Una persona propietaria puede administrar el acceso y eliminar este presupuesto. Después no podrás cambiar ni eliminar el acceso de otra persona propietaria.",
  budgetSharingSelfChangeHelp:
    "Perderás los controles de propiedad. Otra persona propietaria deberá restablecer tu acceso si lo necesitas de nuevo.",
  budgetSharingRemoveHelp:
    "Se elimina el acceso sin borrar el presupuesto. Para restablecerlo se necesita una nueva invitación.",
  budgetSharingChanged:
    "Estos datos han cambiado. Cierra este diálogo y revisa los datos actuales antes de elegir de nuevo.",
  budgetSharingInvitations: "Invitaciones pendientes",
  budgetSharingInvitationsHelp:
    "Una invitación ofrece acceso. No añade un miembro aceptado hasta que la persona destinataria acepte.",
  budgetSharingInvite: "Invitar por correo",
  budgetSharingEmail: "Correo de la persona destinataria",
  budgetSharingOfferRole: "Permiso ofrecido",
  budgetSharingReviewInvite: "Revisar invitación",
  budgetSharingConfirmInvitation: "Confirmar cambio de invitación",
  budgetSharingRecoverIssue: "Invitar a {{email}} con permiso de {{role}}.",
  budgetSharingRecoverInvitationRole:
    "Cambiar el permiso ofrecido en esta invitación a {{role}}.",
  budgetSharingRecoverBind:
    "Vincular esta invitación con la cuenta que usa actualmente el correo guardado de la persona destinataria.",
  budgetSharingRecoverCancel: "Cancelar esta invitación.",
  budgetSharingBind: "Vincular cuenta destinataria",
  budgetSharingBindHelp:
    "Una invitación sin cuenta vinculada sigue así hasta que confirmes esta acción. El acceso existente al presupuesto no cambia.",
  budgetSharingCancelInvitation: "Cancelar invitación",
  budgetSharingCancelHelp:
    "La persona destinataria ya no podrá aceptar esta invitación. El acceso ya aceptado no cambia.",
  budgetSharingRecipientLinked: "Cuenta destinataria vinculada",
  budgetSharingRecipientUnlinked: "Cuenta destinataria sin vincular",
  budgetSharingInvitationFrom: "Invitación de {{name}}",
  budgetSharingVisibility: "Detalles del acceso",
  budgetSharingVisibilityHelp:
    "Elige si los demás miembros pueden ver la lista de miembros y las invitaciones pendientes.",
  budgetSharingShowDetails: "Mostrar todos los detalles del acceso",
  budgetSharingHideDetails: "Ocultar los detalles del acceso a otros miembros",
  budgetSharingConfirmVisibility: "Confirmar visibilidad del acceso",
  budgetSharingRecoverSettings:
    "Comprobar el cambio original guardado en los ajustes del presupuesto.",
  budgetSharingRecoveryTitle: "Solicitudes de acceso",
  budgetSharingRecoveryHelp:
    "Revisa las solicitudes guardadas de miembros, invitaciones y modo del presupuesto, incluidos los presupuestos que ya no están en tu lista. Un reintento comprueba la solicitud original y no restablece un acceso eliminado después. Los cambios pendientes en los ajustes del presupuesto también se pueden comprobar en Presupuestos.",
  budgetSharingRecoveryEmpty: "No hay solicitudes de acceso guardadas.",
  budgetSharingRecoveryCount: "Solicitudes guardadas: {{count}}",
  budgetSharingRecoveryOpen: "Revisar solicitudes guardadas",
  budgetSharingRecoveryMissing: "Presupuesto no disponible {{number}}",
  budgetSharingRecoveryCheck: "Comprobar solicitudes guardadas",
  sharingResultItem: "{{name}}: {{status}}",
  invitationsTitle: "Invitaciones a presupuestos",
  invitationsHelp:
    "Revisa el permiso ofrecido antes de responder. Tu lista de presupuestos se actualiza después de responder.",
  invitationsAcceptAll: "Aceptar todas",
  invitationsDeclineAll: "Rechazar todas",
  invitationsAccept: "Aceptar",
  invitationsDecline: "Rechazar",
  invitationsDeclineBlock: "Rechazar y bloquear a quien invita",
  invitationsEmpty: "No hay invitaciones pendientes.",
  sharingUnavailable:
    "Para compartir, necesitas un grupo en línea, una sesión iniciada y almacenamiento del navegador disponible para la recuperación.",
  sharingRoleView: "Ver",
  sharingRoleEdit: "Editar",
  sharingRoleOwner: "Propietario",
  sharingInvitedBy: "Invitación de {{name}}",
  sharingOfferedRole: "Permiso ofrecido: {{role}}",
  sharingAccountUnavailable: "Datos de la cuenta no disponibles",
  sharingConfirmResponse: "Confirmar respuesta a la invitación",
  sharingConfirm: "Confirmar respuesta",
  sharingBulkConfirm:
    "Confirma estas respuestas individuales. Cada invitación puede tener un resultado distinto. Esta acción no bloquea a nadie.",
  sharingRecoverAccept: "Aceptar la invitación con permiso de {{role}}.",
  sharingRecoverDecline: "Rechazar la invitación con permiso de {{role}}.",
  sharingRecoverDeclineBlock:
    "Rechazar la invitación con permiso de {{role}} y bloquear en privado a quien invita.",
  sharingOfferChanged:
    "Esta oferta cambió o ya no está pendiente. Cierra este diálogo y revisa las invitaciones actuales antes de responder.",
  sharingResponseSaved:
    "Tu respuesta se confirmó. El acceso actual se muestra en la lista de presupuestos actualizada.",
  sharingBlockHelp:
    "El bloqueo es privado. Detiene las notificaciones de invitaciones de esa cuenta. Las ofertas pendientes siguen visibles y el acceso existente a presupuestos no cambia.",
  sharingBlocksEmpty: "No has bloqueado a nadie.",
  sharingUnblock: "Desbloquear",
  sharingUnblockConfirm:
    "¿Desbloquear a {{name}}? Las notificaciones de invitaciones pendientes de esta cuenta pueden volver a aparecer.",
  sharingBlockChanged:
    "Este bloqueo cambió o se eliminó. Cierra este diálogo y revisa la lista actual.",
  sharingBlockSaved: "Tu cambio de privacidad se confirmó.",
  sharingRecoverUnblock: "Recuperar una solicitud anterior de desbloqueo.",
  sharingRecoverBlock: "Recuperar una solicitud anterior de bloqueo privado.",
  sharingRecoveryError:
    "No se pudieron leer o borrar las solicitudes pendientes del almacenamiento del navegador. Comprueba la recuperación antes de hacer otro cambio.",
  sharingRecover: "Comprobar solicitudes pendientes",
  sharingRefreshRequired:
    "No se pudo actualizar la información. Un cambio confirmado sigue confirmado.",
  sharingRefresh: "Actualizar",
  sharingSaving: "Esperando confirmación…",
  sharingUncertain:
    "El resultado es desconocido. Reintenta la solicitud original para recuperar su resultado. Cerrar esta página conserva la solicitud de recuperación.",
  sharingRetryOriginal: "Reintentar solicitud original",
  sharingReviewConflict: "Revisar respuesta no realizada",
  sharingConflictHelp:
    "Esta solicitud no se confirmó. Revisa la lista actual antes de iniciar otro cambio. Descartar este aviso no envía ninguna solicitud.",
  sharingDismissConflict: "Descartar aviso revisado",
  sharingResults: "Resultados de las respuestas",
  sharingResultCounts:
    "Confirmadas: {{succeeded}}. No realizadas: {{failed}}. Desconocidas: {{uncertain}}.",
  sharingPreviousInvitation: "Invitación anterior",
  sharingCommitted: "Confirmada",
  sharingUnknown: "Resultado desconocido",
  sharingFailed: "No realizada",
  balanceChanged: "{{account}}: de {{before}} a {{after}}",
  homeBudgetSettings: "Destino al pulsar un presupuesto",
  homeBudgetPrompt: "Al pulsar un presupuesto, ir a:",
  homePlannerGrid: "Tabla del Planificador",
  homePlannerCalendar: "Calendario del Planificador",
  homeCharts: "Gráficos",
  homeChartPrompt: "Gráfico que se mostrará:",
  homeDestinationUnavailable:
    "Tu destino guardado aún no está disponible. Los presupuestos se abren en la tabla del Planificador hasta que elijas otro destino.",
  homeRecentReceipts: "Recibos recientes",
  homeRecentShoppingLists: "Listas de compras recientes",
  homeRecentRecipes: "Recetas recientes",
  homeThemes: "Temas",
  homeIconSets: "Conjuntos de iconos",
  homeNotifications: "Notificaciones",
  homeNoReceipts: "Aún no hay recibos",
  homeNoShoppingLists: "Aún no hay listas de compras",
  homeNoRecipes: "Aún no hay recetas",
  homeNoThemes: "Aún no hay temas",
  homeNoIconSets: "Aún no hay conjuntos de iconos",
  homeReceipt: "Recibo",
  homeLaterFeature:
    "Esta función estará disponible en una actualización futura.",
  homeReceiptsHelp: "Tus recibos más recientes aparecerán aquí.",
  homeShoppingListsHelp: "Tus listas de compras más recientes aparecerán aquí.",
  homeRecipesHelp: "Tus recetas más recientes aparecerán aquí.",
  homeThemesHelp: "Tus temas guardados aparecerán aquí.",
  homeIconSetsHelp: "Tus conjuntos de iconos guardados aparecerán aquí.",
  homeNotificationsHelp:
    "Las novedades aparecerán aquí cuando las notificaciones estén disponibles.",
  reportExportTitle: "Exportar informe",
  reportExportFormat: "Formato de archivo",
  reportExportWorkbook: "Libro de Excel (.xlsx)",
  reportExportCsv: "CSV (.csv)",
  reportExportScope:
    "Este informe cifrado contiene todas las filas coincidentes y las columnas visibles. No es una copia de seguridad completa y no puede restaurar un presupuesto ni sus imágenes.",
  reportExportCaptureHelp:
    "El informe captura tus filtros, orden de columnas, idioma y formato regional actuales al seleccionar Crear. El Planificador incluye toda la proyección filtrada con los totales completos de sus secciones; Historial incluye todos los registros coincidentes.",
  reportExportWait:
    "Espera a que terminen de cargarse los datos actuales o cierra este diálogo y actualiza antes de crear un informe.",
  reportExportPassphrase: "Frase de acceso al informe",
  reportExportConfirm: "Confirma la frase del informe",
  reportExportSheetTitle: "Hoja de recuperación del informe",
  reportExportSheetHelp:
    "Guarda esta frase exacta en un lugar al que puedas acceder sin este dispositivo. Para abrir el informe necesitas su ZIP y esta frase. Guarda la hoja por separado del ZIP y protégela de otras personas.",
  reportExportCreate: "Crear informe cifrado",
  reportExportPreparing: "Preparando y verificando tu informe cifrado…",
  reportExportSending: "Enviando la descarga a tu navegador…",
  reportExportCancelling: "Cancelando y limpiando…",
  reportExportReady:
    "Tu informe cifrado está verificado y listo. Selecciona Guardar en un minuto o reintenta para preparar una descarga nueva.",
  reportExportSave: "Guardar informe cifrado",
  reportExportRetry:
    "La descarga no terminó. Reintentar usa el mismo informe capturado y la misma frase mientras tu acceso y los datos sigan vigentes.",
  reportExportComplete:
    "La descarga se envió a tu navegador. Comprueba que el ZIP terminó de guardarse. Para abrirlo necesitas este ZIP y su frase de acceso.",
  reportExportCleanup:
    "No se ha confirmado la limpieza del archivo temporal. Se comprobará al recuperar el almacenamiento temporal.",
  reportExportStorageHelp:
    "Guarda la frase por separado del ZIP. Una copia guardada solo en este dispositivo no te protege si lo pierdes.",
  reportExportCsvHelp:
    "CSV usa UTF-8, comas y un punto decimal para los importes. Importa los identificadores y los importes exactos como texto. Se añade un apóstrofo protector al texto que podría interpretarse como una fórmula de hoja de cálculo; conserva ese prefijo en los valores no confiables.",
  reportExportWorkbookHelp:
    "Excel conserva los encabezados y los estilos de sección. Los importes que superan la precisión numérica de la hoja se mantienen exactos como texto. Los libros grandes usan memoria del navegador; elige CSV si la memoria o los límites de celdas y hojas de Excel impiden prepararlos.",
  reportExportOpen: "Cómo abrir el informe cifrado",
  reportExportOpenHelp:
    "Extrae el ZIP en una carpeta privada. Con age, ejecuta estos comandos en esa carpeta e introduce la frase del informe cuando se solicite. Lee manifest.json para confirmar el formato del documento y elegir la extensión de archivo correspondiente.",
  reportExportManifestCommand:
    "age --decrypt --identity key.age --output manifest.json manifest.age",
  reportExportDocumentCommand:
    "age --decrypt --identity key.age --output report.{{extension}} document.age",
  reportExportOpenWarning:
    "El documento y el manifiesto recuperados no están cifrados. Guárdalos en privado y elimina las copias que ya no necesites. No se requiere la instalación original.",
  reportExportYes: "Sí",
  reportExportNo: "No",
  reportExportDifference: "Diferencia",
  reportExportHistoryWorksheet: "Informe del historial",

  reportSankey: "Diagrama del flujo de caja",
  reportSankeySettings: "Ajustes del gráfico - Diagrama del flujo de caja",
  reportSankeyNoLevels:
    "Ningún evento tiene uno de los niveles seleccionados. Elige más niveles en los ajustes del informe.",
  reportSankeyKeyboardHelp:
    "Usa Tab para enfocar un nodo o enlace. Usa las flechas, Inicio o Fin para moverte entre nodos. Pulsa Intro o Espacio para seleccionar y luego Abrir elemento seleccionado para consultar o editar. Pulsa Escape para borrar la selección. Haz doble clic o toca dos veces para abrir.",
  reportInnerLabels: "Mostrar etiquetas internas",
  reportAmounts: "Mostrar importes",
  reportPercentages: "Mostrar porcentajes",
  reportPercentDecimals: "Decimales: {{count}}",
  reportNodeSpacing: "Separación entre nodos: {{percent}}",
  reportNodeWidth: "Ancho de los nodos: {{percent}}",
  reportColumnSpacing: "Separación entre columnas: {{percent}}",
  reportSankeyDetailHelp:
    "Los eventos individuales se ocultan en las vistas trimestral y anual. Las programaciones trimestrales y anuales permanecen agrupadas bajo su flujo.",
  reportResetSankey: "Restablecer ajustes del diagrama",
  reportCashflowSettings: "Ajustes del gráfico - Barras del flujo de caja",
  reportPositiveAmount: "+{{amount}}",
  reportSeriesPeriod: "{{label}}, {{period}}",
  reportAmountAndCount: "{{amount}}, {{events}}",
  reportCashflowBars: "Gráfico de barras del flujo de caja",
  reportNetFlow: "Flujo neto",
  reportCashflowIncome: "Ingresos",
  reportCashflowExpense: "Gastos",
  reportTrendLine: "Mostrar línea de tendencia",
  reportWeek: "Semana {{count}}",
  reportEventCount_one: "{{count}} evento",
  reportEventCount_other: "{{count}} eventos",
  reportCashflowEmpty:
    "No hay datos de flujo de caja para este período y las cuentas visibles.",
  reportAggregateView: "Vista agregada",
  reportAggregateExplanation:
    "Esta vista muestra los totales de cada período. Cada barra incluye todos los eventos de ese tipo dentro del período.",
  reportAggregateDensity:
    "Con muchos eventos por período, mostrar cada uno individualmente dificultaría la lectura del gráfico.",
  reportAggregateEdit:
    "Para ver y editar eventos individuales, cambie a un período más corto, como semanal, período de pago o mensual.",
  reportCashflowKeyboardHelp:
    "Use Tab para ir a un segmento. Use las flechas izquierda y derecha, Inicio o Fin para desplazarse entre segmentos. Pulse Intro o Espacio para seleccionar un evento y use Abrir elemento seleccionado para verlo o editarlo. Pulse Escape para borrar la selección. Haga doble clic o toque dos veces para abrir. Las barras agregadas abren una explicación de la vista.",
  reportUnresolvedExpenses: "Gastos sin resolver",
  reportTotalUnpaid: "Total pendiente",
  reportShowDateRangeExpenses: "Mostrar gastos de intervalo de fechas",
  reportNormalizeHeights: "Normalizar altura de las barras",
  reportNormalizeExplanation:
    "Comprime los valores grandes para que los pequeños sigan visibles. Las barras con bordes dentados superan la altura mostrada. Las etiquetas muestran los importes reales.",
  reportBillLabel: "{{name}}: {{date}}, {{amount}}",
  reportBillAmount: "Importe: {{amount}}",
  reportBillDue: "Vence: {{date}}",
  reportDaysOverdue_one: "{{count}} día de atraso",
  reportDaysOverdue_other: "{{count}} días de atraso",
  reportDueToday: "Vence hoy",
  reportDaysUntil_one: "Vence en {{count}} día",
  reportDaysUntil_other: "Vence en {{count}} días",
  reportDueSoon: "¡Vence pronto!",
  reportDueThisWeek: "Esta semana",
  reportCaughtUp: "¡Todo al día!",
  reportNoUpcomingExpenses:
    "No hay gastos próximos para este período y las cuentas visibles.",
  reportNoScheduledExpenses:
    "No hay gastos programados para este período y las cuentas visibles.",
  reportTryAnotherPeriod:
    "Prueba otro período o cambia los ajustes del informe.",
  reportUnresolvedKeyboardHelp:
    "Usa Tab para ir a un gasto. Usa las flechas izquierda y derecha, Inicio o Fin para cambiar de gasto. Pulsa Intro o Espacio para seleccionarlo y Abrir elemento seleccionado para verlo o editarlo. Pulsa Escape para borrar la selección. Haz doble clic o toca dos veces para abrirlo.",

  reportSelect: "Seleccionar informe",
  reportCategory: "Desglose por categoría",
  reportShowAccounts: "Mostrar cuentas",
  reportShowCategories: "Mostrar categorías",
  reportShowSubcategories: "Mostrar subcategorías",
  reportShowFlows: "Mostrar flujos",
  reportShowEvents: "Mostrar eventos individuales",
  reportIncludeEventName: "Incluir nombres de eventos",
  reportResetCategory: "Restablecer ajustes de categorías",
  reportOpenSelection: "Abrir elemento seleccionado",
  reportDeleteSelection: "Eliminar elemento seleccionado",
  reportExpandGroup: "Expandir {{name}}",
  reportCollapseGroup: "Contraer {{name}}",
  reportCollapsedAmount:
    "{{amount}} corresponde a grupos ocultos por estos niveles de visualización.",
  reportRecordedGroup:
    "Elige un evento registrado para consultar sus detalles guardados.",
  reportCategoryHidden:
    "Elige al menos un nivel de visualización en los ajustes del informe.",
  reportCategoryNoLevels:
    "Ningún gasto tiene uno de los niveles seleccionados. Elige más niveles en los ajustes del informe.",
  reportCategoryZero:
    "Estos eventos suman cero. Sus detalles están disponibles en la leyenda del informe.",
  reportCategoryEmpty:
    "No hay gastos en este período para las cuentas visibles.",
  reportCategoryKeyboardHelp:
    "Usa Tab para ir a un segmento y pulsa Intro o Espacio para seleccionarlo. Usa Abrir elemento seleccionado para consultar o editar. Pulsa Escape para quitar la selección. Haz doble clic o toca dos veces un segmento para abrirlo.",

  reportSettings: "Ajustes del informe",
  reportVisibleAccounts: "Cuentas visibles",
  reportOpenAccount: "Abrir cuenta: {{name}}",
  reportTransferFrom: "Transferencia desde {{name}}",
  reportTransferTo: "Transferencia a {{name}}",
  reportEventsOn: "Eventos del {{date}}",
  reportNoEvents: "No hay eventos en esta fecha.",
  reportZoomIn: "Acercar",
  reportZoomOut: "Alejar",
  reportResetZoom: "Restablecer zoom",
  reportAccountBalances: "Saldos de cuentas",
  reportTotal: "Total",
  reportBalanceChange: "{{start}} → {{end}}",
  reportLabelValue: "{{label}}: {{value}}",
  reportNoAccounts:
    "Añade una cuenta a este presupuesto para mostrar sus saldos.",
  reportNoVisibleAccounts:
    "Elige las cuentas visibles en Ajustes del informe para mostrar sus saldos.",
  reportChartKeyboardHelp:
    "Usa las flechas izquierda y derecha para cambiar de fecha, arriba y abajo para elegir una cuenta y Entrar para ver los eventos. Pulsa Escape para cerrar los detalles del saldo.",
  reportLegend: "Detalles del informe",
  reportResizeLegend: "Cambiar tamaño de los detalles del informe",
  reports: "Informes",
  reportsOpening: "Abriendo informes…",
  reportsRefresh: "Actualizar informes",
  reportChangePeriod: "Cambiar período",
  reportTimePeriod: "Período",
  reportPeriod_daily: "Diario",
  reportPeriod_weekly: "Semanal",
  reportPeriod_payperiod: "Período de pago",
  reportPeriod_monthly: "Mensual",
  reportPeriod_quarterly: "Trimestral",
  reportPeriod_yearly: "Anual",
  plannerMoveAction: "Mover evento",
  plannerMoveEvent: "Mover {{name}}",
  plannerMoveInstructions:
    "Arrastra para mover este evento. Usa Alt+Flecha arriba o Alt+Flecha abajo para moverlo una fila.",
  plannerMoveChanged:
    "El planificador cambió desde que comenzó este movimiento. Revisa el evento actual y el destino antes de volver a aplicar el movimiento.",
  plannerMoveOriginal: "Movimiento original: {{name}}, de {{from}} a {{to}}.",
  plannerMoveOriginalPosition: "Posición original: {{position}}.",
  plannerMoveCurrent: "Evento actual: {{name}}, programado para el {{date}}.",
  plannerMoveAfter: "Colocar después de",
  plannerMoveFirst: "Inicio del día",
  plannerMoveAnchorMissing:
    "El evento vecino original ya no está en esta fecha. Elige otra posición.",
  plannerMovePeer: "{{name}} (vence el {{date}}, evento {{position}})",
  plannerMoveOrderHelp:
    "Los ingresos, las transferencias y los gastos mantienen su orden por tipo. Se incluyen los eventos ocultos por la búsqueda o la configuración de previsión.",
  plannerMoveUnavailable:
    "Este evento ya no está disponible para moverlo. Cierra este diálogo y actualiza el planificador.",
  plannerMoveConfirmCurrent: "Aplicar movimiento revisado",
  historyResolvedDate: "Fecha de resolución",
  historyDeletedDate: "Fecha de eliminación",
  historyUndoResolutionAction: "Deshacer la resolución",
  historyUndoDeletionAction: "Deshacer la eliminación",
  historyUndoWill: "Esta acción hará lo siguiente:",
  historyRestorePlanner: "Restaurar en el planificador",
  historyReverseBalanceHelp:
    "Ajustar el saldo de la cuenta para revertir la transacción.",
  historyCurrentFlowName: "Flujo actual: {{name}}",
  historyNoResolved: "No hay eventos resueltos",
  historyNoDeleted: "No hay eventos eliminados",
  historyPaymentCount: "Pagos registrados: {{count}}",
  history: "Historial",
  historySearch: "Buscar en el historial",
  historyOpening: "Abriendo el historial…",
  historyView: "Ver registro del historial",
  historyTitle: "Historial del evento",
  historyEvent: "Evento",
  historyEventName: "Nombre del evento",
  historyAction: "Acción",
  historyResolved: "Resuelto",
  historyDeleted: "Eliminado",
  historyAmount: "Importe",
  historyActualAmount: "Importe real",
  historyBudgetedAmount: "Importe presupuestado",
  historyPaid: "Pagado",
  historyActionDate: "Fecha de la acción",
  historyNotes: "Notas",
  historyDestination: "Cuenta de destino",
  historyFilter: "Filtrar por estado",
  historyEmpty: "No hay historial",
  historyNoResults: "No hay registros coincidentes",
  historyEmptyDescription: "Aquí aparecen los eventos resueltos y eliminados.",
  historyNoResultsDescription:
    "Prueba otra búsqueda o cambia el filtro de estado.",
  historyNoStatuses: "Elige un estado",
  historyNoStatusesDescription:
    "Selecciona Resuelto o Eliminado para mostrar el historial.",
  historyRefresh: "Actualizar el historial",
  historyStale:
    "El historial cambió. Actualiza para cargar los registros actuales.",
  historyCurrentFlowHelp:
    "Este es el flujo actual. Sus detalles pueden diferir del evento registrado.",
  historyMissingFlow:
    "El flujo original ya no está disponible. Se conservan los detalles del evento registrado.",
  historyRecordedPayments: "Estos son los pagos registrados con este evento.",
  historyRemove: "Eliminar registro del historial",
  historyRemoveTitle: "Eliminar historial de {{name}}",
  historyRemovePermanent:
    "Esto elimina permanentemente este registro del historial y los informes.",
  historyRemoveClosed:
    "La ocurrencia permanece cerrada y no volverá al planificador.",
  historyRemoveBalances:
    "Los saldos de las cuentas no cambian. Los pagos registrados se conservan.",
  historyRemoveProtected:
    "Un pago registrado está gestionado por otra fuente. Este registro del historial no se puede eliminar aquí.",
  historyRemoveChanged:
    "El presupuesto cambió después de abrir este registro. Revisa el evento actual y sus pagos antes de eliminarlo.",
  historyRemoveReview: "Revisar historial para eliminar",
  historyRemoveUnconfirmed:
    "La eliminación de {{name}} no está confirmada. Reintenta la solicitud original para comprobar el resultado.",
  historyUndo: "Deshacer acción",
  historyUndoResolution: "Deshacer la resolución de {{name}}",
  historyUndoDeletion: "Deshacer la eliminación de {{name}}",
  historyUndoHelp: "Este evento volverá al planificador.",
  historyUndoPayments:
    "Los pagos registrados volverán a estar activos. Se conservarán sus cambios en los saldos.",
  historyUndoDeleted: "Los saldos de las cuentas no cambiarán.",
  historyReverseBalance: "Revertir el cambio de saldo",
  historyReverseBalanceOn:
    "Deshacer el cambio de saldo realizado al resolver este evento.",
  historyReverseBalanceOff:
    "Conservar el cambio de saldo realizado al resolver este evento.",
  historyUndoMissingParent:
    "Este evento no puede volver al planificador porque falta su flujo o calendario original.",
  historyUndoVersionLimit: "Este registro no puede aceptar otra versión.",
  historyUndoMissingMarker:
    "El evento original ya no está marcado como cerrado. Actualiza antes de continuar.",
  historyUndoChangedSchedule:
    "El calendario original cambió para este evento. No se puede restaurar de forma segura.",
  historyUndoChangedReferences:
    "Las cuentas o la categoría originales cambiaron. Este evento no se puede restaurar de forma segura.",
  historyUndoProtectedPayment:
    "Un pago registrado se administra desde otro origen y no se puede restaurar aquí.",
  historyUndoChanged:
    "El evento o su flujo cambió después de abrirlo. Revisa el evento y los pagos actuales antes de volver a intentarlo.",
  historyUndoReview: "Revisar el evento actual",
  transactionDuplicate_one:
    "Ya hay una transacción con esta fecha e importe. Guarda solo si se trata de otro pago.",
  transactionDuplicate_other:
    "Ya hay {{count}} transacciones con esta fecha e importe. Guarda solo si se trata de otro pago.",
  transactionHelp:
    "Agrega transacciones manualmente para registrar los importes reales de este flujo presupuestado.\n\nLos cambios permanecen en este editor hasta que guardes el evento.",
  transactionSummary: "{{date}}: {{amount}}",
  transactionSummaryDescription: "{{date}}: {{amount}} · {{description}}",
  transactions: "Transacciones",
  addTransaction: "Agregar transacción",
  editTransaction: "Editar transacción",
  deleteTransaction: "Eliminar transacción",
  saveTransaction: "Guardar transacción",
  cancelTransaction: "Cancelar transacción",
  transactionDeleteAction: "Eliminar",
  transactionDate: "Fecha",
  transactionDateRequired: "Elige una fecha válida para la transacción.",
  transactionAmount: "Importe de la transacción",
  transactionAmountPositive: "Ingresa un importe mayor que cero.",
  transactionDescription: "Descripción (opcional)",
  transactionDescriptionPlaceholder: "p. ej., Compra de alimentos",
  transactionDescriptionInvalid:
    "Ingresa una descripción válida de hasta 1.000 caracteres.",
  transactionProgress: "Progreso de las transacciones",
  transactionProgressAmounts: "{{total}} de {{planned}}",
  transactionOver: "({{amount}} de más)",
  transactionUnder: "({{amount}} de menos)",
  transactionDeletePrompt: "¿Eliminar la transacción de {{amount}}?",
  transactionProtected: "Esta transacción no se puede editar aquí.",
  transactionTotalUnavailable:
    "El total de las transacciones está fuera del rango de importes admitido.",
  transactionNone: "No hay transacciones.",
  transactionConflictHelp:
    "Las transacciones actuales se muestran a continuación. Reintentar aplica solo tus cambios pendientes. Si un pago cambió o se eliminó, puede que debas volver a abrir el evento.",
  resolveOccurrence: "Resolver evento",
  deleteOccurrence: "Eliminar evento",
  deleteOccurrenceConfirm: "Confirmar eliminación",
  resolveNoTransactions: "No hay transacciones registradas",
  resolveNoTransactionsHelp:
    "Este flujo vence durante un intervalo de fechas, pero no se han registrado transacciones en este evento. ¿Quieres agregar una transacción antes de resolverlo?",
  resolveAnyway: "Resolver de todos modos",
  occurrenceResolving: "Resolviendo evento...",
  deleteOccurrenceQuestion:
    '¿Seguro que quieres eliminar el evento "{{name}}"?',
  deleteOccurrencePosition:
    "El evento n.º {{position}} se quitará del planificador y se registrará en el historial.",
  deleteOccurrenceBalanceTitle: "El saldo de la cuenta no se ajustará.",
  deleteOccurrenceBalanceHelp:
    "Las transacciones de este evento ya cambiaron el saldo de tu cuenta. Eliminar el evento archiva las transacciones y mantiene esos cambios en el saldo.",
  occurrenceResolutionProtected:
    "Este evento incluye transacciones protegidas o alcanzó su límite de versiones. No se puede resolver ni eliminar aquí.",
  occurrenceResolutionChanged:
    "Este evento cambió después de seleccionarlo. Revisa el evento actual y todas las transacciones registradas antes de reintentar esta acción.",
  editOccurrenceAction: "Editar evento",
  viewOccurrenceAction: "Ver evento",
  editOccurrence: "Editar evento de flujo",
  viewOccurrence: "Ver evento de flujo",
  occurrenceName: "Nombre",
  occurrenceNamePlaceholder: "Ingresa el nombre",
  occurrenceNameRequired: "Ingresa el nombre del evento.",
  occurrencePayOn: "Pagar el",
  occurrencePaid: "Pagado/Gastado",
  occurrenceStatusHelp:
    "Programado: El evento es futuro o está vencido y aún no se ha pagado.\n\nPagado/Gastado: Marcaste el evento como pagado, pero el banco aún no ha cambiado el saldo de tu cuenta. Permanece en el planificador con una marca de pago y sigue en tu proyección.",
  occurrenceReferenceMissing: "Ya no está disponible",
  occurrenceSearchOptions: "Buscar opciones...",
  occurrenceNoOptions: "No hay opciones disponibles",
  occurrencePayment: "Pago n.º {{position}}",
  occurrencePaymentPeriod: "Pago n.º {{position}} ({{period}})",
  occurrenceParent: "Ir al flujo principal",
  occurrenceChangedSinceOpen:
    "Este evento cambió después de abrirlo. Revisa sus valores actuales antes de aplicar tu borrador.",
  occurrenceUnconfirmed:
    "No se ha confirmado un cambio del evento. Vuelve a intentar para comprobar la solicitud original.",
  plannerOpenAccount: "Abrir cuenta {{name}}",
  plannerPaid: "Pagado",
  plannerNetFlow: "Flujo neto",
  plannerNetTotal: "Flujo neto: <amount>{{amount}}</amount>",
  plannerAmountHelp:
    "Arriba: el importe previsto. Abajo: lo que queda después de las transacciones registradas en este evento. Un recibo que el banco no ha contabilizado sigue incluido en el saldo proyectado.",
  plannerPeriod_day_one: "{{count}} día",
  plannerPeriod_day_other: "{{count}} días",
  plannerPeriod_week_one: "{{count}} semana",
  plannerPeriod_week_other: "{{count}} semanas",
  plannerPeriod_month_one: "{{count}} mes",
  plannerPeriod_month_other: "{{count}} meses",
  plannerPeriod_quarter_one: "{{count}} trimestre",
  plannerPeriod_quarter_other: "{{count}} trimestres",
  plannerPeriod_year_one: "{{count}} año",
  plannerPeriod_year_other: "{{count}} años",
  plannerBadge: "{{position}} {{period}}",
  plannerProgressLabel: "{{amount}} ({{percent}})",
  plannerIncomeAmount: "+{{amount}}",
  planner: "Planificador",
  plannerOpening: "Abriendo el planificador...",
  plannerRefresh: "Actualizar el planificador",
  plannerStale:
    "Esta previsión puede estar desactualizada. Reintenta para cargar los datos financieros actuales.",
  plannerCalendarView: "Cambiar a vista de calendario",
  plannerGridView: "Cambiar a vista de tabla",
  plannerForecast: "Período de previsión",
  plannerForecastYears_one: "Previsión: {{count}} año",
  plannerForecastYears_other: "Previsión: {{count}} años",
  plannerGrouping: "Agrupar eventos",
  plannerGroup_none: "Sin agrupación",
  plannerGroup_week: "Semana",
  plannerGroup_month: "Mes",
  plannerGroup_quarter: "Trimestre",
  plannerGroup_year: "Año",
  "plannerGroup_pay-period": "Período de pago",
  plannerCalendarOptions: "Opciones del calendario",
  plannerView_dayGridMonth: "Mes",
  plannerView_dayGridWeek: "Semana",
  plannerView_dayGridDay: "Día",
  plannerPrevious: "Período anterior",
  plannerNext: "Período siguiente",
  plannerToday: "Ir a hoy",
  plannerGoToDate: "Ir a la fecha",
  plannerEventsPerDay_one: "{{count}} evento por día",
  plannerEventsPerDay_other: "{{count}} eventos por día",
  plannerAllEvents: "Todos los eventos por día",
  plannerMoreEvents_one: "+{{count}} más",
  plannerMoreEvents_other: "+{{count}} más",
  plannerSelectEvent: "Seleccionar {{name}} el {{date}}",
  plannerNoResults: "Ningún evento coincide con tu búsqueda.",
  plannerNoEvents: "No hay eventos de flujos",
  plannerEventsDescription:
    "Los eventos se generan a partir de las programaciones de tus flujos.",
  plannerProgress: "Progreso del gasto",
  plannerIncomeTotal: "Ingresos: {{amount}}",
  plannerExpenseTotal: "Gastos: {{amount}}",
  plannerDue: "Vencimiento",
  plannerStatus: "Estado",
  plannerPending: "Pendiente",
  plannerScheduled: "Programado",
  flowReorder: "Reordenar flujos",
  flowOrderChanged:
    "Los flujos cambiaron mientras los movías. Revisa la lista actualizada y vuelve a mover el flujo.",
  flowMove: "Mover {{name}}",
  flowMoveInstructions:
    "Mantén Alt y presiona Flecha arriba o Flecha abajo para mover este flujo.",
  scheduleAmountNonnegative: "Ingresa un importe igual o mayor que cero.",
  schedulePositionInvalid: "Ingresa un número de pago entero positivo válido.",
  scheduleIntervalInvalid: "Ingresa un intervalo entero entre 1 y 10.000.",
  scheduleDaysRequired: "Selecciona al menos un día de la semana.",
  scheduleDatesRequired: "Selecciona al menos una fecha del mes.",
  scheduleDateRequired: "Elige una fecha de pago válida.",
  scheduleStartRequired: "Elige una fecha de inicio válida.",
  scheduleStartSelection:
    "Elige una fecha de inicio que coincida con los días seleccionados.",
  scheduleEndInvalid: "Elige una fecha de fin válida.",
  scheduleEndRequired: "Elige una fecha de fin para este intervalo de fechas.",
  scheduleEndAfterStart:
    "La fecha de fin debe ser posterior a la fecha de inicio.",
  scheduleEndOnAfterStart:
    "La fecha de fin debe ser igual o posterior a la fecha de pago.",

  flowNameHelp:
    "Nombre que se muestra en la cuadrícula o el calendario del planificador, el historial, los gráficos, etc.",
  flowBankHelp:
    "El nombre del comercio tal como aparece en el estado de cuenta. Se usa para asociar transacciones bancarias y cargadas con los pagos programados de este flujo.",
  scheduleNoEndDate: "Sin fecha de finalización",

  fieldMoreInformation: "Más información sobre {{field}}",
  flowProgressHelp:
    "Muestra una barra de progreso en las filas de este flujo en el planificador a medida que se registran transacciones respecto al importe previsto.",
  flowRangeHelp:
    "El gasto abarca desde cada ocurrencia hasta el día anterior a la siguiente, como las compras del mes, en lugar de vencer en una sola fecha. El evento muestra el intervalo de fechas y se resuelve cuando las transacciones registradas alcanzan el importe previsto.",
  scheduleSummaryOnce: "{{amount}} el {{start}}",
  scheduleSummaryRange: "{{amount}} del {{start}} al {{end}}",
  scheduleSummaryRecurring:
    "{{amount}} {{frequency}} los {{days}}{{dates}} ({{events}})",
  scheduleSummaryStarting: " desde el {{start}}",
  scheduleSummaryBounds: " del {{start}} al {{end}}",
  scheduleCountAnnual: "{{count}}/año",
  scheduleCountTotal_one: "{{count}} evento",
  scheduleCountTotal_other: "{{count}} eventos",
  scheduleCountUnavailable: "cantidad de eventos no disponible",
  scheduleEveryWeeks: "Cada {{count}} semanas",
  scheduleEveryMonths: "Cada {{count}} meses",
  scheduleLast: "Último",
  scheduleOrdinal_ordinal_one: "{{count}}.º",
  scheduleOrdinal_ordinal_two: "{{count}}.º",
  scheduleOrdinal_ordinal_few: "{{count}}.º",
  scheduleOrdinal_ordinal_other: "{{count}}.º",
  scheduleSun: "dom",
  scheduleMon: "lun",
  scheduleTue: "mar",
  scheduleWed: "mié",
  scheduleThu: "jue",
  scheduleFri: "vie",
  scheduleSat: "sáb",

  datePickerShowYear: "Mostrar selector de año",
  datePickerHideYear: "Ocultar selector de año",
  datePickerPreviousMonth: "Mes anterior",
  datePickerNextMonth: "Mes siguiente",
  datePickerMonth: "Selecciona un mes",
  datePickerYear: "Selecciona un año",
  scheduleAmountLabel: "Programación {{number}}: {{amount}}",
  gridFlow: "Flujo",
  gridCategory: "Categoría",
  flowAutoPay: "Pago automático",
  flowDateRange: "Rango de fechas",
  flowSpansPeriod: "Vence durante un rango de fechas",
  flowShowProgress: "Mostrar progreso de gastos",
  flowPending: "Esperando confirmación",
  refreshFlows: "Actualizar flujos",
  deleteFlow: "Eliminar flujo",
  flowDeleting: "Eliminando...",
  flowDeleteAnalyzing: "Analizando el flujo...",
  flowDeleteAnalysisFailed:
    'No pudimos comprobar qué afectaría eliminar "{{name}}".',
  flowDeleteAnalysisHelp:
    "Comprueba tu conexión y vuelve a intentarlo antes de eliminar este flujo.",
  flowDeleteChanged:
    "El flujo o sus referencias cambiaron. Revisa el impacto actual y vuelve a elegir cualquier reasignación de productos antes de eliminarlo.",
  flowDeleteQuestion:
    '¿Seguro que quieres eliminar permanentemente "{{name}}"?',
  flowDeleteSchedules_one:
    "Esta acción eliminará {{count}} programación y todos los eventos futuros del planificador.",
  flowDeleteSchedules_other:
    "Esta acción eliminará {{count}} programaciones y todos los eventos futuros del planificador.",
  flowDeleteSchedulesWithChanges_one:
    "Esta acción eliminará {{count}} programación y todos los eventos futuros del planificador, junto con {{changes}}.",
  flowDeleteSchedulesWithChanges_other:
    "Esta acción eliminará {{count}} programaciones y todos los eventos futuros del planificador, junto con {{changes}}.",
  flowDeleteCustomChanges_one: "{{count}} cambio personalizado de evento",
  flowDeleteCustomChanges_other: "{{count}} cambios personalizados de eventos",
  flowDeleteNote: "Nota:",
  flowDeleteHistory:
    "Se conservará tu historial de pagos ({{resolved}} eventos resueltos y {{deleted}} eliminados).",
  flowDeletePayments:
    "Se conservarán los pagos existentes, sus vínculos con recibos y los saldos de las cuentas.",
  flowDeleteSyncRules_one:
    "Se eliminará {{count}} regla de sincronización de recibos de este flujo.",
  flowDeleteSyncRules_other:
    "Se eliminarán {{count}} reglas de sincronización de recibos de este flujo.",
  flowDeleteMappedProducts_one:
    "<strong>{{count}}</strong> producto está asignado a este flujo y perderá su asignación. Para conservarla, reasígnalo a otro flujo.",
  flowDeleteMappedProducts_other:
    "<strong>{{count}}</strong> productos están asignados a este flujo y perderán su asignación. Para conservarla, reasígnalos a otro flujo.",
  flowDeleteReassignHelp_one:
    "Elige otro flujo para conservar la asignación de este producto. La reasignación y la eliminación se guardarán juntas.",
  flowDeleteReassignHelp_other:
    "Elige otro flujo para conservar la asignación de estos {{count}} productos. La reasignación y la eliminación se guardarán juntas.",
  flowDeleteReassign: "Reasignar a otro flujo",
  flowDeleteRemoveMappings: "Eliminar las asignaciones",
  flowDeleteReplacement: "Flujo de reemplazo",
  flowDeleteSelect: "Seleccionar flujo",
  flowDeleteNoReplacements:
    "No hay otros flujos en este presupuesto. Al eliminar este flujo se quitarán sus asignaciones de productos.",
  flowDeleteUnconfirmed:
    "Esta eliminación de flujo necesita confirmación. Vuelve a intentarlo para comprobar la eliminación original y la reasignación de productos elegida.",
  flowDeleteChangeName_one: "{{count}} cambio de nombre",
  flowDeleteChangeName_other: "{{count}} cambios de nombre",
  flowDeleteChangeDescription_one: "{{count}} cambio de descripción",
  flowDeleteChangeDescription_other: "{{count}} cambios de descripción",
  flowDeleteChangeAmount_one: "{{count}} cambio de importe",
  flowDeleteChangeAmount_other: "{{count}} cambios de importe",
  flowDeleteChangePaymentDate_one: "{{count}} cambio de fecha de pago",
  flowDeleteChangePaymentDate_other: "{{count}} cambios de fecha de pago",
  flowDeleteChangeStatus_one: "{{count}} cambio de estado",
  flowDeleteChangeStatus_other: "{{count}} cambios de estado",
  flowDeleteChangeCategory_one: "{{count}} cambio de categoría",
  flowDeleteChangeCategory_other: "{{count}} cambios de categoría",
  flowDeleteChangeAccount_one: "{{count}} cambio de cuenta",
  flowDeleteChangeAccount_other: "{{count}} cambios de cuenta",
  flowDeleteChangeTransfer_one: "{{count}} cambio de cuenta de destino",
  flowDeleteChangeTransfer_other: "{{count}} cambios de cuenta de destino",
  flowDeleteChangeOrder_one: "{{count}} cambio de orden",
  flowDeleteChangeOrder_other: "{{count}} cambios de orden",
  flowDeleteChangePaidDate_one: "{{count}} cambio de fecha del pago realizado",
  flowDeleteChangePaidDate_other:
    "{{count}} cambios de fecha del pago realizado",
  createFlow: "Agregar flujo",
  editFlow: "Editar flujo",
  viewFlow: "Ver flujo",
  flowName: "Nombre del flujo",
  flowNamePlaceholder: "Ingresa el nombre del flujo",
  flowNameRequired: "Ingresa el nombre del flujo.",
  flowNameInvalid: "Usa un nombre de hasta 200 caracteres.",
  flowNameDuplicate: 'Ya existe un flujo llamado "{{name}}".',
  flowBankDescription: "Nombre del comercio en la transacción bancaria",
  flowBankPlaceholder: "p. ej., tienda en línea, servicio de música",
  flowBankInvalid: "Usa una descripción bancaria de hasta 50 caracteres.",
  flowNotes: "Notas (opcional)",
  flowNotesPlaceholder: "Ingresa notas",
  flowFromAccount: "Cuenta de origen",
  flowToAccount: "Cuenta de destino",
  flowSelectCategory: "Selecciona una categoría",
  flowSelectAccount: "Selecciona una cuenta",
  flowSelectSource: "Selecciona la cuenta de origen",
  flowSelectDestination: "Selecciona la cuenta de destino",
  flowDifferentAccounts: "Las cuentas de origen y destino deben ser distintas.",
  flowNoAccounts: "No hay cuentas disponibles",
  searchAccounts: "Buscar cuentas...",
  flowUnconfirmed:
    "Este cambio del flujo necesita confirmación. Reintenta para comprobar el guardado original.",
  flowChangedSinceOpen:
    "Este flujo o sus programaciones cambiaron después de abrir el formulario. Revisa los detalles actuales antes de reintentar todos tus cambios.",
  flowScheduleCount: "Programaciones",
  flowEnabled: "Activado",
  flowDisabled: "Desactivado",
  flowOpening: "Abriendo flujos...",
  noFlowResults: "Ningún flujo coincide con tu búsqueda.",
  flowsEmptyTitle: "Programa tus facturas e ingresos",
  flowsEmptyDescription:
    "Los flujos son tus gastos únicos o recurrentes (facturas, compras, gasolina, etc.) e ingresos (salario, trabajos adicionales, devoluciones de impuestos, etc.). Agrégalos una vez para verlos automáticamente como eventos en tu planificador.",
  flowsEmptyWhy:
    "Los flujos programados te permiten ver tu saldo futuro antes de que lleguen las facturas.",
  flowExampleRent: "Alquiler mensual el día 1",
  flowExamplePaycheck: "Salario cada 2 semanas",
  flowExampleSubscription: "Suscripción a un servicio de streaming",
  flowExampleInsurance: "Seguro de automóvil trimestral",
  scheduleAmount: "Importe",
  scheduleFirstPayment: "Primer pago n.º",
  scheduleFrequency: "Frecuencia",
  scheduleOneTime: "Una vez",
  scheduleRecurring: "Recurrente",
  scheduleWeekly: "Semanal",
  scheduleBiweekly: "Cada 2 semanas",
  scheduleMonthly: "Mensual",
  scheduleQuarterly: "Trimestral",
  scheduleSemiannual: "Cada 6 meses",
  scheduleAnnual: "Anual",
  scheduleEvery: "Cada",
  scheduleInterval: "Intervalo",
  schedulePeriod: "Tipo de período",
  scheduleWeeks_one: "semana",
  scheduleWeeks_other: "semanas",
  scheduleMonths_one: "mes",
  scheduleMonths_other: "meses",
  scheduleOnDays: "Los días",
  scheduleOnDates: "En las fechas",
  scheduleSelectDays: "Selecciona los días",
  scheduleLastDay: "Último día",
  scheduleSunday: "Domingo",
  scheduleMonday: "Lunes",
  scheduleTuesday: "Martes",
  scheduleWednesday: "Miércoles",
  scheduleThursday: "Jueves",
  scheduleFriday: "Viernes",
  scheduleSaturday: "Sábado",
  scheduleOnDate: "En la fecha",
  scheduleStartDate: "Fecha de inicio",
  scheduleEndDate: "Fecha de fin",
  scheduleCheckFields:
    "Revisa el importe, los días seleccionados y las fechas. El inicio recurrente debe coincidir con un día seleccionado y el fin debe ser posterior al inicio.",
  scheduleOneTimeRange:
    "Un evento abarca desde la fecha de inicio hasta la fecha de fin.",
  scheduleRecurringRange:
    "Cada evento abarca los días hasta la siguiente ocurrencia.",
  scheduleLabel: "Programación {{number}}",
  scheduleAdd: "Agregar programación",
  scheduleRemove: "Eliminar programación",
  scheduleRemoveQuestion:
    "¿Quitar esta programación del borrador? El cambio se aplica al guardar el flujo.",
  scheduleDeleteQuestion:
    "¿Seguro que quieres eliminar la programación n.º {{number}}?",
  scheduleDeleteStaged:
    "Este cambio se aplica al guardar el flujo. Si cancelas el editor del flujo, se conserva la programación.",
  scheduleDeleteAnalyzing:
    "Comprobando los registros actuales de esta programación…",
  scheduleDeleteReadFailed:
    "No se pudieron comprobar los registros actuales de esta programación.",
  scheduleDeleteReadHelp:
    "Vuelve a intentar la revisión antes de eliminar la programación.",
  scheduleDeletePermanent: "Esto eliminará permanentemente:",
  scheduleDeleteChanges_one: "{{count}} personalización de evento",
  scheduleDeleteChanges_other: "{{count}} personalizaciones de eventos",
  scheduleDeleteHistory_one:
    "{{count}} evento registrado permanece en Historial, pero ya no se podrá deshacer cuando se elimine esta programación.",
  scheduleDeleteHistory_other:
    "{{count}} eventos registrados permanecen en Historial, pero ya no se podrán deshacer cuando se elimine esta programación.",
  scheduleDeletePayments_one:
    "Se conservan {{count}} pago registrado y su efecto en el saldo.",
  scheduleDeletePayments_other:
    "Se conservan {{count}} pagos registrados y sus efectos en los saldos.",
  scheduleDeleteReceipts_one:
    "{{count}} recibo permanece en Recibos. Se elimina cualquier vínculo activo con esta programación.",
  scheduleDeleteReceipts_other:
    "{{count}} recibos permanecen en Recibos. Se eliminan los vínculos activos con esta programación.",
  scheduleDeleteReview:
    "Programaciones que se eliminarán al reintentar el guardado",
  scheduleReviewLoading:
    "Comprobando los registros actuales de la programación…",
  scheduleCustomizations_one: "{{count}} personalización.",
  scheduleCustomizations_other: "{{count}} personalizaciones.",
  scheduleClosedCounts: "{{resolved}} resueltos, {{deleted}} eliminados",
  scheduleTimingUnchanged:
    "Este cambio conserva las personalizaciones y las ocurrencias registradas.",
  scheduleTimingTruncate:
    "Solo se ven afectadas las ocurrencias posteriores al {{date}}.",
  scheduleTimingRemove_one:
    "Guardar este cambio elimina {{count}} personalización de evento.",
  scheduleTimingRemove_other:
    "Guardar este cambio elimina {{count}} personalizaciones de eventos.",
  scheduleTimingAffected:
    "Registros afectados: Historial: {{history}}; pagos: {{payments}}; recibos: {{receipts}}.",
  scheduleTimingClosed:
    "Las ocurrencias cerradas afectadas siguen cerradas: {{resolved}} resueltas, {{deleted}} eliminadas.",
  scheduleTimingPreserved:
    "Se conservan el historial, los pagos, los saldos y las asociaciones con recibos. Los registros afectados mantienen su contexto original y pierden los vínculos obsoletos con esta programación.",
  scheduleTimingReview: "Cambios de programación al reintentar el guardado",

  selectionAddNew: "Agregar nuevo",
  datePickerNone: "NINGUNA",
  clearDate: "Borrar {{field}}",
  categoryDragRefused:
    "Esta categoría no se puede mover aquí. Mantén las categorías dentro del mismo tipo y usa como máximo dos niveles.",
  categoryReorder: "Reordenar categorías",
  categoryOrderConflict:
    "Las categorías cambiaron mientras movías este elemento. Revisa la lista actualizada y vuelve a moverlo.",
  categoryDragRole: "Categoría ordenable",
  categoryDragInstructions:
    "Pulsa Espacio para tomar una categoría. Usa Arriba y Abajo para moverla, e Izquierda y Derecha para cambiar su nivel. Pulsa Espacio para soltarla o Escape para cancelar.",
  categoryDragStarted: "Tomaste {{name}}.",
  categoryDragOver: "Moviendo {{name}} sobre {{target}}.",
  categoryDragInvalid: "Esta posición no está disponible.",
  categoryDragEnded: "Terminaste de mover {{name}}.",
  categoryDragCancelled: "Movimiento de categoría cancelado.",

  categoryTypeField: "Tipo",
  flows: "Flujos",
  categories: "Categorías",
  refreshCategories: "Actualizar categorías",
  createCategory: "Nueva categoría",
  editCategory: "Editar categoría",
  viewCategory: "Ver categoría",
  deleteCategory: "Eliminar categoría",
  categoryName: "Nombre de la categoría",
  categoryNamePlaceholder: "Introduce el nombre de la categoría",
  categoryNameRequired: "Introduce un nombre para la categoría.",
  categoryNameInvalid: "Usa un nombre de hasta 200 caracteres.",
  categoryNameDuplicate: 'Ya existe una categoría llamada "{{name}}".',
  categoryDescription: "Descripción",
  categoryDescriptionPlaceholder: "Introduce la descripción de la categoría",
  categoryDescriptionInvalid: "Usa una descripción de hasta 1.000 caracteres.",
  categoryType: "Tipo de categoría",
  categoryIncome: "Ingresos",
  categoryExpense: "Gasto",
  categoryTransfer: "Transferencia",
  categoryIncomeGroup: "Ingresos",
  categoryExpenseGroup: "Gastos",
  categoryTransferGroup: "Transferencias",
  categoryParent: "Categoría principal",
  categoryNoParent: "Ninguna (nivel superior)",
  categorySelectParent: "Seleccionar categoría principal",
  categoryNoParents: "No hay categorías disponibles",
  searchCategories: "Buscar categorías...",
  categoryIcon: "Icono de la categoría",
  categoryInheritedType: "(Heredado de la categoría principal)",
  categoryTypeCascade:
    "Al cambiar el tipo, se actualizarán todas las subcategorías",
  categoryChangedSinceOpen:
    "Esta categoría o sus subcategorías cambiaron después de abrir el formulario. Revisa los datos actuales antes de volver a intentar guardar tus cambios.",
  categoryChildren: "Subcategorías",
  categoryNoChildren: "Ninguna",
  categoryUnconfirmed:
    "Este cambio de categoría necesita confirmación. Vuelve a intentarlo para comprobar el guardado original.",
  categoryDeleteAnalyzing:
    "Espera mientras analizamos el impacto de eliminar esta categoría...",
  categoryDeleteAnalysisFailed:
    'No pudimos comprobar qué afectaría eliminar "{{name}}".',
  categoryDeleteAnalysisHelp:
    "Eliminar una categoría mueve los flujos del presupuesto que la usan a otra categoría, por lo que no es seguro continuar sin esa lista. Comprueba tu conexión y vuelve a intentarlo.",
  categoryDeleteChanged:
    "La categoría o sus referencias cambiaron. Revisa el impacto actual y elige de nuevo el reemplazo antes de eliminarla.",
  categoryDeleteChildren_one:
    "tiene {{count}} subcategoría. Primero elimina o mueve la subcategoría.",
  categoryDeleteChildren_other:
    "tiene {{count}} subcategorías. Primero elimina o mueve las subcategorías.",
  categoryDeleteNoCandidates_one:
    "se usa en {{count}} flujo. Primero crea otra categoría de tipo {{type}}; después elimina esta y mueve el flujo a la nueva categoría.",
  categoryDeleteNoCandidates_other:
    "se usa en {{count}} flujos. Primero crea otra categoría de tipo {{type}}; después elimina esta y mueve los flujos a la nueva categoría.",
  categoryDeleteQuestion:
    '¿Seguro que quieres eliminar permanentemente "{{name}}"?',
  categoryDeleteFlows_one: "{{count}} flujo usa actualmente esta categoría.",
  categoryDeleteFlows_other:
    "{{count}} flujos usan actualmente esta categoría.",
  categoryDeleteQuotedName: '"{{name}}"',
  categoryDeleteReplacement: "Categoría de reemplazo",
  categoryDeleteSelect: "Seleccionar categoría",
  categoryDeleteReassigned:
    "Los flujos se reasignarán a la categoría seleccionada.",
  categoryDeleteOverrides_one:
    "{{count}} modificación de ocurrencia volverá a la categoría de su flujo. Los pagos manuales aplicados seguirán el tipo de ingreso o gasto de esa categoría, lo que puede cambiar los saldos de las cuentas.",
  categoryDeleteOverrides_other:
    "{{count}} modificaciones de ocurrencia volverán a las categorías de sus flujos. Los pagos manuales aplicados seguirán el tipo de ingreso o gasto de esas categorías, lo que puede cambiar los saldos de las cuentas.",
  categoryDeleteHistory:
    "Las entradas históricas conservan los nombres originales de sus categorías y sus importes. Las entradas que usaron esta categoría no se pueden reabrir después de eliminarla.",
  categoryDeleteUnconfirmed:
    "Esta eliminación de categoría necesita confirmación. Vuelve a intentarlo para comprobar la eliminación original y el reemplazo elegido.",
  categoryDeleting: "Eliminando...",
  categoryOpening: "Abriendo categorías",
  noCategoryResults: "Ninguna categoría coincide con tu búsqueda.",
  categoriesEmptyTitle: "Organiza con categorías",
  categoriesEmptyDescription:
    "Las categorías te ayudan a agrupar y organizar tus gastos. Crea categorías y subcategorías para ingresos, transferencias y gastos.",
  categoriesEmptyWhy:
    "Las categorías facilitan ver a dónde va tu dinero y encontrar transacciones rápidamente.",
  categoryExampleHousing: "Vivienda (alquiler, servicios)",
  categoryExampleTransport: "Transporte (auto, gasolina)",
  categoryExampleFood: "Comida (supermercado, restaurantes)",
  categoryExampleIncome:
    "Ingresos (salario, trabajos adicionales, devoluciones de impuestos)",
  selectCategory: "Seleccionar {{name}}",
  collapseCategory: "Contraer {{name}}",
  expandCategory: "Expandir {{name}}",

  refreshAccounts: "Actualizar cuentas",
  search: "Buscar",
  searchBar: "Barra de búsqueda",
  searchResults: "Resultados",
  noAccountResults: "Ninguna cuenta coincide con tu búsqueda.",
  accountsEmptyTitle: "Agrega tus cuentas",
  accountsEmptyDescription:
    "Las cuentas representan dónde está tu dinero. Agrega tus cuentas bancarias para llevar un registro de tus saldos.",
  accountsEmptyWhy:
    "Los saldos de tus cuentas son la base de tu presupuesto. Te muestran exactamente cuánto dinero tienes disponible después de los ingresos y gastos programados. Debes mantener el saldo actualizado si gastas dinero que no está presupuestado.",
  setupExamples: "Ejemplos:",
  accountExampleChecking: "Cuenta corriente",
  accountExampleSavings: "Cuenta de ahorros",
  accountExampleCash: "Efectivo",
  accountOpening: "Abriendo cuentas",
  backToBudgets: "Volver a presupuestos",
  badgeOverflow: "99+",
  openBudget: "Abrir presupuesto",
  budgetOpening: "Abriendo presupuesto…",
  accounts: "Cuentas",
  gridAccount: "Cuenta",
  gridAccountType: "Tipo",
  gridBalance: "Saldo",
  accountPending: "Requiere confirmación",
  accountDescriptionInvalid: "Usa una descripción de hasta 1000 caracteres.",
  iconBank: "Banco",
  iconSavings: "Ahorros",
  iconCreditCard: "Tarjeta de crédito",
  iconCash: "Efectivo",
  iconBills: "Facturas",
  iconCurrency: "Moneda",
  iconStockMarket: "Bolsa",
  iconGold: "Oro",
  iconSafe: "Caja fuerte",
  iconCheck: "Cheque",
  iconBusiness: "Negocios",
  iconHandshake: "Acuerdo",
  iconDocuments: "Documentos",
  iconMeeting: "Reunión",
  iconHome: "Hogar",
  iconRent: "Alquiler",
  iconMortgage: "Hipoteca",
  iconFurniture: "Muebles",
  iconGarden: "Jardín",
  iconTools: "Herramientas",
  iconSecurity: "Seguridad",
  iconCar: "Automóvil",
  iconBus: "Autobús",
  iconTrain: "Tren",
  iconFuel: "Combustible",
  iconParking: "Estacionamiento",
  iconTaxi: "Taxi",
  iconBicycle: "Bicicleta",
  iconElectricity: "Electricidad",
  iconInternet: "Internet",
  iconPhone: "Teléfono",
  iconTrash: "Basura",
  iconCleaning: "Limpieza",
  iconGroceries: "Comestibles",
  iconRestaurant: "Restaurante",
  iconCoffee: "Café",
  iconBar: "Bar",
  iconMedical: "Atención médica",
  iconHospital: "Hospital",
  iconDental: "Atención dental",
  iconVision: "Visión",
  iconPharmacy: "Farmacia",
  iconInsurance: "Seguro",
  iconHaircut: "Corte de cabello",
  iconSpa: "Spa",
  iconGym: "Gimnasio",
  iconClothing: "Ropa",
  iconSchool: "Escuela",
  iconBooks: "Libros",
  iconSupplies: "Materiales",
  iconMovies: "Cine",
  iconMusic: "Música",
  iconGaming: "Videojuegos",
  iconStreaming: "Transmisión",
  iconSports: "Deportes",
  iconFlights: "Vuelos",
  iconHotel: "Hotel",
  iconLuggage: "Equipaje",
  iconPassport: "Pasaporte",
  iconBeach: "Playa",
  iconCamping: "Campamento",
  iconChildren: "Niños",
  iconPaw: "Huella",
  iconDog: "Perro",
  iconCat: "Gato",
  iconFish: "Pez",
  iconRabbit: "Conejo",
  iconSquirrel: "Ardilla",
  iconTurtle: "Tortuga",
  iconActivities: "Actividades",
  iconGifts: "Regalos",
  iconHolidays: "Festividades",
  iconBirthday: "Cumpleaños",
  iconWedding: "Boda",
  iconParty: "Fiesta",
  iconAIServices: "Servicios de IA",
  iconSoftware: "Software",
  iconMembership: "Membresía",
  iconBudget: "Presupuesto",
  iconGoals: "Metas",
  iconCategories: "Categorías",
  iconCalendar: "Calendario",
  iconCategoryBankingAndFinance: "Banca y finanzas",
  iconCategoryBusinessAndWork: "Negocios y trabajo",
  iconCategoryHousing: "Vivienda",
  iconCategoryTransportation: "Transporte",
  iconCategoryUtilities: "Servicios básicos",
  iconCategoryFood: "Alimentación",
  iconCategoryHealthcare: "Salud",
  iconCategoryPersonal: "Cuidado personal",
  iconCategoryEducation: "Educación",
  iconCategoryEntertainment: "Entretenimiento",
  iconCategoryTravel: "Viajes",
  iconCategoryFamilyAndPets: "Familia y mascotas",
  iconCategorySpecial: "Ocasiones especiales",
  iconCategorySubscriptions: "Suscripciones",
  iconCategoryTracking: "Seguimiento",
  selectIcon: "Seleccionar icono",
  searchIcons: "Buscar iconos",
  iconNone: "Ninguno",
  iconCustom: "Icono personalizado",
  iconNoMatches: "No hay iconos que coincidan.",
  accountName: "Nombre de la cuenta",
  accountNamePlaceholder: "Escribe el nombre de la cuenta",
  accountNameRequired: "Escribe un nombre para la cuenta.",
  accountNameInvalid: "Usa un nombre de entre 1 y 200 caracteres.",
  accountNameDuplicate: "Ya existe una cuenta llamada «{{name}}».",
  accountBalance: "Saldo actual",
  accountType: "Tipo de cuenta",
  accountChecking: "Corriente",
  accountSavings: "Ahorros",
  accountBankType: "El banco establece el tipo de cuenta.",
  accountDescription: "Descripción",
  accountDescriptionPlaceholder: "Escribe una descripción de la cuenta",
  accountIcon: "Icono de la cuenta",
  createAccount: "Nueva cuenta",
  editAccount: "Editar cuenta",
  viewAccount: "Ver cuenta",
  deleteAccount: "Eliminar cuenta",
  accountDeleteAnalyzing: "Analizando el impacto...",
  accountDeleteAnalysisFailed:
    "No pudimos comprobar qué se eliminaría al borrar «{{name}}».",
  accountDeleteAnalysisHelp:
    "Comprueba tu conexión y vuelve a intentarlo antes de continuar.",
  accountDeleteChanged:
    "La cuenta o sus datos relacionados cambiaron. Revisa los detalles actualizados y vuelve a elegir antes de eliminarla.",
  accountDeleteWarning: "Estás a punto de eliminar «{{name}}».",
  accountDeleteAffected:
    "Flujos del presupuesto: {{flows}}. Programaciones: {{schedules}}. Cambios programados: {{changes}}.",
  accountDeleteThoseFlows: "Esos flujos",
  accountDeleteChoice: "Qué ocurre con esos flujos",
  accountDeleteMove: "Moverlos a {{name}}",
  accountDeleteBlockedReplacement:
    "{{name}} (crearía una transferencia a sí misma)",
  accountDeleteRemoveFlows: "Eliminarlos también",
  accountDeleteKeepFlows:
    "Los flujos y sus programaciones se conservan y usarán la cuenta elegida.",
  accountDeleteRemoveHelp:
    "Los flujos afectados, sus programaciones y los cambios programados se eliminarán de forma permanente.",
  accountDeleteHistoryKept:
    "Los pagos registrados, los recibos y el historial se conservan, incluidos sus detalles históricos originales.",
  accountDeleteMoveBalance:
    "El efecto de los pagos de programaciones activas se traslada a la cuenta elegida. Se excluyen los saldos iniciales y los pagos archivados.",
  accountDeleteKeepBalances: "Los saldos de las demás cuentas no cambian.",
  accountDeleteImports:
    "Las importaciones sin terminar de esta cuenta se cancelan. Se conservan las coincidencias de pagos existentes.",
  accountDeleteCannotUndo: "Esta eliminación no se puede deshacer.",
  accountDeleteUnconfirmed:
    "Es necesario confirmar la eliminación. Reintentar comprueba la misma solicitud; no inicia otra eliminación.",
  accountDeleting: "Eliminando...",
  accountChangedSinceOpen: "Esta cuenta cambió desde que la abriste.",
  accountReorder: "Reordenar cuentas",
  accountOrderChanged:
    "Las cuentas cambiaron. Revisa el orden actual y vuelve a arrastrar.",
  accountUnconfirmed:
    "Es necesario confirmar el guardado. Guarda de nuevo para comprobar la misma solicitud antes de hacer otros cambios.",
  amountRequired: "Escribe un importe.",
  amountInvalid: "Escribe un importe válido para esta moneda.",

  moreOptions: "Más opciones",
  gridSettings: "Ajustes de la tabla",
  gridColumnLayout: "Diseño de columnas",
  gridFlexColumns: "Columnas flexibles",
  gridFixedColumns: "Columnas de ancho fijo",
  gridAutoSize: "Ajustar ancho de columnas",
  gridVisibleColumns: "Columnas visibles",
  gridColumnsTab: "Columnas",
  plannerRowHeaders: "Encabezados de filas",
  plannerHeader_none: "Sin encabezados",
  plannerHeader_week: "Encabezados semanales",
  plannerHeader_month: "Encabezados mensuales",
  plannerHeader_quarter: "Encabezados trimestrales",
  plannerHeader_year: "Encabezados anuales",
  "plannerHeader_pay-period": "Encabezados por período de pago",
  gridReset: "Restablecer valores predeterminados",
  gridMoveColumn: "Mover columna {{name}}",
  gridBudget: "Presupuesto",
  gridTheme: "Tema",
  gridIconSet: "Conjunto de iconos",
  gridSharing: "Acceso compartido",
  gridPersonal: "Personal",
  gridPrivate: "Privado",
  gridShared: "Compartido",
  gridUpdating: "Actualizando presupuestos",
  gridCustom: "Personalizado",
  gridDefault: "Predeterminado",
  gridReorder: "Reordenar presupuestos",

  welcomeTitle: "Bienvenida",
  welcomeHeading: "¡Te damos la bienvenida a Essential Budget!",
  welcomeSubtitle: "Tu centro de control de finanzas personales",
  welcomeDescription:
    "Ve exactamente cuánto tendrás la próxima semana, el próximo mes o el próximo día de pago. Sin sorpresas ni sobregiros.",
  welcomeGetStarted: "Comenzar",
  welcomeHowItWorks: "Cómo funciona",
  welcomeContinue: "Continuar",
  welcomePlan: "Planifica",
  welcomePlanHelp:
    "Programa tus ingresos y gastos para ver tu flujo de caja futuro",
  welcomeAdapt: "Adapta",
  welcomeAdaptHelp:
    "Ajusta tu presupuesto a los cambios de la vida y mantén el rumbo",
  welcomeRelax: "Relájate",
  welcomeRelaxGlyph: "Relájate",
  welcomeRelaxHelp: "Sabe exactamente cuánto puedes gastar antes de hacerlo",
  welcomeChoose: "¿Cómo te gustaría comenzar?",
  welcomeBudgetFirst: "Comenzar con un presupuesto",
  welcomeBudgetFirstHelp:
    "Configura tu presupuesto ahora: usa un ejemplo o créalo tú mismo.",
  welcomeReceiptsFirst: "Comenzar capturando recibos",
  welcomeReceiptsUnavailable: "La captura de recibos aún no está disponible.",
  welcomeRecommended: "Recomendado",
  welcomeSampleTitle: "Comenzar con un presupuesto de ejemplo",
  welcomeSampleHelp:
    "¡Ideal para explorar la aplicación o adaptarlo a tus finanzas!",
  welcomeManualTitle: "Comenzar desde cero",
  welcomeManualHelp: "Crea tu presupuesto manualmente.",
  welcomeSampleName: "Presupuesto de ejemplo",
  welcomeSampleConfirm:
    "Elige la moneda y la fecha de inicio de los movimientos programados. Todos los importes son ejemplos que puedes cambiar.",
  welcomeStartDate: "Fecha de inicio del ejemplo",
  welcomeCreateSample: "Crear presupuesto de ejemplo",
  welcomeSamplePending:
    "Tu solicitud de ejemplo necesita confirmación. Reintenta para comprobar la misma solicitud antes de iniciar otro presupuesto.",
  welcomeWorking: "Confirmando tus cambios…",
  welcomeBack: "Atrás",

  budgetBackupRetainedHelp:
    "Este presupuesto se eliminó. Descarga una copia cifrada existente para recuperar los datos guardados en ese momento. Usa la frase de recuperación guardada para esa copia.",
  budgetDeleteSchedules: "Programaciones",
  budgetDeleteOccurrenceChanges: "Ocurrencias modificadas",
  budgetDeleteReceipts: "Recibos",
  budgetDeleteShoppingLists: "Listas de compras",
  budgetDeleteRecipes: "Recetas",
  budgetDeleteBankConnections: "Conexiones bancarias del presupuesto",
  budgetDeleteBankTransactions: "Transacciones bancarias importadas",
  budgetDeleteBlockedData:
    "Este presupuesto contiene datos que todavía no se pueden eliminar de forma segura.",
  budgetDeleteBlockedFiles:
    "Este presupuesto contiene archivos que todavía no se pueden eliminar de forma segura. No se puede eliminar el presupuesto mientras existan esos archivos.",
  budgetDeleteBlockedDeliveries:
    "Una notificación está pendiente de entrega o necesita confirmación. Vuelve a comprobarlo cuando termine.",
  budgetDeleteBlockedWork:
    "El trabajo en segundo plano debe terminar o tener su resultado confirmado antes de eliminar este presupuesto.",
  budgetDeleteReading: "Revisando este presupuesto…",
  budgetDeleteAffected: "Registros que se eliminarán",
  budgetDeleteEmpty: "Este presupuesto no contiene registros financieros.",
  budgetDeleteBackups_one: "Una copia cifrada completada seguirá disponible.",
  budgetDeleteBackups_other:
    "{{count}} copias cifradas completadas seguirán disponibles.",
  budgetDeleteBackupHelp:
    "Las copias existentes y sus imágenes seguirán disponibles en Presupuestos eliminados, en la página Presupuestos. Cada copia contiene solo los datos guardados cuando se creó; eliminar el presupuesto no crea una copia nueva.",
  budgetDeleteNoBackup:
    "No hay ninguna copia completada para recuperar este presupuesto. Cancela y crea una copia primero si deseas conservar una copia de recuperación.",
  budgetDeleteJobs_one:
    "Se finalizará un trabajo activo en segundo plano antes de eliminar el presupuesto.",
  budgetDeleteJobs_other:
    "Se finalizarán {{count}} trabajos activos en segundo plano antes de eliminar el presupuesto.",
  budgetDeleteJobSchedules_one:
    "Se desactivará una programación de trabajo automático.",
  budgetDeleteJobSchedules_other:
    "Se desactivarán {{count}} programaciones de trabajo automático.",
  budgetDeleteReviewAgain: "Revisar de nuevo",
  budgetDeleteChanged:
    "Este presupuesto cambió después de tu revisión. Revisa los registros actuales antes de confirmar la eliminación.",
  retainedBudgetsTitle: "Presupuestos eliminados",
  retainedBudgetsHelp:
    "Abre un presupuesto eliminado para descargar sus copias cifradas conservadas. La recuperación requiere la frase de recuperación de la copia elegida.",
  retainedBudgetsEmpty:
    "No hay presupuestos eliminados con copias completadas disponibles.",
  retainedBudgetDeletedAt: "Eliminado el {{date}}",
  retainedBudgetOpen: "Abrir copias de {{name}}",
  retainedBudgetsOlder: "Mostrar presupuestos eliminados anteriores",
  budgetBackupTitle: "Copias del presupuesto",
  budgetBackupHelp:
    "Crea una copia de este presupuesto y descarga un ZIP cifrado y verificado. Guarda tus ajustes y recursos personales en una exportación aparte. La recuperación utiliza la frase configurada para este presupuesto.",
  budgetBackupBackgroundHelp:
    "Cerrar este diálogo no cancela las copias que ya se solicitaron. Ábrelo de nuevo para consultar el progreso.",
  budgetBackupCreate: "Crear copia del presupuesto",
  budgetBackupRefresh: "Actualizar copias",
  budgetBackupMissingKey:
    "Configura y guarda la frase de recuperación del presupuesto antes de crear su primera copia.",
  budgetBackupPending_one:
    "Una solicitud de copia necesita confirmación. Confírmala antes de iniciar otra copia.",
  budgetBackupPending_other:
    "{{count}} solicitudes de copia necesitan confirmación. Confírmalas antes de iniciar otra copia.",
  budgetBackupConfirm: "Confirmar solicitud pendiente",
  budgetBackupSaved: "Copias guardadas",
  budgetBackupNone: "Todavía no hay ninguna copia completada.",
  budgetBackupOlder: "Mostrar copias anteriores",
  budgetBackupLatest: "Última copia completada",
  budgetBackupDownload: "Descargar copia del {{date}}",
  budgetBackupJobs: "Actividad de copias",
  budgetBackupNoJobs: "No se ha solicitado ninguna copia.",
  budgetBackupOlderJobs: "Mostrar actividad anterior",
  budgetBackupCheck: "Consultar progreso",
  budgetBackupCancelJob: "Cancelar copia en curso",
  budgetBackupCancelRetry: "Confirmar cancelación",
  budgetBackupStopChecking: "Dejar de esperar",
  budgetBackupWorking: "Consultando tu solicitud de copia…",
  budgetBackupQueued: "Pendiente de inicio",
  budgetBackupRunning: "Creando y verificando la copia",
  budgetBackupRetryWait: "Pendiente de reintento",
  budgetBackupUncertain: "La finalización necesita confirmación",
  budgetBackupSucceeded: "Copia completada",
  budgetBackupFailed: "No se pudo completar la copia",
  budgetBackupCancelled: "Copia cancelada",
  budgetBackupCancelling: "Cancelación solicitada",
  budgetBackupRetryDownload:
    "Vuelve a intentar descargar esta misma copia guardada o elige otra copia.",
  budgetBackupChooseAnother: "Elegir otra copia",
  budgetBackupHoldCleanup:
    "El acceso temporal de descarga aún se está cerrando. Caducará automáticamente.",
  budgetBackupTrackedJob: "Solicitud de copia actual",
  archiveCleanupPending:
    "Algunos archivos temporales de respaldo aún necesitan limpieza. Puedes seguir usando la aplicación y volver a intentarlo.",
  archiveCleanupPreserved:
    "Algunos archivos temporales no se pudieron verificar y se conservaron. Puedes seguir usando la aplicación y volver a intentarlo.",
  restoreTitle: "Restaurar copias de seguridad",
  restoreNotSubmitted:
    "Esta restauración no se envió y su preparación temporal ha terminado. Continúa para seleccionar y verificar las copias de nuevo.",
  restoreDependencies:
    "Incluye las copias de los presupuestos vinculados a tus ajustes personales y las exportaciones personales vinculadas a un presupuesto. Selecciona y verifica de nuevo el conjunto completo.",
  restoreScope:
    "Selecciona copias ZIP cifradas completas para restaurarlas en tu grupo actual. Puedes seleccionar varias copias de presupuestos y una exportación de ajustes y recursos personales juntas.",
  restoreFiles: "Archivos ZIP de respaldo",
  restorePassphraseHelp:
    "Escribe la frase exacta de cada copia. Los espacios y las mayúsculas importan. Las frases se usan solo para esta restauración.",
  restorePassphraseFor: "Frase de {{name}}",
  restoreVerify: "Verificar copias",
  restorePreparing: "Verificando y preparando tus copias…",
  restoreProgress: "Copia {{current}} de {{total}}",
  restoreReview:
    "Las copias seleccionadas se han verificado. Revisa la restauración antes de continuar.",
  restoreSummary:
    "Presupuestos: {{budgets}}. Registros: {{rows}}. Imágenes: {{images}}.",
  restoreReviewHelp:
    "Deja estas opciones desmarcadas para conservar tus ajustes actuales. Las preferencias del dispositivo se aplican solo después de una restauración exitosa.",
  restoreSettings: "Usar los ajustes guardados en la copia personal.",
  restoreNotifications:
    "Usar las preferencias de notificación de la copia personal.",
  restoreDevice:
    "Usar el idioma, formato regional, apariencia, tamaño de texto, diseño de tablas, destino al abrir presupuestos y opciones del Planificador y de informes de esta copia en este dispositivo.",
  restoreConfirm: "Restaurar copias seleccionadas",
  restoreSubmitting: "Enviando tu restauración…",
  restoreChecking: "Consultando el progreso de la restauración…",
  restorePendingHelp:
    "Tu restauración está en seguimiento. Puedes cerrar este diálogo y volver a Restaurar copias de seguridad para consultarla. Espera un resultado confirmado antes de restaurar estos archivos otra vez.",
  restoreCheck: "Consultar restauración {{number}}",
  restoreFinishing: "Aplicando tus opciones y actualizando tus presupuestos…",
  restoreFinishRetry:
    "Tus datos se han restaurado. Reintenta para terminar de aplicar las preferencias del dispositivo y actualizar la pantalla.",
  restoreComplete:
    "Restauración completada y verificada. Tus presupuestos y recursos personales restaurados están listos.",
  restoreFailed:
    "La restauración no se completó. Revisa el error antes de volver a intentarlo.",
  restoreAnother: "Continuar",
  restoreCleanup: "La limpieza temporal aún no se ha confirmado.",
  personalExportTitle: "Exportar ajustes y recursos personales",
  personalExportScope:
    "Incluye tus ajustes guardados, temas, iconos, información de productos y notificaciones. Los datos de presupuestos requieren una copia de seguridad aparte.",
  personalExportSheetTitle: "Hoja de recuperación de la exportación personal",
  personalExportDevice:
    "Incluir el idioma, formato regional, apariencia, tamaño de texto, diseño de tablas, destino al abrir presupuestos y opciones del Planificador y de informes de este dispositivo.",
  personalExportCreate: "Crear exportación cifrada",
  personalExportPreparing: "Preparando y verificando tu exportación cifrada…",
  personalExportSending: "Enviando la descarga a tu navegador…",
  personalExportCancelling: "Cancelando y limpiando…",
  personalExportReady:
    "Tu exportación cifrada está verificada y lista. Selecciona Guardar en un minuto o reintenta para preparar una descarga nueva.",
  personalExportSave: "Guardar exportación cifrada",
  personalExportRetry:
    "La descarga no terminó. Reintenta para preparar otra exportación con la misma frase.",
  personalExportComplete:
    "La descarga se envió a tu navegador. Comprueba que el ZIP terminó de guardarse y consérvalo con tus copias de seguridad. Para recuperarlo necesitarás este ZIP y su frase.",
  personalExportCleanup:
    "No se ha confirmado la limpieza del archivo temporal. Se comprobará al recuperar el almacenamiento temporal.",
  personalExportCaptureCleanup:
    "No se ha confirmado la limpieza de la captura temporal del servidor. La limpieza automática la eliminará cuando caduque.",
  personalExportStorageHelp:
    "Guarda una copia en otra unidad o en un almacenamiento accesible por separado. Una copia guardada solo en este dispositivo no te protege si lo pierdes.",

  pwa_update_ready:
    "Hay una nueva versión disponible. Guarda tus cambios y vuelve a cargar.",
  pwa_setup_failed:
    "No se pudo completar la configuración sin conexión. Puedes seguir usando el sitio web e intentarlo de nuevo.",
  pwa_later: "Más tarde",
  pwa_retry: "Intentar de nuevo",
  pwa_reload: "Volver a cargar",
  recoveryTitle: "Frase de respaldo",
  recoveryBudget: "Presupuesto: {{name}}",
  recoveryCompleteSetHelp:
    "La recuperación requiere una copia de seguridad completa y su frase de acceso, incluso si pierdes este dispositivo.",
  recoveryPassphraseHelp:
    "Elige varias palabras al azar con un mínimo de 20 caracteres. Puedes pegar desde un gestor de contraseñas. Los espacios y las mayúsculas importan.",
  recoveryPassphrase: "Frase de acceso al respaldo",
  recoveryConfirm: "Confirma la frase de respaldo",
  recoveryShow: "Mostrar la frase y la confirmación",
  recoverySheet: "Mostrar hoja de recuperación",
  recoverySheetTitle: "Hoja de recuperación del presupuesto",
  recoverySheetHelp:
    "Guarda esta frase exacta en un lugar al que puedas acceder sin este dispositivo. También necesitarás una copia de seguridad completa. Una copia guardada solo en la misma unidad no te protege si pierdes esa unidad. Protege esta hoja de otras personas.",
  recoveryIndependent:
    "Puedo recuperar esta frase sin este dispositivo, por ejemplo desde un registro impreso o un gestor de contraseñas accesible por separado.",
  recoveryEnroll: "Establecer frase de respaldo",
  recoveryVerified:
    "Frase verificada. Guarda la copia de seguridad completa y la frase en lugares accesibles por separado.",
  recoveryConfigured:
    "Ya hay una frase de respaldo establecida. Escríbela para verificar el acceso.",
  recoveryVerify: "Verificar frase",
  recoveryChange: "Cambiar frase de respaldo",
  recoveryCurrentPassphrase: "Frase de respaldo actual",
  recoveryNewPassphrase: "Nueva frase de respaldo",
  recoveryNewConfirm: "Confirma la nueva frase de respaldo",
  recoveryRotate: "Guardar nueva frase",
  recoveryRotating: "Verificando tu frase actual y preparando el cambio…",
  recoveryRotated:
    "Frase de respaldo cambiada y verificada. Las nuevas copias usarán la nueva frase.",
  recoveryRotationHelp:
    "Las copias de seguridad anteriores siguen necesitando la frase con la que se crearon. Conserva el historial del gestor de contraseñas o la hoja de recuperación de cada frase mientras guardes esas copias. Cambiar la frase no actualiza las copias existentes.",
  recoveryUnconfirmed:
    "Este guardado no está confirmado. Reintenta para comprobarlo de forma segura antes de hacer otro cambio.",
  recoveryPreparing: "Preparando tu clave de recuperación…",
  recoveryVerifying: "Verificando tu frase…",
  recoverySheetBlocked:
    "Permite las ventanas emergentes para abrir tu hoja de recuperación y vuelve a intentarlo.",
  recoveryNotBackup: "Establecer una frase no crea una copia de seguridad.",
  print: "Imprimir",
  liveUpdatesInterrupted:
    "Las actualizaciones en vivo se interrumpieron. Puedes reintentar la conexión.",
  createBudget: "Crear presupuesto",
  editBudget: "Editar presupuesto",
  budgetFormName: "Nombre",
  budgetNamePlaceholder: "Introduce el nombre del presupuesto",
  requiredIndicator: "*",
  budgetNameRequired: "Obligatorio",
  budgetNameInvalid: "Usa un nombre de entre 1 y 200 caracteres.",
  budgetNameDuplicate: "Ya existe un presupuesto llamado «{{name}}».",
  budgetManual: "Manual",
  budgetGenerated: "Generado con IA",
  budgetFromReceipts: "Desde recibos",
  budgetSourcesUnavailable:
    "La generación con IA y la creación desde recibos aún no están disponibles.",
  budgetTheme: "Tema",
  budgetIconSet: "Conjunto de iconos",
  budgetDefault: "Predeterminado",
  budgetCustom: "Personalizado",
  budgetAppearanceUnavailable:
    "La selección de temas y conjuntos de iconos aún no está disponible.",
  budgetSharingUnavailable:
    "Los controles para compartir aún no están disponibles.",
  updateConflict: "Conflicto de actualización",
  conflictChanged: "«{{name}}» ha cambiado",
  budgetChangedSinceOpen: "Este presupuesto cambió desde que lo abriste.",
  conflictOverwrite:
    "No se pudieron guardar tus cambios porque sobrescribirían los otros cambios.",
  conflictServerVersion: "Versión actual del servidor:",
  conflictUseServer: "Usar la versión del servidor",
  conflictRetryChanges: "Reintentar mis cambios",
  conflictUseServerHelp:
    "<action>Usar la versión del servidor</action> descartará tus cambios y conservará el estado actual del servidor.",
  conflictRetryHelp:
    "<action>Reintentar mis cambios</action> intentará guardarlos de nuevo y podría sobrescribir los cambios más recientes.",
  conflictWorking: "Comprobando tu presupuesto…",
  conflictReview: "Revisar conflicto",
  cannotDeleteBudget: "No se puede eliminar el presupuesto",
  budgetOwnerCount: "Este presupuesto tiene {{count}} propietarios.",
  budgetOnlyRemoveOwnAccess: "Solo puedes quitar tu propio acceso.",
  budgetToDelete: "Para eliminar este presupuesto:",
  budgetOtherOwnersLeave:
    "Los otros propietarios deben quitar su propio acceso primero",
  budgetLastOwnerDelete:
    "Cuando seas el último propietario, podrás eliminar el presupuesto",
  budgetCheckingOwners: "Comprobando la propiedad del presupuesto…",
  deleteBudget: "Eliminar presupuesto",
  refreshBudgets: "Actualizar presupuestos",
  budgetName: "Nombre del presupuesto",
  budgetCurrency: "Código de moneda",
  budgetAccess: "Acceso",
  budgetOwner: "Propietario",
  budgetEditor: "Puede editar",
  budgetViewer: "Puede ver",
  budgetRowStatus: "{{currency}} · {{status}}",
  budgetPending: "Sin confirmar",
  deleteBudgetConfirm:
    "¿Eliminar «{{name}}»? Esta acción no se puede deshacer.",
  budgetUnconfirmed:
    "El resultado de este cambio no está confirmado. Reintenta para comprobarlo de forma segura antes de hacer otro cambio.",
  budgetRecoveryError:
    "No se pudieron recuperar los cambios pendientes. Comprueba que el almacenamiento del navegador esté disponible y reintenta.",
  budgetConflictHelp:
    "Este presupuesto cambió en otro lugar. Cierra este diálogo, revisa el presupuesto actualizado y vuelve a intentarlo.",

  groups: "Grupos",
  chooseGroup: "Elige un grupo",
  groupLink: "Enlace de conexión al grupo",
  groupLinkHelp:
    "Pega el enlace de conexión o invitación que compartió la persona propietaria del grupo.",
  groupJoinConfirm:
    "Únete a este grupo solo si reconoces a su propietario. Tu cuenta y los datos del grupo se guardarán en la dirección que aparece a continuación.",
  joinGroup: "Unirse a {{name}}",
  groupJoinCreateAccount: "Configurar una cuenta",
  groupJoinExistingAccount: "Ya tengo una cuenta",
  groupJoinAccept: "Unirse al grupo",
  groupJoinRecover: "Continuar este intento",
  groupJoinWorking: "Uniéndose…",
  groupJoinAttempt: "Intento {{number}}",
  groupJoinCurrentAccount:
    "Únete con tu cuenta actual. Tu contraseña seguirá siendo la misma.",
  groupJoinRecoverOriginal:
    "Hay un intento anterior guardado. Continúa ese intento para comprobar su resultado de forma segura.",
  groupJoinRecoveryFailed:
    "No se pudieron leer o borrar los intentos guardados. Comprueba que el almacenamiento del navegador esté disponible y reintenta.",
  groupJoinSaveReceipt:
    "Se aceptó tu cuenta, pero no se pudo guardar el resultado en este dispositivo. Continúa este intento para guardarlo antes de iniciar sesión.",
  groupJoinSignInToFinish:
    "Se aceptó tu cuenta. Inicia sesión para confirmar el acceso al grupo.",
  groupJoinCheckingMembership: "Comprobando tu acceso al grupo…",
  groupJoinAccessConfirmed: "Se confirmó tu acceso al grupo.",
  groupJoinWrongAccount:
    "Otra cuenta aceptó esta invitación. Cierra sesión y usa la cuenta de ese intento.",
  groupLinkInvalid:
    "Este enlace de grupo no es válido. Solicita un enlace nuevo a la persona propietaria del grupo.",
  openGroup: "Abrir un grupo",
  groupConfirm:
    "Inicia sesión en este grupo con tu correo electrónico y contraseña actuales.",
  groupsLoadFailed:
    "No se pudieron cargar los grupos guardados. Comprueba que el almacenamiento del navegador esté disponible.",
  groupsSaveFailed:
    "No se pudo guardar este grupo. Comprueba que el almacenamiento del navegador esté disponible e inténtalo de nuevo.",
  continue: "Continuar",
  signIn: "Iniciar sesión",
  signingIn: "Iniciando sesión…",
  signInToGroup: "Iniciar sesión en {{name}}",
  signOut: "Cerrar sesión",
  email: "Correo electrónico",
  password: "Contraseña",
  openGroupHelp: "Abre tu grupo para acceder a tus presupuestos.",
  switchGroup: "Cambiar de grupo",
  groupMembershipRequired:
    "Tu cuenta no tiene acceso a este grupo. Solicita una invitación a la persona propietaria del grupo.",
  budgets: "Presupuestos",
  noBudgets: "Aún no hay presupuestos",
  noBudgetsHelp: "Crea un presupuesto o pide que compartan uno contigo.",

  local_startup_waiting: "Esperando el inicio local…",
  local_startup_preparing: "Preparando el almacenamiento local…",
  local_startup_credentials: "Abriendo las credenciales locales…",
  local_startup_initializing: "Configurando tu base de datos local…",
  local_startup_recovering: "Recuperando tu base de datos local…",
  local_startup_schema: "Preparando tu base de datos local…",
  local_startup_finishing: "Finalizando el inicio local…",
  local_startup_failed: "El inicio local necesita otro intento.",
  local_startup_progress_unavailable:
    "El progreso del inicio no está disponible",
  local_startup_progress_retry:
    "El inicio local puede seguir en curso. Intenta consultar su progreso de nuevo.",
  local_startup_stop_waiting: "Dejar de esperar",
  local_startup_stopped: "Dejaste de esperar",
  local_startup_stopped_description:
    "El inicio local puede continuar en segundo plano.",
  loading_caption: "Cargando...",
  brand: "Essential Budget",
  welcome: "Haz espacio para lo que importa.",
  preferences: "Ajustes",
  dashboard: "Panel",
  app: "Aplicación",
  versionLabel: "v{{version}}",
  couldNotLoad: "No se pudo cargar",
  menu: "Menú",
  mainMenu: "Menú principal",
  user: "Usuario",
  goHome: "Ir al inicio",
  switchLight: "Cambiar a modo claro",
  switchDark: "Cambiar a modo oscuro",
  home: "Inicio",
  back: "Atrás",
  close: "Cerrar",
  save: "Guardar",
  saving: "Guardando…",
  loading: "Cargando…",
  retry: "Reintentar",
  cancel: "Cancelar",
  discard: "Descartar cambios",
  keepEditing: "Seguir editando",
  unsaved: "¿Descartar los cambios sin guardar?",
  english: "English",
  spanish: "Español",
  sampleLabel: "Ejemplo: {{amount}} el {{date}}",
  items_one: "{{count}} elemento",
  items_other: "{{count}} elementos",
  oneTime: "Una vez el {{date}}",
  weekly_one: "Cada semana: {{days}}",
  weekly_other: "Cada {{count}} semanas: {{days}}",
  monthly_one: "Cada mes los días {{days}}",
  monthly_other: "Cada {{count}} meses los días {{days}}",
  lastDay: "último día",
  group_none: "Todas las fechas",
  group_week: "Inicio de semana: {{date}}",
  group_month: "Inicio de mes: {{date}}",
  group_quarter: "Inicio de trimestre: {{date}}",
  group_year: "Inicio de año: {{date}}",
  "group_pay-period": "Inicio del período de pago: {{date}}",
  plannerAvailable: "Disponible",
  plannerPlanned: "Planificado",
  plannerRemaining: "Restante",
} satisfies TranslationOf<typeof commonEn>;
export const errorsEn = {
  backup_storage:
    "There is not enough database storage for a new backup. Your last completed backup is preserved. Free up space in the group and try again.",
  backup_capacity_unavailable:
    "The group's backup storage could not be checked. Your last completed backup is preserved. Try again shortly or ask a group administrator to check storage settings.",
  recovery_invalid:
    "This recovery material could not be verified. Check the passphrase and files.",
  recovery_memory:
    "This device could not allocate enough memory. Close other apps or try another device.",
  recovery_storage:
    "There is not enough storage space for this recovery operation. Free up space and try again.",
  recovery_failed: "The recovery operation could not finish. Try again.",
  unauthenticated: "Sign in again to continue.",
  denied: "You do not have permission to do this.",
  capability_unavailable:
    "This feature is unavailable. Check its setup and try again.",
  retry_later: "The service is temporarily unavailable. Try again shortly.",
  transport_outcome_unknown:
    "The connection ended before the result was confirmed. Check the current state before trying again.",
  invalid_input: "Check the entered values.",
  not_found: "This item is no longer available.",
  version_conflict: "This item changed. Reload it before saving your changes.",
  duplicate_request_mismatch:
    "This request was already used for a different change. Reload before trying again.",
  dependency_conflict:
    "Other items depend on this item. Review them before trying again.",
  budget_has_coowners:
    "This budget has other owners. They must remove their own access before you can delete it.",
  sample_budget_exists: "You already have a budget. Open it to continue.",
  cancelled: "The request was canceled.",
  membership_required: "You need access to this group to continue.",
  recovery_required:
    "Set up your backup passphrase and recovery method before adding financial data.",
  secret_required:
    "Add your own provider key in preferences before continuing.",
  invalid_image:
    "Choose a valid PNG, JPEG, or WebP image with supported dimensions.",
  image_size: "Choose an image no larger than 2 MB.",
  upload_expired: "This upload expired. Upload the image again.",
  image_unverified: "The image is still being checked. Try again shortly.",
  image_mismatch:
    "The uploaded image does not match the selected file. Upload it again.",
  file_unavailable: "This file is no longer available.",
  file_in_use:
    "This file is still in use. Try again after its references or downloads finish.",
  immutable_file: "Upload a new file to replace this image.",
  unsupported_currency: "Choose a supported currency.",
  amount_overflow: "This amount is too large.",
  excess_precision: "This amount has too many decimal places.",
  invalid_date: "Choose a valid date.",
  invalid_schedule: "Check the schedule.",
  missing_reference:
    "A required item is no longer available. Reload and try again.",
  duplicate_identity: "This item already exists.",
  unexpected: "Something went wrong. Try again.",
  timeout: "This is taking too long. Try again.",
  preferences_load:
    "Preferences could not be read. Defaults are shown for this session.",
  preferences_save: "Preferences could not be saved. Try again.",
  translation_load: "This page could not load. Try again.",
} satisfies Record<DomainErrorCode, string> & Record<string, string>;
export const errorsEs = {
  backup_storage:
    "No hay suficiente espacio en la base de datos para una nueva copia de seguridad. Se conserva la última copia completada. Libera espacio en el grupo y vuelve a intentarlo.",
  backup_capacity_unavailable:
    "No se pudo comprobar el almacenamiento para las copias del grupo. Se conserva la última copia completada. Inténtalo de nuevo en un momento o pide a un administrador del grupo que revise la configuración del almacenamiento.",
  recovery_invalid:
    "No se pudo verificar este material de recuperación. Comprueba la frase y los archivos.",
  recovery_memory:
    "Este dispositivo no pudo reservar suficiente memoria. Cierra otras aplicaciones o prueba otro dispositivo.",
  recovery_storage:
    "No hay suficiente espacio de almacenamiento para esta operación de recuperación. Libera espacio y vuelve a intentarlo.",
  recovery_failed:
    "No se pudo completar la operación de recuperación. Vuelve a intentarlo.",
  unauthenticated: "Vuelve a iniciar sesión para continuar.",
  denied: "No tienes permiso para hacer esto.",
  capability_unavailable:
    "Esta función no está disponible. Revisa su configuración e inténtalo de nuevo.",
  retry_later:
    "El servicio no está disponible temporalmente. Inténtalo de nuevo en un momento.",
  transport_outcome_unknown:
    "La conexión terminó antes de confirmar el resultado. Revisa el estado actual antes de volver a intentarlo.",
  invalid_input: "Revisa los valores ingresados.",
  not_found: "Este elemento ya no está disponible.",
  version_conflict:
    "Este elemento cambió. Vuelve a cargarlo antes de guardar tus cambios.",
  duplicate_request_mismatch:
    "Esta solicitud ya se usó para un cambio diferente. Vuelve a cargar antes de intentarlo de nuevo.",
  dependency_conflict:
    "Otros elementos dependen de este. Revísalos antes de intentarlo de nuevo.",
  budget_has_coowners:
    "Este presupuesto tiene otros propietarios. Deben quitar su propio acceso antes de que puedas eliminarlo.",
  sample_budget_exists: "Ya tienes un presupuesto. Ábrelo para continuar.",
  cancelled: "Se canceló la solicitud.",
  membership_required: "Necesitas acceso a este grupo para continuar.",
  recovery_required:
    "Configura tu frase de contraseña de la copia de seguridad y un método de recuperación antes de agregar datos financieros.",
  secret_required:
    "Agrega tu propia clave del proveedor en las preferencias antes de continuar.",
  invalid_image:
    "Elige una imagen PNG, JPEG o WebP válida con dimensiones compatibles.",
  image_size: "Elige una imagen de hasta 2 MB.",
  upload_expired: "La carga caducó. Vuelve a cargar la imagen.",
  image_unverified:
    "La imagen aún se está verificando. Inténtalo de nuevo en un momento.",
  image_mismatch:
    "La imagen cargada no coincide con el archivo seleccionado. Vuelve a cargarla.",
  file_unavailable: "Este archivo ya no está disponible.",
  file_in_use:
    "Este archivo aún está en uso. Inténtalo cuando terminen sus referencias o descargas.",
  immutable_file: "Carga un archivo nuevo para reemplazar esta imagen.",
  unsupported_currency: "Elige una moneda compatible.",
  amount_overflow: "Este importe es demasiado grande.",
  excess_precision: "Este importe tiene demasiados decimales.",
  invalid_date: "Elige una fecha válida.",
  invalid_schedule: "Revisa la programación.",
  missing_reference:
    "Un elemento necesario ya no está disponible. Recarga e inténtalo de nuevo.",
  duplicate_identity: "Este elemento ya existe.",
  unexpected: "Algo salió mal. Inténtalo de nuevo.",
  timeout: "Esto está tardando demasiado. Inténtalo de nuevo.",
  preferences_load:
    "No se pudieron leer las preferencias. Se muestran los valores predeterminados para esta sesión.",
  preferences_save:
    "No se pudieron guardar las preferencias. Inténtalo de nuevo.",
  translation_load: "No se pudo cargar esta página. Inténtalo de nuevo.",
} satisfies TranslationOf<typeof errorsEn>;
