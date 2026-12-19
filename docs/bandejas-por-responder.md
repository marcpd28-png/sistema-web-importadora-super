# Conversaciones por responder

La espera empieza con el primer mensaje del cliente posterior a la última respuesta válida. Abrir la conversación, marcarla como leída, tomarla, derivarla o escribir un borrador conserva la espera. Una respuesta enviada por una persona o por el bot la termina. Si el cliente vuelve a escribir, empieza una espera nueva.

El filtro **Por responder** ordena las esperas de mayor a menor y cuenta todos los resultados de la búsqueda autorizada antes de paginar. Las filas pendientes aparecen en ámbar. Al superar 24 horas pasan a rojo. El reloj muestra días, horas y minutos. Al posar el cursor sobre él se ve la hora inicial de Lima.

| Canal | Particularidad |
| --- | --- |
| Messenger | Conserva la rotación de asesoras, los permisos de la cola, la atención manual y su ventana de envío. |
| TikTok | Comparte la bandeja y muestra un total común. Una respuesta manual conserva la automatización del canal. |
| WhatsApp | La espera termina al recibir `sent`, `delivered` o `read`. Una entrega fallida vuelve a calcular la espera. La ventana de envío se cuenta desde el último mensaje entrante. |
| Chat Web | El bot puede responder en el mismo milisegundo que la pregunta. Las dos partes del mismo registro de tienda se reconocen por sus identificadores. |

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
