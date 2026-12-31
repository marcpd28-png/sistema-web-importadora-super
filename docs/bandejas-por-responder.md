# Conversaciones por responder

La espera empieza con el primer mensaje del cliente posterior a la última respuesta válida. Abrir la conversación, marcarla como leída, tomarla, derivarla o escribir un borrador conserva la espera. Una respuesta enviada por una persona o por el bot la termina. Si el cliente vuelve a escribir, empieza una espera nueva.

El filtro **Por responder** ordena las esperas de mayor a menor y cuenta todos los resultados de la búsqueda autorizada antes de paginar. Las filas pendientes aparecen en ámbar. Al superar 24 horas pasan a rojo. El reloj muestra días, horas y minutos. Al posar el cursor sobre él se ve la hora inicial de Lima.

| Canal | Particularidad |
| --- | --- |
| Messenger | Comparte chats libres y conserva los propios, la atención manual y su ventana de envío. |
| TikTok | Comparte chats libres. Al tomar se pausa el bot y se reserva la conversación. |
| WhatsApp | La espera termina al recibir `sent`, `delivered` o `read`. Una entrega fallida vuelve a calcular la espera. La ventana de envío se cuenta desde el último mensaje entrante. |
| Chat Web | El bot puede responder en el mismo milisegundo que la pregunta. Las dos partes del mismo registro de tienda se reconocen por sus identificadores. |

## Atención compartida

Abrir un chat libre o supervisarlo como administrador conserva el responsable, los no leídos y la espera. Tomar chat reserva la conversación hasta una transferencia, la finalización o la devolución a Superbot. Los siguientes mensajes mantienen a la misma persona. Una llamada web permite tomar el chat y atenderla en una acción explícita.

**Devolver a Superbot** libera el chat y reactiva la automatización del canal aunque haya una solicitud abierta, un borrador web sin emitir o una cotización pendiente o en revisión. La gestión queda abierta para quien vuelva a tomar el chat. **Finalizar** sigue bloqueado mientras haya gestiones pendientes y, cuando se permite, deja el bot en pausa. Los documentos ya emitidos se conservan como historial. Ninguna de estas acciones envía una respuesta al cliente.

El despliegue de la cola compartida respalda PostgreSQL, detiene el proceso anterior y aplica la migración 20261229210000_shared_advisor_queue. Conserva las atenciones manuales y libera las asignaciones automáticas de Messenger sin intervención ni trabajo comercial registrado. El nuevo proceso sincroniza las conversaciones sin repartirlas. Para revertir, usar la versión anterior de web y cola juntas y revisar la distribución antes de reactivar el reparto antiguo.

## Puesta en servicio

La migración `20261219021000_inbox_reply_wait` calcula las esperas históricas de WhatsApp y Chat Web, añade el índice y el disparador de PostgreSQL, e inicializa el estado de TikTok. En una base existente con el historial de migraciones al día se aplica con `npx prisma migrate deploy`. El cambio incluye una actualización de conversaciones históricas. Conviene considerar el volumen de la tabla al programarla.

Generar el cliente Prisma y compilar la aplicación con `npm run build`. Actualizar también el proceso existente de `scripts/social-advisor-queue-worker.ts` con la misma versión. Ese proceso mantiene los recuentos de Messenger y TikTok y verifica las esperas recorriendo las páginas del historial. Durante la primera sincronización de TikTok pueden verse totales parciales y duraciones provisionales.

## Verificación local

Para las pruebas de integración usar una instancia desechable de PostgreSQL en `127.0.0.1` con `DATABASE_URL` apuntando a un esquema vacío llamado `ycloud_test`. El comando `db push` genera las tablas del modelo. El segundo paso instala las funciones y el disparador en ese esquema de prueba.

```sh
npx prisma db push
npx prisma db execute --schema prisma/schema.prisma --file prisma/migrations/20261219021000_inbox_reply_wait/migration.sql
node --import tsx --test src/lib/inbox-wait.integration.test.ts src/lib/ycloud-inbox.integration.test.ts src/lib/inbox-history-client.test.ts src/lib/social-inbox.test.ts
node --import tsx scripts/test-social-advisor-queue.ts
```

La prueba de colas usa un esquema temporal propio. Simula al proveedor y verifica el aislamiento entre canales, la paginación, las asignaciones y los envíos fallidos.
