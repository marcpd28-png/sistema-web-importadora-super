# Comentarios de la página de Facebook

El dueño abre `/admin/mensajes/facebook-comentarios`. La bandeja se alimenta de los eventos de ChatbotX. Activar los eventos no importa publicaciones antiguas. Las respuestas públicas se envían por la cola de ChatbotX al confirmar «Publicar respuesta».

## Instalación privada

1. En el host de ChatbotX, instalar `service.py` en `/opt/importadora-facebook-comments/` y la unidad en `/etc/systemd/system/`. La unidad usa credenciales de systemd y ejecuta consultas de lectura con Docker en el contenedor local `chatbotx-postgres`. El acceso al grupo Docker es privilegiado. Mantener el código y la unidad bajo control de root.
2. Crear en el servidor `/etc/importadora-facebook-comments.json` con modo 0600, los identificadores de texto `workspaceId`, `integrationId`, `pageId` y un secreto aleatorio exclusivo `serviceToken`. Usar el mismo valor para `FACEBOOK_COMMENTS_SERVICE_TOKEN` en el entorno compartido de la web. No copiar tokens de Meta. Activar con `systemctl daemon-reload` y `systemctl enable --now importadora-facebook-comments`. La web lee el entorno al iniciar. El servicio escucha únicamente en el puerto local 19121.
3. La imagen personalizada de ChatbotX reducía los permisos de Messenger. Desde esta carpeta, `docker build --pull=false -t rocky-chatbotx-builder:facebook-comments-20261224 .` añade solo los dos permisos de comentarios a esa versión. Validar la imagen antes de cambiar el servicio `builder` en el override de Compose y recrearlo con `docker compose up -d --no-deps --no-build --pull never --wait builder`. Para revertir, restaurar la imagen anterior y repetir el comando. Revisar el conjunto de permisos al actualizar el proveedor.

## Autorización

Conservar los eventos de Messenger. Verificar `feed` en la aplicación (objeto Page) y en la suscripción de la página. Usar «Reconectar página» con la cuenta que administra la misma página. Conceder `pages_read_user_content` y `pages_manage_engagement`, conservando `pages_read_engagement`, `pages_manage_metadata` y `pages_show_list`. Volver a consultar el estado. Comprobar en el panel de Meta el nivel de acceso si los permisos no aparecen.

La conexión lista acredita los permisos y suscripciones. Para validar la entrega se necesita un comentario autorizado y comprobar posteriormente la respuesta en Facebook. No se publican respuestas al consultar el estado.

Las pruebas locales se ejecutan con `python3 -m unittest discover -s integrations/social/facebook-comments` desde la raíz del repositorio.

## Astra para comentarios públicos

El interruptor de «Comentarios FB» se inicia apagado. Solo los administradores de mensajería pueden activarlo. Encenderlo requiere confirmación y una conexión válida. Apagarlo cambia la revisión del control y detiene los envíos pendientes de preparar. ChatbotX puede completar un envío que ya aceptó. El botón de destellos simula el comentario más reciente del hilo sin ponerlo en cola, incluso si es anterior a la activación.

El supervisor de producción carga el proceso independiente `scripts/astra-facebook-worker.ts` con las credenciales existentes de la bandeja y el proveedor. Requiere la migración `20261230001000_facebook_astra_control`. Cuando está apagado solo mantiene su señal de actividad local y depura registros. No modifica los controles de Messenger, no envía mensajes privados ni activa reglas nativas de ChatbotX.

Con el interruptor activo, cada ciclo consulta hasta 100 hilos pendientes recientes y espera 20 segundos antes de volver a consultar. Solo procesa el último comentario público entrante posterior a la activación y de hasta 10 minutos. Evita hilos asignados, archivados, pausados, atendidos o derivados a revisión. La primera decisión queda registrada por hilo durante 30 días, sin guardar el texto ni el nombre del cliente. Se comprueba la disponibilidad de la página y del comentario. Una restricción única por origen evita duplicados. Ante un envío incierto, revisar el hilo en Facebook antes de intervenir. Nunca reintentar automáticamente.

Las plantillas usan la ortografía, cantidades, referencias revisadas y reglas de venta de Astra. Para precios y existencias exigen un único código explícito o una referencia aprobada y un producto público sincronizado en las últimas 24 horas. Los casos sin evidencia, reclamos y consultas sensibles permanecen pendientes para un asesor. El estado `queued` confirma solo la aceptación en cola. Para verificar entrega hace falta una prueba pública específica autorizada.

Para probar sin enviar, ejecutar `node --import tsx --test src/lib/astra-facebook.test.ts`. La prueba `src/lib/astra-facebook.integration.test.ts` sustituye todas las llamadas HTTP. Solo se ejecuta con una base local desechable vacía, esquema Prisma aplicado y URL de la forma `postgresql://fbtest@127.0.0.1:PUERTO/postgres?schema=fbtest`. Comprueba la reserva concurrente, cambios de precio, edición, intervención manual, pausa antes del envío, reactivación, duplicados y fallos de confirmación.
