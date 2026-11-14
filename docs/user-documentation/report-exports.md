# Export Planner and History

In **Planner** or **History**, choose **Export Report**. On a narrow screen, open
**More Options** first. View access is sufficient. Wait for loading, refresh or
pending changes to finish before creating a report.

Dates follow the **Date Format** and regional format selected in [Settings](preferences.md)
when you create the report. Changing that preference later does not change a report
already prepared or downloaded.

Choose **Excel workbook (.xlsx)** or **CSV (.csv)**. The report captures the current
search, filters, visible columns and their order, language and regional format
when you choose **Create encrypted report**. It includes every matching row,
including rows outside the visible screen. A highlighted row does not limit it.
Planner includes the entire filtered forecast and keeps the complete section
totals. History uses recorded names and values, including records whose original
flow has changed or been removed.

Enter and confirm a strong report passphrase. Store it somewhere you can access
without this device, then confirm that independent recovery method. You can print
a recovery sheet deliberately; protect it and keep it separately from the report.
This passphrase protects this report and does not change your budget backup
passphrase. A forgotten report passphrase cannot be reset to open the saved file.

Choose **Create encrypted report** and wait for verification. The form clears the
passphrase fields. Choose **Save encrypted report** within one minute, then check
that your browser finishes saving `essential-budget-report.zip`.

If delivery fails, **Try again** uses the same captured report and passphrase
while your access and data remain current. Canceling or closing the dialog
discards that preparation. Changing budgets or groups, signing out, losing access
or refreshing the captured data invalidates the prepared download. Reopen the
dialog and create a new report from the current data when necessary. An
unconfirmed cleanup notice means temporary storage still needs verification;
see [Temporary backup files](temporary-backup-files.md).

A report contains the exported table only. It cannot restore a budget or its
images. Use [budget backups](budget-backups.md) and the required personal assets
for full recovery. Keep the ZIP separately from its passphrase and keep an
independent copy if you need the report after losing this device.

## Open a saved report

Extract the ZIP into a private folder. It contains `key.age`, `manifest.age` and
`document.age`. With the age command available, run the following in that folder
and enter the exact report passphrase when prompted:

```sh
age --decrypt --identity key.age --output manifest.json manifest.age
```

Read `manifest.json` to confirm whether the document is `xlsx` or `csv`. For a
workbook, run:

```sh
age --decrypt --identity key.age --output report.xlsx document.age
```

For CSV, use `report.csv` as the output name instead. The original installation,
browser profile and budget backup key are not required. The recovered document
and manifest are unencrypted; store them privately and remove unnecessary copies.

Excel preserves headings and section styles. Values beyond spreadsheet numeric
precision remain exact as text. Creating a workbook uses browser memory and is
subject to Excel's cell and worksheet limits. If it cannot be prepared, cancel
and create a CSV report instead.

CSV uses UTF-8, commas and a decimal point for money. Import identifiers and exact
amounts as text to prevent spreadsheet rounding or reinterpretation. Text that
could become a formula receives a protective leading apostrophe. Keep that prefix
for untrusted values. Opening and resaving a CSV in another application can change
those protections or values; retain the original protected ZIP.

## Exportar Planificador e Historial

En **Planificador** o **Historial**, elige **Exportar informe**. En pantallas
estrechas, abre primero **Más opciones**. Basta con tener acceso de lectura.
Espera a que terminen la carga, la actualización y los cambios pendientes.

Elige **Libro de Excel (.xlsx)** o **CSV (.csv)**. Al seleccionar **Crear informe
cifrado**, se capturan la búsqueda, los filtros, las columnas visibles y su orden,
el idioma y el formato regional actuales. Se incluyen todas las filas coincidentes,
también las que quedan fuera de la pantalla. Seleccionar una fila no limita la
exportación. Planificador incluye toda la previsión filtrada y conserva los totales
completos de cada sección. Historial utiliza los nombres y valores registrados,
aunque se haya modificado o eliminado el flujo original.

Introduce y confirma una frase de acceso segura para el informe. Guárdala donde
puedas consultarla sin este dispositivo y confirma ese método independiente.
Puedes abrir e imprimir una hoja de recuperación; protégela y mantenla separada
del informe. Esta frase protege este informe y no cambia la frase de las copias
del presupuesto. No puedes restablecer una frase olvidada para abrir un archivo
ya guardado.

Selecciona **Crear informe cifrado** y espera a la verificación. Los campos de la
frase se vacían. Elige **Guardar informe cifrado** antes de que pase un minuto y
comprueba que el navegador termine de guardar `essential-budget-report.zip`.

Si falla la descarga, **Reintentar** usa la misma captura y frase mientras tus
permisos y los datos sigan vigentes. Cancelar o cerrar el diálogo descarta esa
preparación. Cambiar de presupuesto o grupo, cerrar sesión, perder acceso o
actualizar los datos capturados invalida la descarga preparada. Cuando sea
necesario, vuelve a abrir el diálogo y crea un informe con los datos actuales.
Un aviso de limpieza sin confirmar indica que aún debe verificarse el almacenamiento
temporal; consulta [Archivos temporales](temporary-backup-files.md).

El informe contiene solo la tabla exportada. No permite restaurar el presupuesto
ni sus imágenes. Para una recuperación completa, utiliza las
[copias del presupuesto](budget-backups.md) y los recursos personales necesarios.
Guarda el ZIP separado de su frase y conserva una copia independiente si necesitas
el informe después de perder este dispositivo.

## Abrir un informe guardado

Extrae el ZIP en una carpeta privada. Contiene `key.age`, `manifest.age` y
`document.age`. Con el comando age disponible, ejecuta en esa carpeta:

```sh
age --decrypt --identity key.age --output manifest.json manifest.age
```

Introduce la frase exacta del informe cuando se solicite. Lee `manifest.json`
para confirmar si el documento es `xlsx` o `csv`. Para un libro, ejecuta:

```sh
age --decrypt --identity key.age --output report.xlsx document.age
```

Para CSV, cambia el nombre de salida a `report.csv`. No necesitas la instalación
original, el perfil del navegador ni la clave de las copias del presupuesto.
El documento recuperado y el manifiesto quedan sin cifrar; guárdalos de forma
privada y elimina las copias innecesarias.

Excel conserva encabezados y estilos de sección. Los importes que superan su
precisión numérica permanecen exactos como texto. Preparar un libro consume
memoria del navegador y está sujeto a los límites de celdas y hojas de Excel.
Si no se puede preparar, cancela y crea un informe CSV.

CSV usa UTF-8, comas y un punto decimal para los importes. Importa identificadores
e importes exactos como texto para evitar redondeos o reinterpretaciones. El texto
que podría convertirse en fórmula lleva un apóstrofo protector al principio.
Conserva ese prefijo para valores no confiables. Abrir y volver a guardar el CSV
en otra aplicación puede cambiar las protecciones o los valores; conserva el ZIP
protegido original.
