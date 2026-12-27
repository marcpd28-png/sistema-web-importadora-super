# Messenger y TikTok en el Centro de Mensajes

Las rutas `/admin/mensajes/messenger` y `/admin/mensajes/tiktok` consumen la API privada del ChatbotX instalado. El administrador vincula cada cuenta en la configuración de canales del chatbot; los asesores utilizan la sesión de la tienda para consultar y responder. La autorización de cada proveedor sigue siendo necesaria y puede caducar.

## Configuración

- `SOCIAL_INBOX_API_URL`: base terminada en `/api`.
- `SOCIAL_INBOX_API_TOKEN`: token de workspace privado con permisos de escritura y ámbitos `inbox`, `integrations` y `media`. Nunca se entrega al navegador.
- `SOCIAL_INBOX_WORKSPACE_ID`: workspace que contiene las cuentas autorizadas.

Contrato utilizado: `https://chatbot.tiendavirtualsuper.com/api/public-spec.json`. Consultas paginadas a conversaciones, mensajes y bandejas (`/v1/inboxes`). Las respuestas de conversación individual están dentro de `data`. El envío usa el `inboxId` exacto del canal y una `Idempotency-Key`; el bot se pausa antes de enviar. Se rechazan conversaciones ambiguas o de otro canal.

La interfaz comparte los estilos compactos y el editor de WhatsApp/Telegram. Messenger admite texto de hasta 1000 caracteres, carga de imágenes, PDF, Word, Excel, texto, video MP4 y audio de hasta 5 MB mediante la biblioteca multimedia nativa. Las grabaciones WebM se convierten a MP3. TikTok conserva solo texto hasta verificar sus capacidades. No incluye respuestas a comentarios. Los mensajes permanecen en el chatbot; estas bandejas no se mezclan con la bandeja local de WhatsApp/Telegram. Las conversaciones se actualizan cada 15 segundos y los mensajes cada 10 segundos mientras la pestaña esté visible.

El estado consulta las bandejas del canal en `/v1/inboxes`, paginadas, y distingue cuentas vinculadas de cuentas con estado `connected`. `/v1/integrations` no enumera las páginas de Messenger. El estado conectado no sustituye una prueba de recepción y respuesta real. Los errores de permisos y entrega se muestran sin revelar respuestas internas del proveedor. No se reintentan envíos automáticamente ante fallos ambiguos; se pide revisar la conversación.

Messenger exige responder dentro de las 24 horas del último mensaje entrante (documentación oficial de Meta: https://www.postman.com/meta/messenger-platform-api/documentation/iyp204x/messenger-platform-api). TikTok aplica sus permisos y límites en el conector instalado (https://business-api.tiktok.com/portal/bm-api/education-hub).

El almacenamiento Docker de esta instalación firma `http://filesystem:9000`. `SOCIAL_INBOX_STORAGE_PROXY_URL=http://127.0.0.1:19090` permite cargar desde el proceso de la tienda conservando la cabecera Host firmada; no se entrega la URL firmada al navegador. Las cargas requieren sesión administrativa, mismo origen y una conversación de Messenger dentro del plazo de respuesta.

## Validación

`node --import tsx --test src/lib/social-inbox.test.ts src/lib/telegram-bridge.test.ts`

Las pruebas usan respuestas simuladas, no envían mensajes a clientes. Para verificar entrega real hay que autorizar la cuenta y usar una conversación de prueba consentida. La creación del token de servicio no autoriza automáticamente ninguna cuenta de Facebook/TikTok.

Actualización 2026-10-09: interfaz y adjuntos publicados desde `/home/IMPORTADORA-builds/messenger-media-20261009`; copia de respaldo en `/home/IMPORTADORA-backups/messenger-media-20261009`. Compilación de producción y ocho pruebas de adaptadores/carga/Telegram correctas. Verificación visual a 1280×720 y 390×844. La carga real de PDF y su referencia multimedia se verificaron desde el editor; Playwright interceptó el POST final de envío, por lo que esta comprobación no transmitió el archivo a un cliente. Falta una prueba consentida de entrega del adjunto en Messenger. El permiso `media` se añadió al token de servicio existente y se invalidó únicamente su entrada de caché de permisos.
