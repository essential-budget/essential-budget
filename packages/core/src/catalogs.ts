import type { DomainErrorCode } from "./primitives.js";
import type { TranslationOf } from "./localization.js";

export const commonEn = {
  liveUpdatesInterrupted:
    "Live updates are interrupted. You can retry the connection.",
  createBudget: "Create Budget",
  renameBudget: "Rename Budget",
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
  liveUpdatesInterrupted:
    "Las actualizaciones en vivo se interrumpieron. Puedes reintentar la conexión.",
  createBudget: "Crear presupuesto",
  renameBudget: "Renombrar presupuesto",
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
