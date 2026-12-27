# Cambio de chat y Messenger del administrador

El 16 de diciembre de 2026 se verificó en producción la compilación `FKm1ukQI6C9ZQ0WnS5tsK` de [d75c94f6](https://github.com/marcpd28-png/sistema-web-importadora-super/commit/d75c94f6fe5144ecc4000cca1fbe35a78f3fc85a). El [despliegue de GitHub](https://github.com/marcpd28-png/sistema-web-importadora-super/actions/runs/49901215808) finalizó en el segundo intento. La publicación inicial de las 14:44 de Lima, `t_2S9H-jwnRutuWFkxlOt`, se había sustituido por una versión que conservaba la corrección del chat pero perdía la conexión del administrador.

## Funcionamiento

Al cambiar de chat o salir de la bandeja general, `MessagesWorkspace` cancela la lectura pendiente con el controlador de esa conversación y detiene el intervalo. Se eliminó la referencia a `pollingCancelled` que provocaba el error en el navegador.

En `/api/admin/social/messenger/events`, el servidor autentica al administrador web y usa una suscripción de chat del titular verificado del espacio. Los correos de ambas cuentas difieren. El vínculo se limita al identificador web configurado, al espacio y al rol nativo de titular. El navegador recibe avisos de actualización. Los mensajes se consultan por las rutas habituales con sus controles de acceso. Las tres asesoras siguen usando sus membresías y filtros de asignación.

## Próximas publicaciones

La rama de publicación `codex/n2207-storefront` incorpora los cambios. La plantilla privada que usa `VPS_ENV_FILE` contiene el vínculo `SOCIAL_INBOX_MESSENGER_ADMIN` con `webUserId`, `memberId` y `userId`. Preservar también las variables `SOCIAL_INBOX_REALTIME_*` y `SOCIAL_INBOX_WORKSPACE_ID`. Mantener los valores fuera de Git. Si cambia el titular o el administrador, volver a verificar el vínculo. El archivo [inbox-admin.patch](inbox-admin.patch) documenta la primera publicación.

## Comprobaciones

La versión de GitHub pasó 53 pruebas locales y [12 comprobaciones en el dominio público](github-public.json). Los cuatro archivos modificados coinciden con el commit. Las cuatro conexiones estuvieron activas a la vez. En dos conversaciones se observaron mensajes salientes idénticos en ambos historiales y avisos para el administrador y la asesora asignada. Durante esos 52 segundos no se registraron envíos manuales desde la ruta de asesoras. En una prueba con datos ficticios y dos ventanas, una respuesta de asesora actualizó el chat abierto del administrador una sola vez y se conservó su borrador. La respuesta en otro chat actualizó la lista sin cambiar la selección.

En la publicación inicial pasaron 43 pruebas de código y 12 comprobaciones por entorno. El navegador de prueba abrió 24 chats ficticios en la bandeja corregida y otros 24 en Messenger. El aviso técnico sin datos de clientes llegó por el dominio público en [248 ms](verified-public.json) y en [229 ms al repetir la prueba](rechecked-public.json). El [registro inicial](deployed.json) identifica la copia anterior y su respaldo. Las pruebas no enviaron mensajes a clientes.
