import type { DomainErrorCode } from "./primitives.js";
import type { TranslationOf } from "./localization.js";

export const commonEn = {
  moreOptions: "More Options",
  gridSettings: "Grid Settings",
  gridColumnLayout: "Column Layout",
  gridFlexColumns: "Flex Columns",
  gridFixedColumns: "Fixed Width Columns",
  gridAutoSize: "Auto-Size Columns",
  gridVisibleColumns: "Visible Columns",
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
    "Use this backup’s language, regional format, appearance, text size, and grid layouts on this device.",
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
    "Include this device’s language, regional format, appearance, text size, and grid layouts.",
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
  groupLinkHelp: "Paste the connection link shared by your group owner.",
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
  group_week: "Week of {{date}}",
  group_month: "Month of {{date}}",
  group_quarter: "Quarter starting {{date}}",
  group_year: "Year starting {{date}}",
  "group_pay-period": "Pay period starting {{date}}",
  plannerAvailable: "Available",
  plannerPlanned: "Planned",
  plannerRemaining: "Remaining",
} as const;
export const commonEs = {
  moreOptions: "Más opciones",
  gridSettings: "Ajustes de la tabla",
  gridColumnLayout: "Diseño de columnas",
  gridFlexColumns: "Columnas flexibles",
  gridFixedColumns: "Columnas de ancho fijo",
  gridAutoSize: "Ajustar ancho de columnas",
  gridVisibleColumns: "Columnas visibles",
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
    "Usar el idioma, formato regional, apariencia, tamaño de texto y diseño de tablas de esta copia en este dispositivo.",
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
    "Incluir el idioma, formato regional, apariencia, tamaño de texto y diseño de tablas de este dispositivo.",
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
    "Pega el enlace de conexión que compartió la persona propietaria del grupo.",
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
  group_week: "Semana del {{date}}",
  group_month: "Mes del {{date}}",
  group_quarter: "Trimestre desde el {{date}}",
  group_year: "Año desde el {{date}}",
  "group_pay-period": "Período de pago desde el {{date}}",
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
