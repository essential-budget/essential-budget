# Planner

Choose **Export Report** to save the filtered forecast and visible columns in a
protected workbook or CSV. Follow [Export Planner and History](report-exports.md)
for passphrase, download and opening instructions.

On **Budgets**, select a budget and choose **Open Budget**, or open its name with
a double click. A budget without accounts opens **Accounts**. After accounts,
missing categories open **Categories**; missing flows open **Flows**. Once those
are present, the budget opens **Planner**. Actions may be under **More Options**
on a narrow screen.

Planner shows events from your flow schedules. The grid includes
planned or remaining amounts, due dates and projected account balances. Search
filters visible events without recalculating their balances from only the matches.
Group totals describe the complete forecast. Open **Grid Settings**, then
**Row Headers**, to change the grouping. **Forecast Period** offers one through
five years, ending at
the end of the selected future calendar year.

When an event has recorded transactions, the original planned amount is crossed
out above its remaining projection. Progress shows the recorded amount and its
percentage of the plan. A moved event shows the original due date crossed out
above the new date. Account headings show current balances; selecting a heading's
balance opens that account for editing or inspection according to your access.

Choose **Switch to Calendar View** to see the same events by date. Select an event
to keep its selection and bring it into view when switching views. A Planner link
can open a particular view and select an event; other links use your saved view.
**Calendar Options** offers month, week and day views, **Go to Date**, and daily
limits of 3, 5, 10, 20, 30 or all events. A checkmark identifies the saved limit. Choosing
**+N more** opens that day's events. Browsing the date picker's month and year wheels
does not commit a date. Select a day to commit, or cancel to keep the original date.

Use **Add Flow** to add a flow and its schedules. To change one event, select
it and choose **Edit Event**, or double-click its name in the grid. You can change
its name, planned amount, payment date, account, status and notes. The amount field
shows the plan before recorded payments. The category stays locked. Returning a
field to its underlying flow's value removes that field's customization.

**Scheduled** means the event is not yet paid. **Paid/Spent** marks it as paid while
keeping it in Planner and its projection. Changing this status alone does not
update an account balance.
Changing the account of an event with already applied manual payments moves those
amounts between the accounts. The recorded payments keep their amounts and dates.

Choose **Go to parent flow** to work with the underlying flow and schedules. Closing
or going to the parent asks before discarding a changed draft. Refreshes preserve
your draft. If another edit conflicts, review the current event values and choose
whether to use the server version or retry your changes. A changed original
schedule date may require closing the draft and reopening the current event.

If a save cannot be confirmed, retry the original request from the editor or the
notice in Planner after reopening it. A storage error must be resolved before a
new save can be sent. View access permits inspection only. If Planner says the
forecast may be out of date, choose **Try again**. Losing budget access removes
its financial data from the screen.

In the event editor, **Transactions** shows recorded payments and progress against
the plan. Use **Add transaction** or select an editable payment to enter a positive
amount, date and optional description. **Save transaction** stages that row in the
editor. The event's header **Save** commits all staged payments and event changes
together; it also includes a valid payment you are still entering. Invalid payment
fields must be corrected first. Canceling an inline edit preserves its original
values. Closing a changed event asks before discarding the draft. Protected payments
can be inspected but cannot be changed here.

Select an event and choose **Resolve Event** to move it from Planner into history.
An event without recorded payments applies its planned amount to the account;
recorded payments are archived without applying their balance changes again.
For an income or expense spanning a date range with no payments, choose
**Add transaction** to open a draft with the planned amount and payment date, or
**Resolve Anyway** to resolve the plan directly. Opening the prefilled draft saves
nothing. Transfers resolve through their two accounts without this prompt.

When your confirmed action changes account balances, a brief message shows each
account's before and after amounts. Nearby changes are combined, and actions with
no net balance change stay silent. The message closes after four seconds; you can
also use **Close**. It clears when you leave the budget or your session ends.

**Delete Event** removes that scheduled event from Planner and records the deletion
in history after confirmation. Any recorded payments are archived, and their
existing account balance changes remain in place. Check the event name and number
in the confirmation. If the event changed, review its current values and payments
before retrying. If the result is unconfirmed, **Try again** checks the original
request; you can also recover it from Planner after reopening the app. Open
[History](history.md) to inspect recorded events and undo eligible actions.

**Grid Settings** also lets you show, hide and reorder columns, choose flexible
or fixed widths, automatically size columns, and reset the current layout.
Your layout, grid/calendar choice, forecast period, row grouping and daily event
limit are saved in this browser for your account and connected instance. If saving fails,
the previous choice stays active and **Try again** retries it. Calendar dates
and month/week/day views apply to the current visit.

Personal backups can include these device preferences when you select that
option. After restoring, adopting the archived preferences is a separate choice.
Account columns follow the restored accounts; columns for deleted accounts stay
inactive.

## Planificador

Elige **Exportar informe** para guardar la previsión filtrada y las columnas
visibles en un libro o CSV protegido. Consulta
[Exportar Planificador e Historial](report-exports.md#exportar-planificador-e-historial)
para crear, descargar y abrir el archivo con su frase de acceso.

En **Presupuestos**, selecciona uno y elige **Abrir presupuesto**, o abre su nombre
con un doble clic. Si no tiene cuentas, se abre **Cuentas**. Después, si faltan
categorías se abre **Categorías**, y si faltan flujos se abre **Flujos**. Cuando
están presentes, se abre **Planificador**. En pantallas estrechas, algunas acciones
están en **Más opciones**.

El planificador muestra los eventos generados por las programaciones de los
flujos. La tabla incluye importes previstos o restantes, vencimientos y saldos
proyectados. La búsqueda filtra los eventos visibles y conserva los saldos
calculados con la previsión completa. Los totales de cada grupo corresponden a
la previsión completa. Abre **Ajustes de la tabla** y **Encabezados de filas** para
cambiar la agrupación. **Período de previsión** permite elegir de uno a cinco años
hasta el final del año futuro.

Si un evento tiene transacciones registradas, el importe previsto aparece tachado
sobre la proyección restante. El progreso muestra el importe registrado y su
porcentaje. Los eventos movidos muestran la fecha original tachada sobre la nueva.
Seleccionar el saldo de una cuenta en su encabezado abre la cuenta para editarla
o consultarla según tus permisos.

**Cambiar a vista de calendario** presenta los mismos eventos por fecha. La
selección se conserva y el evento se muestra al cambiar de vista. Un enlace al
planificador puede abrir una vista concreta y seleccionar un evento; los demás
enlaces usan la vista guardada. **Opciones del calendario** ofrece vistas de mes,
semana y día, **Ir a la fecha** y límites diarios de 3, 5, 10, 20, 30 o todos los
eventos. Una marca identifica el límite guardado.
**+N más** abre los eventos de ese día. Recorrer los selectores de mes y año no
guarda una fecha. Selecciona un día para confirmar o cancela para conservar la
fecha original.

**Agregar flujo** permite añadir un flujo y sus programaciones. Para cambiar un
solo evento, selecciónalo y elige **Editar evento**, o haz doble clic en su nombre
en la tabla. Puedes cambiar el nombre, el importe previsto, la fecha de pago, la
cuenta, el estado y las notas. El campo de importe muestra el plan antes de los
pagos registrados. La categoría permanece bloqueada. Devolver un campo al valor
del flujo principal elimina la personalización de ese campo.

**Programado** indica que el evento aún no está pagado. **Pagado/Gastado** lo marca
como pagado y lo mantiene en el planificador y su proyección. Cambiar solo este
estado no actualiza el saldo de una cuenta.
Cambiar la cuenta de un evento con pagos manuales ya aplicados mueve esos importes
entre las cuentas. Los pagos registrados conservan sus importes y fechas.

**Ir al flujo principal** permite editar el flujo y sus programaciones. Al cerrar
o ir al flujo principal, se pide confirmación antes de descartar un borrador con
cambios. Las actualizaciones conservan tu borrador. Si otra edición causa un
conflicto, revisa los valores actuales y elige usar la versión del servidor o
volver a intentar tus cambios. Si cambió la fecha original de la programación,
puede ser necesario cerrar el borrador y abrir el evento actual.

Si no se puede confirmar un guardado, vuelve a intentar la solicitud original
desde el editor o desde el aviso del planificador al volver a abrirlo. Un error de
almacenamiento debe resolverse antes de enviar un nuevo guardado. El acceso de
lectura permite consultar el evento. Si la previsión puede estar desactualizada,
elige **Reintentar**. Al perder acceso al presupuesto, sus datos financieros
desaparecen de la pantalla.

En el editor del evento, **Transacciones** muestra los pagos registrados y el
progreso respecto al plan. Usa **Agregar transacción** o selecciona un pago editable
para ingresar un importe positivo, una fecha y una descripción opcional.
**Guardar transacción** prepara esa fila en el editor. **Guardar** en el encabezado
del evento confirma juntos los pagos preparados y los cambios del evento; también
incluye un pago válido que aún estés ingresando. Primero debes corregir los campos
inválidos. Cancelar una edición de pago conserva sus valores originales. Al cerrar
un evento modificado, se pide confirmación antes de descartar el borrador. Los pagos
protegidos se pueden consultar, pero no cambiar aquí.

Selecciona un evento y elige **Resolver evento** para pasarlo del planificador al
historial. Si no tiene pagos registrados, se aplica su importe previsto a la cuenta;
los pagos registrados se archivan sin volver a aplicar sus cambios de saldo.
Para un ingreso o gasto que abarca un intervalo de fechas sin pagos, elige
**Agregar transacción** para abrir un borrador con el importe previsto y la fecha
de pago, o **Resolver de todos modos** para resolver el plan directamente. Abrir el
borrador prellenado no guarda nada. Las transferencias se resuelven entre sus dos
cuentas sin este aviso.

Cuando una acción tuya confirmada cambia saldos, un aviso breve muestra el importe
anterior y el nuevo de cada cuenta. Los cambios cercanos se agrupan; si el cambio
neto es cero, no aparece un aviso. Se cierra después de cuatro segundos o al elegir
**Cerrar**. También desaparece al salir del presupuesto o terminar la sesión.

**Eliminar evento** quita ese evento programado del planificador y registra la
eliminación en el historial después de confirmar. Los pagos registrados se archivan
y sus cambios de saldo existentes se conservan. Comprueba el nombre y el número
del evento en la confirmación. Si el evento cambió, revisa sus valores actuales y
pagos antes de reintentar. Si el resultado no está confirmado, **Reintentar** comprueba
la solicitud original; también puedes recuperarla desde el planificador al volver
a abrir la aplicación. Abre [Historial](history.md#historial) para consultar los
eventos registrados y deshacer las acciones permitidas.

**Ajustes de la tabla** también permite mostrar, ocultar y ordenar columnas,
elegir anchos flexibles o fijos, ajustar los anchos automáticamente y restablecer
el diseño actual. El diseño, la vista de tabla o calendario, el período de
previsión, la agrupación y el límite diario de eventos se guardan en este navegador
para tu cuenta y la instancia conectada. Si no se pueden guardar, se conserva la opción
anterior y **Reintentar** vuelve a intentarlo. La fecha y las vistas de mes,
semana o día se aplican a la visita actual.

Las copias personales pueden incluir estas preferencias del dispositivo si
seleccionas esa opción. Después de restaurar, puedes elegir por separado si
adoptas las preferencias archivadas. Las columnas de cuentas siguen a las cuentas
restauradas; las de cuentas eliminadas permanecen inactivas.
