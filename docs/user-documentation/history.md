# History

Choose **Export Report** to save all matching records and visible columns in a
protected workbook or CSV. Follow [Export Planner and History](report-exports.md)
for passphrase, download and opening instructions.

Open a budget and choose **History**. The list shows resolved and deleted events,
with the recorded flow, account and category names, amount, due date, paid date
when present, and action date. Later edits to a flow do not rewrite those recorded
labels. Action dates use your profile's time zone.

Select a row and choose **View History Item**, or double-click it. **Event** shows
the recorded details, notes and actual payments. The actual amount and progress
use those payments. **Flow** shows the current flow and schedules, which may differ
from the event. If the original flow was removed, its recorded event is still
available for inspection.

Use **Search** for recorded names or event notes, an exact amount, or a date in your selected
number/date format. A negative amount searches for a recorded outflow. Quotation
marks keep a phrase together; `OR` accepts either text term and a leading minus
excludes a term. A date can match the due, scheduled payment, paid or action date. **Filter by
Status** lets you show **Resolved**, **Deleted**, both or neither. With neither
selected, choose a status to show records again.

**Grid Settings** controls column visibility, order and widths. Column reset
preserves the status filter. These choices are saved in this browser for your
account and connected instance. A failed preference save keeps the prior choice
and offers **Try again**.

With edit access, **Undo Action** opens a confirmation for the selected record.
From an open event, choose **Undo Resolution** or **Undo Deletion**.
Check its event name and the balance explanation. Undo returns the event to
Planner. Archived payments become active again with their original balance
contributions. Undoing a deletion does not change account balances.

For a resolved event without payments, **Reverse Balance Change** starts on.
Keep it on to reverse the amount posted when the event was resolved, including
both accounts of a transfer. Turn it off to keep that balance change. A missing
original flow or schedule, changed references, or protected payment can prevent
undo; the event remains available to inspect.

If the result cannot be confirmed, **Try again** retries the same event and balance
choice. You can close the confirmation or reopen the app and retry from the notice
in History. If another edit caused a conflict, review the current event, flow and
payments before choosing **Retry My Changes** or **Use Server Version**. A failed
read has a separate retry or **Refresh History** action. Losing access removes the
budget's financial data from the screen.

To permanently remove a recorded item, select it and choose **Delete History
Record**. The same action is available inside event details, including details
opened from a report. Review the name, date, amount and recorded payment count,
then confirm. **Cancel** leaves the record unchanged.

Deleting the record removes it from History and reports. The occurrence stays
closed and does not return to Planner. Account balances stay the same, and actual
payments are kept. This action has no balance-reversal option. It can remain
available after the original flow or schedule has been removed; a payment managed
by another source can prevent it.

An unconfirmed deletion notice names the original record. **Try again** checks
that same request, even after selecting another row or reopening the app. After a
conflict, review the current record before **Retry My Changes**. **Use Server
Version** returns to inspection without deleting it. If deletion is confirmed but
reloading fails, use the separate read retry to refresh History.

## Historial

Elige **Exportar informe** para guardar todos los registros coincidentes y las
columnas visibles en un libro o CSV protegido. Consulta
[Exportar Planificador e Historial](report-exports.md#exportar-planificador-e-historial)
para crear, descargar y abrir el archivo con su frase de acceso.

Abre un presupuesto y elige **Historial**. La lista muestra eventos resueltos y
eliminados con los nombres registrados del flujo, la cuenta y la categoría,
el importe, el vencimiento, la fecha de pago cuando existe y la fecha de la acción.
Los cambios posteriores del flujo no reescriben esos nombres. La fecha de la
acción usa la zona horaria de tu perfil.

Selecciona una fila y elige **Ver registro del historial**, o ábrela con doble clic.
**Evento** muestra los detalles, notas y pagos registrados. El importe real y el
progreso usan esos pagos. **Flujo** muestra el flujo y las programaciones actuales,
que pueden diferir del evento. Si se eliminó el flujo original, aún puedes
consultar su evento registrado.

Usa **Buscar** para buscar nombres o notas del evento registrados, un importe exacto o una fecha con tu
formato seleccionado. Un importe negativo busca una salida registrada. Las comillas
mantienen una frase junta; `OR` acepta cualquiera de los términos y un signo menos
inicial excluye un término. Una fecha puede coincidir con el vencimiento, el pago previsto, el pago realizado o
la acción. **Filtrar por estado** permite mostrar **Resuelto**, **Eliminado**, ambos
o ninguno. Si no seleccionas ninguno, elige un estado para volver a mostrar filas.

**Ajustes de la tabla** controla la visibilidad, el orden y el ancho de las columnas.
Restablecer las columnas conserva el filtro de estado. Las opciones se guardan en
este navegador para tu cuenta e instancia conectada. Si no se guardan, se conserva
la elección anterior y **Reintentar** permite volver a intentarlo.

Con permiso de edición, **Deshacer acción** abre la confirmación del registro
seleccionado. Desde un evento abierto, elige **Deshacer la resolución** o
**Deshacer la eliminación**. Comprueba su nombre y la explicación del saldo. Deshacer devuelve el
evento al planificador. Los pagos archivados vuelven a estar activos con sus
contribuciones originales al saldo. Deshacer una eliminación no cambia los saldos.

Para un evento resuelto sin pagos, **Revertir el cambio de saldo** comienza activado.
Déjalo activado para revertir el importe aplicado al resolver el evento, incluidas
las dos cuentas de una transferencia. Desactívalo para conservar ese cambio de
saldo. Si falta el flujo o la programación original, cambiaron las referencias o
existe un pago protegido, puede impedirse la acción; aún puedes consultar el evento.

Si no se confirma el resultado, **Reintentar** repite el mismo evento y la misma
opción de saldo. Puedes cerrar la confirmación o volver a abrir la aplicación y
reintentar desde el aviso en Historial. Si otra edición provoca un conflicto,
revisa el evento, el flujo y los pagos actuales antes de reintentar tus cambios o
usar la versión del servidor. Un error de lectura ofrece su propio reintento o
**Actualizar el historial**. Al perder acceso, los datos financieros del presupuesto
desaparecen de la pantalla.

Para quitar un registro permanentemente, selecciónalo y elige **Eliminar registro
del historial**. La misma acción está disponible en los detalles del evento,
incluso cuando los abres desde un informe. Revisa el nombre, la fecha, el importe
y la cantidad de pagos registrados antes de confirmar. **Cancelar** conserva el
registro sin cambios.

La eliminación quita el registro del Historial y de los informes. La ocurrencia
permanece cerrada y no vuelve al planificador. Los saldos de las cuentas no cambian
y los pagos reales se conservan. Esta acción no ofrece revertir el saldo. Puede
seguir disponible después de eliminar el flujo o la programación original; un
pago administrado por otro origen puede impedirla.

Si no se confirma la eliminación, el aviso identifica el registro original.
**Reintentar** comprueba la misma solicitud, incluso después de seleccionar otra
fila o volver a abrir la aplicación. Tras un conflicto, revisa el registro actual
antes de **Reintentar mis cambios**. **Usar la versión del servidor** vuelve a la
consulta sin eliminarlo. Si se confirma la eliminación pero falla la recarga,
usa el reintento de lectura para actualizar el Historial.
