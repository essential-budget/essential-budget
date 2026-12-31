/** Starts a dialog in its first field unless the person already chose another control in it.
 * A slow opening finishes after they can click or Tab, and moving them then sends what
 * they type to the wrong field. */
export async function focusOnOpen(
  field: HTMLIonInputElement | HTMLIonSearchbarElement | null,
) {
  const input = await field?.getInputElement();
  if (!input?.isConnected) return;
  const dialog = input.closest("ion-modal");
  const active = document.activeElement;
  // Ionic focuses the dialog itself while it opens. That is not the person's choice.
  if (
    active &&
    active !== dialog &&
    dialog?.contains(active) &&
    !active.matches('[role="dialog"]')
  )
    return;
  input.focus();
}
