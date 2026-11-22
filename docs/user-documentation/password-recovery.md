# Recovering access to a group

Ask your group administrator for a temporary reset code. On the sign-in screen for that group,
choose **Use a reset code**, then **Use a reset code** on the recovery page. Paste the complete code,
enter a new password and choose **Set new password**. You can paste a password from your password
manager or select **Show password** to check it. The group's password requirements still apply.

The code belongs to one group. Keep it private and enter it only on the recovery screen, not as your
sign-in password. You do not need email delivery to use this process. If recovery is unavailable,
contact the administrator for that group.

After the app confirms that the original reset completed, choose **Sign in again** and sign in with
your current password. A saved result describes that earlier reset; it does not prove that an old
password is still current or that you still have group access.

If the result is unknown, close the form and find the saved attempt under **Earlier reset attempts**.
Choose **Check original attempt** and paste the same reset code. This checks that attempt and does not
change your password again. The app does not save your code or password, so keep the code available
until the result is confirmed. A result that is still processing or not recorded yet can be checked
again later. A refused attempt may require a new code from your administrator.

If a result is visible but could not be saved, keep the page open and choose **Save this result**.
That action saves the displayed result on this device without sending another reset request. Use
**Reload saved attempts** to retry reading local history. History is separate for each selected group
and account, including attempts made while signed out. Avoid clearing this browser's site data while
an attempt is unresolved.

## Helping a member as a group administrator

Open the menu and choose **Member password recovery**. Enter the member's email address and choose
**Find member**. An active ordinary member can use this process. Missing, ambiguous or ineligible
accounts cannot receive a code from this screen. Recovery for the group owner is separate.

Choose **Create a new reset code**, check the member's address and confirm. The code expires after
30 minutes, and a new code replaces earlier codes for that member. Issuing a code does not change
the member's password; they choose their new password when they use it.

Choose **View reset code**, select and copy the complete text, and send it privately to the member.
Copy it before leaving or reloading the recovery page. The app keeps only a saved request and result,
so it cannot reconstruct the raw code later. A copy you make outside the app remains under your control.

If issuance is uncertain, choose **Check original code request** under **Earlier code requests**.
This reads the original request without creating another code. A receipt confirms historical issuance,
not that the code is still usable or that the member changed their password. If the raw code is no longer
available and the member still needs help, deliberately create and confirm a new code. Use
**Save this result** when a displayed receipt needs another attempt to save it locally.

## Recovering group owner access

On the selected group's sign-in screen or menu, choose **Recover group owner access**.
Check the displayed Supabase project reference before continuing. This process requires current
management access to that project and an existing active administrator account. It works without
email delivery, the original browser or an earlier application sign-in. It does not create an account
or change a role. Access to an unrelated project or an ordinary group account is insufficient.

Choose **Find administrator account**, enter the administrator's email and paste a **Supabase
Management access token** authorized to read the selected project and reveal its secret API keys.
A project API key or group password cannot replace that token. The app uses the token only for the
request and does not save it. You can paste it from your password manager and choose **Show access
token** to inspect it. Each later request asks for a token again; you can supply another currently
authorized token for the same project.

After the account is found, choose **Create a new reset code**. Review the address and replacement
notice, paste the token again and confirm. The code lasts 30 minutes and replaces earlier codes for
that account. The password remains unchanged until the account uses the code to complete recovery.
Choose **View reset code** and copy it before leaving or reloading this page. Choose **Use a reset
code**, enter that code and a new password, then choose **Sign in again** after a confirmed reset.
If helping another administrator, send the code privately to that person.

If the request's result is unknown, close the form and choose **Check original code request** under
**Earlier code requests**. Paste current management credentials to read that exact request without
issuing another code. Saved history cannot recreate a lost raw code or prove that a code remains
usable. Once you have checked an uncertain original, deliberately create and confirm a new code if
you still need one. **Save this result** retries only local storage and needs no management token.
**Reload saved attempts** reloads this device's saved history without a network request.

Owner recovery history belongs to the selected remembered group connection and remains across
application account changes. Closing the page, changing accounts, signing out or switching groups
clears its temporary code material. The recovery page can show saved history offline, but lookup,
code creation and checking server results require a connection. Keep copies you make outside the app
private; closing the page cannot remove those copies.

## Recuperar la contraseña de un miembro del grupo

Pide un código temporal de recuperación a quien administra tu grupo. En la pantalla de inicio de
sesión de ese grupo, elige **Usar un código de recuperación** y vuelve a elegir esa opción en la página
de recuperación. Pega el código completo, escribe una contraseña nueva y elige **Establecer contraseña
nueva**. Puedes pegar una contraseña de tu gestor o elegir **Mostrar contraseña** para revisarla.
Se siguen aplicando los requisitos de contraseña del grupo.

El código pertenece a un solo grupo. Mantenlo privado e introdúcelo únicamente en la pantalla de
recuperación, no como contraseña de inicio de sesión. Este proceso no requiere entrega por correo.
Si la recuperación no está disponible, contacta con quien administra ese grupo.

Cuando la aplicación confirme que se completó la recuperación original, elige **Volver a iniciar
sesión** y usa tu contraseña actual. Un resultado guardado describe esa recuperación anterior;
no demuestra que una contraseña antigua siga vigente ni que aún tengas acceso al grupo.

Si se desconoce el resultado, cierra el formulario y busca el intento guardado en **Intentos de
recuperación anteriores**. Elige **Consultar intento original** y pega el mismo código. Esto consulta
el intento sin volver a cambiar la contraseña. La aplicación no guarda el código ni la contraseña,
así que conserva el código hasta confirmar el resultado. Puedes volver a consultar más tarde un intento
que siga en curso o aún no tenga un resultado registrado. Si se rechazó, puede que necesites un código
nuevo de quien administra tu grupo.

Si se muestra un resultado que no se pudo guardar, mantén la página abierta y elige **Guardar este
resultado**. Esto lo guarda en este dispositivo sin enviar otra solicitud de recuperación. Usa
**Volver a cargar intentos guardados** para volver a leer el historial local. El historial está separado
por grupo y cuenta, incluidos los intentos realizados sin iniciar sesión. Evita borrar los datos del
sitio en este navegador mientras haya un intento sin resolver.

## Ayudar a un miembro como administrador del grupo

Abre el menú y elige **Recuperación de contraseñas de miembros**. Escribe el correo del miembro y elige
**Buscar miembro**. Este proceso está disponible para miembros ordinarios activos. Las cuentas que
no se encuentran, son ambiguas o no reúnen los requisitos no pueden recibir un código desde esta
pantalla. La recuperación de quien es propietario del grupo es un proceso separado.

Elige **Crear un código de recuperación nuevo**, revisa la dirección del miembro y confirma.
El código vence después de 30 minutos y reemplaza los códigos anteriores de ese miembro. Emitirlo
no cambia su contraseña; el miembro elige una contraseña nueva cuando lo usa.

Elige **Ver código de recuperación**, selecciona y copia el texto completo y envíalo de forma privada
al miembro. Cópialo antes de salir o recargar la página. La aplicación conserva solo la solicitud y
su resultado, por lo que no puede reconstruir el código más tarde. Cualquier copia que hagas fuera
de la aplicación queda bajo tu control.

Si no se confirma la emisión, elige **Consultar solicitud original del código** en **Solicitudes de
códigos anteriores**. Esto lee la solicitud original sin crear otro código. Un comprobante confirma
la emisión anterior, no que el código todavía funcione ni que el miembro haya cambiado su contraseña.
Si el código ya no está disponible y el miembro aún necesita ayuda, crea y confirma uno nuevo de forma
explícita. Usa **Guardar este resultado** cuando un comprobante mostrado necesite otro intento para
guardarse localmente.

## Recuperar el acceso de propietario del grupo

En la pantalla de inicio de sesión del grupo seleccionado o en el menú, elige **Recuperar acceso de
propietario del grupo**. Comprueba la referencia del proyecto de Supabase que se muestra. Este proceso
requiere acceso actual de administración de ese proyecto y una cuenta administradora activa existente.
Funciona sin entrega por correo, el navegador original ni un inicio de sesión anterior en la aplicación.
No crea una cuenta ni cambia un rol. El acceso a otro proyecto o a una cuenta ordinaria no basta.

Elige **Buscar cuenta administradora**, escribe su correo y pega un **Token de acceso de administración
de Supabase** autorizado para consultar el proyecto y revelar sus claves de API secretas. Una clave de
API del proyecto o una contraseña del grupo no sustituyen ese token. La aplicación lo usa solo para
la solicitud y no lo guarda. Puedes pegarlo desde tu gestor de contraseñas y elegir **Mostrar token de
acceso** para revisarlo. Cada solicitud posterior vuelve a pedir un token; puedes usar otro token
actualmente autorizado para el mismo proyecto.

Cuando se encuentre la cuenta, elige **Crear un código de recuperación nuevo**. Revisa el correo y el
aviso de reemplazo, pega el token de nuevo y confirma. El código dura 30 minutos y reemplaza los
anteriores de esa cuenta. La contraseña no cambia hasta que se use el código para completar la
recuperación. Elige **Ver código de recuperación** y cópialo antes de salir o recargar la página. Elige
**Usar un código de recuperación**, introduce ese código y una contraseña nueva y selecciona **Volver a
iniciar sesión** cuando se confirme la recuperación. Si ayudas a otra cuenta administradora, envíale
el código de forma privada.

Si se desconoce el resultado, cierra el formulario y elige **Consultar solicitud original del código**
en **Solicitudes de códigos anteriores**. Pega credenciales actuales de administración para consultar
esa solicitud exacta sin emitir otro código. El historial guardado no puede recrear un código perdido
ni demostrar que siga vigente. Después de consultar un original incierto, crea y confirma un código
nuevo de forma explícita si todavía lo necesitas. **Guardar este resultado** solo reintenta guardar
localmente y no requiere un token. **Volver a cargar intentos guardados** vuelve a leer el historial
del dispositivo sin una solicitud de red.

El historial de recuperación de propietario pertenece a la conexión recordada del grupo y permanece
al cambiar de cuenta en la aplicación. Cerrar la página, cambiar de cuenta, cerrar sesión o cambiar de
grupo elimina sus códigos temporales. La página puede mostrar el historial guardado sin conexión,
pero buscar cuentas, crear códigos y consultar resultados del servidor requieren conexión. Mantén
privadas las copias que hagas fuera de la aplicación; cerrar la página no puede eliminarlas.
