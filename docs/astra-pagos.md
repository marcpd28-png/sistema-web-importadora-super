# Ventas de Astra

## Comprobantes y alertas de reutilización

Una foto de chat se guarda como candidata privada mientras se analiza. Si es ajena al pago queda en el chat. El aviso explícito del cliente sigue visible para revisión incluso si no hay comprobante legible. Los adjuntos observados no entran al saldo automático ni reabren por sí solos un aviso archivado.

El proceso de Astra lee con Tesseract en español y, para archivos con indicios de pago, envía la imagen reencodificada al modelo visual de OpenAI configurado para Astra con `store: false`. La imagen puede incluir datos personales. No se adjunta el resto del chat ni el pedido. No se guardan por separado los tres dígitos de seguridad, el texto del OCR ni la respuesta completa del modelo. `ASTRA_RECEIPT_VISION=0` desactiva esta llamada. Si el proveedor no está disponible, una lectura OCR completa queda para revisión.

Para proponer el medio se exigen dos lecturas coincidentes, contraste visual del estado, destinatario ORIGINAL J.J. S.A.C., monto en soles, medio, operación, fecha y hora de Lima, bancos rotulados y código de seguridad para Yape. Se admiten cinco minutos de diferencia de reloj y la precisión al minuto de la captura. Un PDF de varias páginas requiere revisión manual. Una fecha ausente, una cuenta enmascarada que impida verificar al beneficiario o una diferencia requieren cotejar el movimiento en la app receptora.

La operación normalizada se compara con cobros registrados y lecturas previas. Las huellas de archivo e imagen sin márgenes se generan para nuevos candidatos. Un recorte profundo o una edición pueden cambiar la huella. Reenviar la misma operación al mismo pedido no aumenta el total. Ante una alerta, revisar la cuenta receptora sin asumir fraude ni pedir un segundo pago. La confirmación sigue siendo bancaria o del personal autorizado.

## Pedidos desde Messenger y WhatsApp

La bandeja **Ventas y Marketing → Canal de ventas** permite filtrar por canal y periodo. Cada fila enlaza al chat y al pedido. En **Abonos por verificar** se pueden abrir las imágenes y los PDF recibidos a través del acceso privado de la bandeja. La disponibilidad del archivo depende del mensaje de origen. Si se elimina o vence, se debe solicitar otra copia. Los archivos recibidos sin un pedido único se muestran por separado. El equipo debe comprobar que el adjunto es realmente un comprobante y cotejar el movimiento en la aplicación receptora.

El cliente puede pedir por nombre, código o selección de opciones. Por ejemplo, «Quiero dos ventiladores de pared», «el primero», «recojo» y «confirmo mi pedido». Puede agregar otro artículo antes de confirmar con «Agrega» y el producto. Se calcula el importe con el precio de caja, unidad o mayorista que corresponde a la cantidad. Cada resumen admite hasta cinco líneas. El envío sigue siendo estimado.

El proceso de Astra verifica la conversación, el último mensaje y la disponibilidad antes de enviar la ficha. Las ventas directas usan los controles independientes MESSENGER_VENTAS y WHATSAPP_VENTAS de scripts/astra-verified-channels.mjs. Se activan solo para mensajes nuevos. WhatsApp conserva el modo de borrador para respuestas generales. Una asignación o toma manual detiene las respuestas de venta. El personal puede seguir recibiendo avisos aunque ya esté atendiendo el chat. Los envíos con resultado incierto se revisan en el chat antes de cualquier reenvío.

La cifra de ventas cobradas cambia al confirmar el importe y la operación. Si la solicitud se cancela, queda fuera de ese conteo. Se intenta notificar el resultado por el canal de origen mientras la conversación siga disponible para Astra.

## Ficha privada de pago

Al pulsar **Enviar pedido y ver QR** en el catálogo, el chat web recibe la imagen original de la tienda una sola vez por pedido validado. Si ya había un pedido pendiente en ese chat, «Confirmo mi pedido» permite recuperarla en las primeras 24 horas. Con varios pedidos se necesita el número exacto. Se respetan la pausa de Astra, las asignaciones a personal y los permisos del canal para imágenes.

El cliente puede ampliar o guardar la imagen y pulsar **Ya pagué**. El aviso identifica el pedido y lo coloca en **Abonos por verificar**. Tras el aviso, el pago o la cancelación, la tienda deja de entregar la imagen para ese pedido. Esto no borra las copias que el cliente ya guardó. En recojo se muestra el total. Para envíos se pide esperar el costo final porque el flete del carrito es estimado.

El archivo de producción se conserva fuera del sitio público en `/home/IMPORTADORA-shared/astra-payments/<SHA256>.jpeg` y el proceso de la tienda debe tener permiso de lectura. El servidor valida el tamaño y la huella de la imagen aprobada. Para renovarla, verificar el nuevo QR y sus datos con la tienda, instalar el archivo privado y actualizar las comprobaciones en `astra-payment-sheet.ts`. No se guardan datos de cuenta en el código. La prueba de integración requiere una base PostgreSQL local aislada con esquema `astra_sheet_test`, `WEB_CHAT_TEST=1` y `ASTRA_TEST_SHEET_DIR` apuntando a una carpeta privada con el JPEG.

## Uso en tienda

Un carrito enviado en el chat del catálogo genera un pedido pendiente y conserva el código del chat y el número de solicitud. La tienda vuelve a calcular productos, cantidades y precios. El envío es estimado. Crear el pedido no reserva mercancía, cobra dinero ni modifica el stock. El seguimiento empieza con los nuevos envíos. Las cotizaciones y los pedidos antiguos sin vínculo quedan fuera.

1. En **Mensajes → Astra → Ventas**, abre el pedido o busca el código del chat. El periodo se calcula en hora de Lima, por fecha de abono para cierres y de creación para pendientes.
2. En **Ventas y Marketing → Abonos por verificar**, un administrador puede ver los avisos de pago del chat web en orden de llegada. Un «ya pagué» requiere un solo pedido en la conversación en las últimas 24 horas. Con varios pedidos se pide el código exacto, por ejemplo «Ya pagué P-0123456789». Solo se busca dentro del mismo chat. Los mensajes repetidos conservan un único aviso. Los pedidos sin aviso siguen en **Órdenes / Pagos → Pendientes**.
3. Abre la conversación vinculada y verifica el movimiento en la app de la cuenta que recibió el dinero. El medio indicado por el cliente es orientativo. Un mensaje, un código corto, una captura o la coincidencia del importe por sí solos son insuficientes. Si hay dudas, pagos parciales o diferencias de envío, deja el pedido pendiente.
4. En **Órdenes / Pagos**, indica el medio verificado, importe exacto en soles y operación completa del movimiento recibido. La referencia admite entre 6 y 64 caracteres alfanuméricos y guiones, con al menos un dígito y seis caracteres sin guiones. Al marcar el pago se actualiza el chat web y queda registrada la persona que revisó el abono. La cancelación quita el cierre del contador y conserva la operación. Cualquier devolución se gestiona aparte.

El seguimiento identifica una respuesta comercial de Astra en el chat web durante las últimas 24 horas, desde el pedido anterior, o un enlace de catálogo enviado por Astra en Messenger. La referencia de Messenger dura 24 horas, se usa una vez y no da acceso a la conversación. Identifica el enlace de origen, sin verificar la identidad del comprador. Si se pierde al cambiar de navegador o se reenvía, la atribución puede ser incompleta. El estado de pago se comunica dentro del chat web del pedido.

**Astra sola** exige abono automático confirmado y atención de Astra sin participación detectada del equipo. **Astra con abono revisado** distingue la verificación manual. La asignación o intervención de una asesora se registra aparte. Una compra sin oferta ni referencia se considera directa. Un historial de Messenger incompleto impide atribuir un cierre autónomo.

## Acceso directo desde el banco

Si los ingresos solo se ven en el teléfono, deja la revisión manual. La imagen para cobrar, el QR estático, el mensaje del pagador y las alertas reenviadas del teléfono no demuestran al servidor que se liquidó una operación concreta. Tampoco se deben compartir las claves de la banca móvil.

Consulta al banco receptor desde su canal de atención para empresas. Texto sugerido para solicitar la información, sin enviar datos de la cuenta por canales públicos.

> Recibimos abonos directos por Yape y Plin. Queremos conciliar ventas desde nuestro sistema sin pasarela. ¿Ofrecen una API de solo lectura o avisos autenticados de abonos para nuestra cuenta? ¿Incluyen los ingresos de ambas billeteras, el identificador único de operación, la cuenta receptora, el importe, la moneda, la fecha y el estado definitivo? ¿Cómo podemos asociar una referencia por pedido, mediante QR dinámico o código de cobranza? Solicitamos el formato de integración, entorno de pruebas, tarifas, requisitos y procedimiento para gestionar anulaciones.

Confirma que el producto bancario cubre la modalidad contratada y que devuelve el identificador creado para el pedido. Si solo ofrece importes y horas, mantén la conciliación manual. Antes de activar, prueba dos pedidos del mismo importe y la entrega duplicada del mismo aviso en un entorno aislado.

## Integración opcional con la cuenta receptora

El receptor privado de eventos permanece desactivado sin configuración. Es un contrato propio de la tienda. Requiere un servicio de confianza con acceso autorizado a movimientos ya liquidados que pueda identificar sin ambigüedad el pedido y la operación de la cuenta receptora. La instalación por sí sola no conecta las aplicaciones de Yape o Plin.

- Para un único servicio autorizado a conciliar todos los medios en la misma cuenta, configurar solo en servidores de confianza `ASTRA_CREDIT_ACCOUNT` con un alias de la cuenta y `ASTRA_CREDIT_WEBHOOK_SECRET` con 32 bytes aleatorios en hexadecimal. Mantenerlos fuera de clientes, chats, registros públicos y modelos.
- Para separar medios, usar `ASTRA_CREDIT_YAPE_ACCOUNT` y `ASTRA_CREDIT_YAPE_WEBHOOK_SECRET` para Yape, y `ASTRA_CREDIT_PLIN_ACCOUNT` y `ASTRA_CREDIT_PLIN_WEBHOOK_SECRET` para Plin. Si también hay transferencias usar `ASTRA_CREDIT_TRANSFERENCIA_ACCOUNT` y `ASTRA_CREDIT_TRANSFERENCIA_WEBHOOK_SECRET`. Cada medio requiere una clave propia. En cuanto se especifica algún valor de un medio, se ignora la clave común. Los medios incompletos permanecen manuales. Si se repite una clave entre medios configurados, se desactiva la recepción automática. El panel muestra la configuración del receptor. Solo se prueba la conexión real con un abono originado por el banco.
- Enviar `POST /api/integrations/astra-credit` por HTTPS, sin Origin, con Content-Type application/json y Content-Length de 1 a 4096 bytes. En `x-credit-time` enviar segundos Unix actuales, con tolerancia de cinco minutos. En `x-credit-signature` enviar en hexadecimal minúsculo el HMAC-SHA256 con la clave decodificada sobre el tiempo en ASCII, un punto y los bytes UTF-8 exactos del cuerpo.
- Ejemplo ficticio. El importe está en céntimos. Los medios admitidos son YAPE, PLIN y TRANSFERENCIA. El evento debe contener el identificador único y estable del movimiento, el número del pedido, el momento real del ingreso y la cuenta configurada.

```json
{"receipt":"P-0123456789","method":"PLIN","reference":"DEMO123456","amountCents":12500,"currency":"PEN","status":"SETTLED","direction":"CREDIT","account":"tienda-pruebas","settledAt":"2026-12-20T10:15:00-05:00"}
```

Una respuesta 200 distingue `applied` de `duplicate`. Ante 409 revisar la conciliación, sin reasignar automáticamente el abono. Un 404 indica integración desactivada, 400 o 401 indica formato o autenticación inválidos, y 503 admite reintento con la misma operación y firma actualizada. Las pruebas de integración en `src/lib/astra-sale.integration.test.ts` requieren PostgreSQL local aislado y datos ficticios.
