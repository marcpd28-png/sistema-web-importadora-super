# Correcciones de Super Bot

## Revisión desde el Centro de Mensajes

Los administradores pueden abrir **Centro de Mensajes → Correcciones** para revisar los fallos de identificación de fotos de Messenger y TikTok. El acceso **Correcciones** en el menú de administración muestra cuántos casos quedan por revisar. Los casos nuevos se registran cuando el canal consulta al bot. Para recuperar casos anteriores, abre **Correcciones** desde la cabecera de una conversación y pulsa **Analizar este chat completo**.

Cada revisión muestra el número de mensajes, las intervenciones relevantes, la respuesta original, el alcance del cambio y un ejemplo. Si la conversación cambia durante la revisión, vuelve a analizarla antes de aceptar.

- **Aceptar corrección** activa la regla en futuros eventos del mismo canal. El panel no responde al cliente ni modifica el historial.
- **Rechazar** cierra el caso sin activar la propuesta. Un nuevo análisis de esa foto en ese chat no abre de nuevo el mismo caso.
- **Activas → Desactivar regla** deja de aplicar esa regla a los eventos nuevos. Los reintentos de eventos ya respondidos conservan su resultado original para evitar duplicados.

## Qué aprende

El sistema utiliza reglas verificables. No entrena un modelo externo. Una propuesta pendiente no cambia la respuesta automática vigente. Cuando falla la identificación de la foto, el servidor consulta las páginas del historial del canal, ordena los turnos y descarta mensajes borrados, fallidos o de otras bandejas. La revisión usa texto, referencias y metadatos de las fotos. No transcribe audios ni analiza videos.

- Si el cliente mencionó un código o una descripción compatible, la regla vuelve a comprobar los mismos términos y productos disponibles antes de preguntar por el modelo. Con varias opciones, muestra hasta tres sin atribuirles un precio.
- Si se aclaró el modelo después de la foto, puede aprobarse una sugerencia para el mismo archivo. Se compara una huella SHA-256 de los bytes. Una imagen recortada o recomprimida puede ser distinta. El parecido visual nunca confirma por sí solo un producto.
- Si la evidencia es insuficiente se propone una pregunta sobre el uso, el anuncio o la característica que distingue el modelo. Estas reglas son generales para el tipo de duda indicado y el canal mostrado.
- Si el cliente confirma una sugerencia de un único producto, el servidor comprueba la regla y vuelve a consultar el catálogo. La confirmación no crea un pedido.

El análisis completo se realiza en el servidor de la tienda. La tabla guarda el canal, el identificador del chat, una referencia derivada del mensaje, la clase de fallo y las decisiones. Puede incluir la huella de la foto y la plantilla aprobada con datos del catálogo. No guarda copias de las conversaciones ni archivos. Si una lectura automática excede el plazo, se conserva la respuesta del bot y, cuando el puente identificó una única foto, se deja un caso para volver a leer el historial. No se activa una regla con un historial incompleto.

## Instalación y pruebas

Aplicar la migración aditiva `20261216190000_super_bot_corrections` sobre la base actual con `prisma migrate deploy`, generar el cliente Prisma y compilar la web. La ruta interna usa los identificadores `imageMessageIds` que ya envía el puente. Se conserva el límite de 12 mensajes de la solicitud normal al bot. El panel obtiene el resto directamente de ChatbotX con la configuración de la bandeja.

Pruebas sin clientes ni llamadas de inferencia reales

```sh
node --import tsx --test src/lib/bot-corrections/*.test.ts src/lib/product-reference.test.ts src/lib/product-clarification.test.ts
```

La prueba `node --import tsx --test src/lib/bot-corrections/service.integration.ts` requiere PostgreSQL local desechable, el esquema actualizado y una URL de conexión en `DATABASE_URL` con host `127.0.0.1` y parámetro `schema=correction_test`. Simula ChatbotX y su almacenamiento y limpia sus propias filas al terminar.
