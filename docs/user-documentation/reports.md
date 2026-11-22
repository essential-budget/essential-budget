# Reports

Open a budget and choose **Reports**. **Select Report** switches between **Account
Balances**, **Category Breakdown**, **Unresolved Expenses**, **Cash Flow Bar Chart** and **Cash Flow Diagram**. Your choice is saved for your account and
connected instance in this browser. A direct report link opens that report.

The **Account Balances** chart projects
your current account balances through open events. Recorded payments already
included in those balances are not applied twice. Each account has a line, and
the dashed line shows the total of the visible accounts.

Choose the date title to select **Daily**, **Weekly**, **Pay Period**, **Monthly**,
**Quarterly**, or **Yearly**. Pay periods follow the budget's income dates; without
income dates, they cover thirty days. **Next Period** continues through the
forecast horizon selected in Planner, including periods without events. Empty
periods retain their carried balances. **Go to Today** returns to the current
period. On a narrow screen, navigation buttons are inside **Time Period**.

The details panel shows starting and ending balances. Expand an account to see
its events, sorted by their displayed names. A transfer appears under both
accounts, naming the other account. Select an event to open its existing editor.
Use **Open Account** to inspect or edit an account. **Go to parent flow** in an
event opens the underlying flow. View access permits inspection only. Changed
drafts, conflicts and unconfirmed saves use the same review and retry choices as
[Planner](planner.md).

**Report Settings** controls visible accounts and zoom. Hiding an account also
removes it from the displayed total. A transfer still affects its visible
endpoint even when the other account is hidden. If all accounts are hidden,
select an account in settings to display balances again.

Use **Zoom In**, **Zoom Out**, or **Reset Zoom**. You can also hold Control or
Command while scrolling over the chart. Scroll the enlarged chart horizontally
or vertically; the amount axis stays beside it. With the chart focused, Left and
Right Arrow choose a date, Up and Down Arrow choose an account, Enter opens that
date's events, and Escape hides the balance details. Home and End select the first
and last dates. Keyboard selections scroll into view.

Drag the divider to resize the details panel. With the divider focused, arrow keys
resize it, Home collapses it, End expands it, and Enter restores or collapses it.
The panel appears beside the chart on a wide screen and below it on a narrow
screen. Period, account visibility and panel dimensions are saved in this browser
for your account and connected instance. A failed save retains the prior choice
and offers **Try again**, including inside the open settings dialog.

Choose **Refresh Reports** to refresh the shared budget data. Losing access removes
the budget's reports and open editors from the screen.

**Category Breakdown** groups expenses by account, category, subcategory, flow and
individual event. Each ring shows one visible level. The center shows the selected
item's amount and share of the total. Resolved events have stripes and retain their
recorded names, dates and amounts even when a current account or flow changes.
Previous periods let you inspect those recorded expenses.

In **Report Settings**, choose which hierarchy levels and individual events to
show. Hiding a level changes the grouping while preserving the total; hiding an
account excludes its expenses from the total. Event names can accompany dates.
If you hide every hierarchy level, enable a level to display the chart again.
Groups with larger amounts appear first in the details panel. Desktop groups start
expanded; mobile groups start collapsed. Selecting an event reveals its group.

Click or tap a segment or details row to select it. Double-click or double-tap to
open it, or choose **Open Selected Item**. Tab to a segment and press Enter or Space
to select it; Escape clears the chart selection. Current accounts, categories,
flows and events use their shared editors. An archived group whose original item
no longer exists opens its recorded members for inspection.

With editing access, use the report toolbar to create a flow, add a transaction,
resolve an open event or delete the selected current item. Deletion uses the
item's existing confirmation and dependency choices. A date-range event without
payments offers a transaction before resolution; adding it still requires Save.
Resolved events open frozen History and cannot be deleted with the report's
selection action. View access permits inspection only.

**Unresolved Expenses** shows open expenses in due-date order. The current period
also includes overdue expenses. Recorded History is excluded. Next Period follows
the expenses included by your account and date-range settings; Previous Period
stops at the current period. Pay periods still follow the budget's income dates.

Red bars are overdue, yellow bars are due within three days, blue bars are due
within seven days, and green bars are due later. Hover over a bar or focus it to
read the full name, due date and exact amount. The details panel groups expenses
by account and shows their totals. Expenses with the same displayed name keep
separate bars and editors.

**Normalize Bar Heights** is on initially. It compresses large values so smaller
expenses remain visible; a jagged top marks a capped bar. Labels and totals keep
the actual amounts. Turn normalization off for an amount axis. **Show Date Range
Expenses** is initially off. Both settings and visible accounts are saved for
this report.

Click or tap a bar or details row to select it. Double-click or double-tap to open
its editor, or use **Open Selected Item**. Left and Right Arrow, Home and End move
between focused bars; Enter or Space selects one and Escape clears the selection.
The toolbar uses the same transaction, resolution and deletion actions as Planner.
Resolving an expense removes it from this report after the save is confirmed.
An expense marked Paid remains here until you resolve it.

**Cash Flow Bar Chart** pairs income and expense bars for each period and shows
net flow as a separate line. Transfers and deleted events are excluded. Resolved
History remains striped and keeps its recorded names, dates and amounts. The
headline and details use only visible accounts; period navigation still follows
the complete budget.

Details group events by account, category and flow. Account and category amounts
are signed; individual flow and event amounts are positive. Categories list income
before expenses. Events with the same flow name and position in different schedules
remain separate and open their own editors.

**Normalize Bar Heights** and **Show Trend Line** are initially on. Normalization
compresses large bars and the signed trend separately; jagged tops mark capped
bars. Labels, details and tooltips always show actual amounts. Turn normalization
off for an amount axis. Account visibility and both settings are saved for this
report. Zoom and the resizable details panel work as in the other reports.

Hover over a segment or focus it to read the event's date, exact amount and share
of its bar. Click or tap to select it. Use **Open Selected Item**, double-click or
double-tap to inspect or edit it. The arrow keys, Home, End, Enter, Space and
Escape follow the bar-chart controls above. The toolbar reuses the existing
transaction, resolution and deletion actions; resolved events open History.

Quarterly and yearly bars represent totals, not individual events. Their details
show the period, amount and event count. Double-click, double-tap, Enter or Space
opens an explanation. Switch to a shorter period to select an individual event.

**Cash Flow Diagram** connects income, accounts and expenses. Link widths and node
heights show amounts. Resolved events have stripes and keep their recorded details,
even after the original flow or category is removed. Separate flows with the same
recorded name remain separate. Transfers and deleted events are excluded.

In **Report Settings**, choose which income and expense levels to display. Hiding
a level preserves the totals and every remaining branch. Hiding an account removes
its amounts from the diagram, details and headline; navigation still follows the
complete budget. Subcategory totals remain unchanged when you hide their flows or
events. Details list subcategories before direct flows.

Choose whether to show inner labels, amounts, percentages and event names. Percentages
compare each node with the total at its diagram depth. Adjust node spacing, node width
and column spacing; zoom and scroll to see the complete diagram. **Reset Diagram
Settings** restores these choices and visible accounts. These settings are saved
separately from the other reports.

Select a node, link or details row to highlight its downstream path. Income highlighting
stops before its account. A link selects its visible starting item. Double-click,
double-tap or use **Open Selected Item** to inspect or edit. Tab, the arrow keys, Home
and End move through diagram controls; Enter or Space selects and Escape clears.
The toolbar uses the same transaction, resolution and deletion actions.
Resolved events open read-only History.

Quarterly and yearly views show groups only. Quarterly and yearly schedules also
omit individual event nodes in shorter views while retaining their flow totals.
Use a shorter period and an eligible event for individual financial actions.

## Informes

Abre un presupuesto y elige **Informes**. **Seleccionar informe** permite cambiar
entre **Saldos de cuentas**, **Desglose por categoría**, **Gastos sin resolver**,
**Gráfico de barras del flujo de caja** y **Diagrama del flujo de caja**. La elección se guarda en
este navegador para tu cuenta e instancia conectada. Un enlace directo abre el
informe indicado.

El gráfico **Saldos de cuentas**
proyecta los saldos actuales a través de los eventos abiertos. Los pagos ya
incluidos en esos saldos no se aplican de nuevo. Cada cuenta tiene una línea y la
línea discontinua muestra el total de las cuentas visibles.

Selecciona el título de la fecha para elegir **Diario**, **Semanal**, **Período de
pago**, **Mensual**, **Trimestral** o **Anual**. Los períodos de pago siguen las fechas
de ingresos del presupuesto; sin ellas, abarcan treinta días. Puedes avanzar hasta
el horizonte elegido en Planificador, incluso por períodos sin eventos. Los
períodos vacíos conservan los saldos anteriores. Vuelve a hoy para regresar al
período actual. En una pantalla estrecha, los botones de navegación están dentro
de **Período**.

El panel de detalles muestra los saldos iniciales y finales. Expande una cuenta
para ver sus eventos ordenados por los nombres mostrados. Las transferencias
aparecen bajo ambas cuentas e indican la otra cuenta. Selecciona un evento para
abrir su editor. Usa **Abrir cuenta** para consultar o editar una cuenta, e
**Ir al flujo principal** desde un evento para abrir su flujo. El acceso de lectura
solo permite consultar. Los borradores, conflictos y guardados sin confirmar usan
las mismas opciones de revisión y reintento que [Planificador](planner.md).

**Ajustes del informe** controla las cuentas visibles y el zoom. Ocultar una cuenta
también la excluye del total mostrado. Una transferencia sigue afectando a la
cuenta visible aunque la otra esté oculta. Si ocultas todas las cuentas, selecciona
una en los ajustes para volver a mostrar saldos.

Usa **Acercar**, **Alejar** o **Restablecer zoom**, o mantén Control o Comando mientras
desplazas la rueda sobre el gráfico. Puedes desplazar el gráfico ampliado en ambas
direcciones; el eje de importes permanece a su lado. Con el gráfico enfocado, las
flechas izquierda y derecha eligen una fecha, arriba y abajo eligen una cuenta,
Entrar abre los eventos de esa fecha y Escape oculta los detalles del saldo. Inicio
y Fin seleccionan la primera y la última fecha. Las selecciones del teclado se
desplazan hasta quedar visibles.

Arrastra el separador para cambiar el tamaño del panel. Con el separador enfocado,
las flechas cambian su tamaño, Inicio lo contrae, Fin lo expande y Entrar alterna
entre contraerlo y restaurarlo. El panel aparece junto al gráfico en pantallas
anchas y debajo en pantallas estrechas. El período, las cuentas visibles y las
dimensiones se guardan en este navegador para tu cuenta e instancia conectada.
Si falla el guardado, se conserva la elección anterior y aparece **Reintentar**,
también dentro del diálogo de ajustes abierto.

Usa **Actualizar informes** para actualizar los datos compartidos del presupuesto.
Si pierdes el acceso, desaparecen sus informes y editores abiertos.

**Desglose por categoría** agrupa los gastos por cuenta, categoría, subcategoría,
flujo y evento individual. Cada anillo representa un nivel visible. El centro
muestra el importe y el porcentaje del total del elemento seleccionado. Los
eventos resueltos tienen rayas y conservan sus nombres, fechas e importes
registrados aunque cambien la cuenta o el flujo actuales. Puedes consultar esos
gastos en períodos anteriores.

En **Ajustes del informe**, elige los niveles y eventos individuales que deseas
mostrar. Ocultar un nivel cambia la agrupación y conserva el total; ocultar una
cuenta excluye sus gastos del total. Puedes mostrar los nombres de eventos junto
a las fechas. Si ocultas todos los niveles, activa alguno para ver el gráfico.
Los grupos con importes mayores aparecen primero en el panel de detalles. En
pantallas grandes empiezan expandidos; en móviles, contraídos. Seleccionar un
evento muestra su grupo.

Haz clic o toca un segmento o una fila para seleccionarlo. Haz doble clic o toca
dos veces para abrirlo, o usa **Abrir elemento seleccionado**. Usa Tabulador para
enfocar un segmento y Entrar o Espacio para seleccionarlo; Escape borra la
selección del gráfico. Las cuentas, categorías, flujos y eventos actuales usan
sus editores compartidos. Un grupo archivado cuyo elemento original ya no existe
muestra sus registros para consultarlos.

Con acceso de edición, la barra del informe permite crear un flujo, añadir una
transacción, resolver un evento abierto o eliminar el elemento actual
seleccionado. La eliminación usa sus confirmaciones y opciones de dependencias
existentes. Un evento con intervalo de fechas y sin pagos ofrece añadir una
transacción antes de resolverlo; todavía debes guardarla. Los eventos resueltos
abren el Historial conservado y no se pueden eliminar mediante la acción de
selección del informe. El acceso de lectura solo permite consultar.

**Gastos sin resolver** muestra los gastos abiertos por fecha de vencimiento. El
período actual también incluye los vencidos. No incluye eventos del Historial.
El período siguiente sigue los gastos incluidos por los ajustes de cuentas e
intervalos de fechas; no puedes retroceder más allá del período actual. Los
períodos de pago siguen usando las fechas de ingresos del presupuesto.

Las barras rojas están vencidas, las amarillas vencen dentro de tres días, las
azules dentro de siete días y las verdes más adelante. Pasa el cursor sobre una
barra o enfócala para ver el nombre completo, la fecha y el importe exacto. El
panel agrupa los gastos por cuenta y muestra sus totales. Los gastos con el mismo
nombre conservan barras y editores separados.

**Normalizar altura de las barras** empieza activado. Comprime los valores grandes
para mantener visibles los gastos pequeños; un borde dentado señala una barra
limitada. Las etiquetas y los totales conservan los importes reales. Desactiva la
normalización para ver un eje de importes. **Mostrar gastos de intervalo de
fechas** empieza desactivado. Ambos ajustes y las cuentas visibles se guardan
para este informe.

Haz clic o toca una barra o fila para seleccionarla. Haz doble clic o toca dos
veces para abrir su editor, o usa **Abrir elemento seleccionado**. Las flechas
izquierda y derecha, Inicio y Fin cambian entre barras enfocadas; Entrar o Espacio
selecciona una y Escape borra la selección. La barra de herramientas usa las
mismas acciones de transacción, resolución y eliminación que Planificador.
Resolver un gasto lo retira del informe cuando se confirma el guardado.
Un gasto marcado como Pagado permanece aquí hasta que lo resuelvas.

**Gráfico de barras del flujo de caja** muestra barras de ingresos y gastos por
período, con una línea independiente para el flujo neto. Excluye transferencias
y eventos eliminados. Los eventos resueltos mantienen las rayas y sus nombres,
fechas e importes registrados. El total y los detalles incluyen solo las cuentas
visibles; la navegación sigue usando el presupuesto completo.

Los detalles agrupan eventos por cuenta, categoría y flujo. Los importes de
cuentas y categorías llevan signo; los de flujos y eventos son positivos.
Las categorías de ingresos aparecen antes de las de gastos. Los eventos de
programaciones distintas conservan su identidad y editor aunque compartan nombre
de flujo y posición.

**Normalizar altura de las barras** y **Mostrar línea de tendencia** están activados
al principio. La normalización comprime por separado las barras grandes y la
línea del flujo neto. Los extremos dentados señalan barras limitadas. Las etiquetas,
los detalles y la información emergente siempre muestran los importes reales.
Desactiva la normalización para ver el eje de importes. Las cuentas visibles y
ambos ajustes se guardan para este informe. El zoom y el tamaño del panel de
detalles funcionan como en los demás informes.

Coloca el puntero sobre un segmento o enfócalo para ver la fecha del evento, su
importe exacto y su porcentaje de la barra. Haz clic o toca para seleccionarlo.
Usa **Abrir elemento seleccionado**, doble clic o doble toque para consultarlo o
editarlo. Las flechas, Inicio, Fin, Entrar, Espacio y Escape siguen los controles
de barras descritos arriba. La barra de herramientas utiliza las mismas acciones
de transacciones, resolución y eliminación; los eventos resueltos abren Historial.

En los períodos trimestrales y anuales, cada barra representa un total. Los
detalles muestran el período, el importe y la cantidad de eventos. El doble clic,
doble toque, Entrar o Espacio abre una explicación. Cambia a un período más corto
para seleccionar un evento individual.

**Diagrama del flujo de caja** conecta ingresos, cuentas y gastos. La anchura de los
enlaces y la altura de los nodos representan importes. Los eventos resueltos tienen
rayas y conservan sus detalles registrados, incluso si se elimina el flujo o la
categoría original. Los flujos distintos con el mismo nombre registrado permanecen
separados. Se excluyen las transferencias y los eventos eliminados.

En **Ajustes del informe**, elige los niveles de ingresos y gastos que quieres mostrar.
Ocultar un nivel conserva los totales y todas las ramas restantes. Ocultar una cuenta
excluye sus importes del diagrama, los detalles y el total; la navegación sigue el
presupuesto completo. Los totales de las subcategorías no cambian al ocultar sus flujos
o eventos. Los detalles muestran las subcategorías antes de los flujos directos.

Elige si quieres ver etiquetas internas, importes, porcentajes y nombres de eventos.
Los porcentajes comparan cada nodo con el total de su profundidad en el diagrama.
Ajusta la separación entre nodos, su anchura y la separación entre columnas; amplía
y desplaza el diagrama para verlo completo. **Restablecer ajustes del diagrama**
restaura estas opciones y las cuentas visibles. Estos ajustes se guardan por separado
de los demás informes.

Selecciona un nodo, enlace o fila de detalles para resaltar su recorrido posterior.
El resaltado de ingresos se detiene antes de la cuenta. Un enlace selecciona su
origen visible. Haz doble clic, toca dos veces o usa **Abrir elemento seleccionado**
para consultar o editar. Tabulador, las flechas, Inicio y Fin recorren los controles;
Intro o Espacio selecciona y Escape borra la selección. La barra usa las mismas
acciones de transacción, resolución y eliminación. Los eventos resueltos
abren el Historial de solo lectura.

Las vistas trimestrales y anuales muestran solo grupos. Los calendarios trimestrales
y anuales también omiten nodos de eventos individuales en vistas más cortas, pero
conservan los totales de sus flujos. Elige un período más corto y un evento apto para
realizar acciones financieras individuales.
