# Segmentos por canal

En **Centro de mensajes → Automatizaciones → Segmentos**, un administrador elige una o varias bandejas entre WhatsApp, Chat Web, Messenger y TikTok. Un segmento puede recibir chats de las cuatro. Cada miembro se identifica por canal y conversación. El sistema no une perfiles por nombre ni por teléfono.

## Uso

1. Crea un segmento y selecciona sus canales. Para asignar un chat manualmente, abre la conversación, pulsa el icono de etiquetas y marca el segmento.
2. Para clasificar automáticamente, activa las palabras clave y separa las frases por comas o por saltos de línea. Basta una coincidencia de palabras completas. Se ignoran mayúsculas, tildes y signos de puntuación.
3. En **Prueba sin envíos**, cambia el canal y el mensaje de ejemplo. La prueba no guarda miembros. Guardar el segmento tampoco genera respuestas.
4. Abre el contador de chats para consultar el canal y el origen de cada asignación. Al retirar un chat, otro mensaje nuevo que coincida podrá incorporarlo de nuevo.

Puedes ampliar los canales sin quitar miembros. Para retirar un canal con chats o respuestas vinculadas, retira primero los chats afectados y desvincula las reglas incompatibles. Las respuestas mantienen sus propios controles de activación, pausa y revisión humana.

## Operación

- La migración `20261218153000_multichannel_segments` convierte el antiguo valor `all` en los cuatro canales. Conserva los segmentos de un solo canal, las relaciones, los identificadores y las revisiones. Requiere el esquema previo de la tienda. Como cambia la columna de selección, aplica la migración al cambiar de versión, con copia de seguridad y sin instancias antiguas escribiendo en paralelo.
- WhatsApp procesa los eventos entrantes firmados de YCloud. Chat Web clasifica texto del visitante y notas de pedido. Se excluyen importaciones históricas y avisos generados por el sistema.
- Messenger y TikTok usan la conexión de lectura de las bandejas. El proceso `scripts/astra-draft-worker.ts`, iniciado por `npm start`, consulta cada canal con segmentos automáticos cada 15 segundos, además de la clasificación inmediata en las reglas existentes. Las consultas continúan con la IA desactivada. Ejecutar únicamente `next dev` no arranca ese proceso.
- Si falla una lectura, se conserva el último punto de sincronización en `BotSegmentCursor` y el proceso reintenta. En los registros, revisa `segments-messenger` y `segments-tiktok`. Para detener la incorporación automática a un segmento, desmarca la opción y guarda. Sus miembros existentes se conservan.

## Verificación local

Usa PostgreSQL de prueba en `127.0.0.1` y una URL con `?schema=segment_test`. Inicializa ese esquema vacío con `npx prisma db push` y ejecuta `node --import tsx --test src/lib/bot-studio/segments.integration.test.ts`. La prueba usa datos ficticios, simula las lecturas sociales y comprueba las exclusiones, los reintentos, el retiro y el reingreso. La prueba de reglas existentes en `src/lib/bot-studio/replies.integration.ts` usa un esquema separado llamado `correction_test`.
