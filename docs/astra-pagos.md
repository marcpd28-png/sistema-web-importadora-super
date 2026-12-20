# Ventas de Astra

## Uso en tienda

Un carrito enviado en el chat del catálogo genera un pedido pendiente y conserva el código del chat y el número de solicitud. La tienda vuelve a calcular productos, cantidades y precios. El envío es estimado. Crear el pedido no reserva mercancía, cobra dinero ni modifica el stock. El seguimiento empieza con los nuevos envíos. Las cotizaciones y los pedidos antiguos sin vínculo quedan fuera.

1. En **Mensajes → Astra → Ventas**, abre el pedido o busca el código del chat. El periodo se calcula en hora de Lima, por fecha de abono para cierres y de creación para pendientes.
2. Para Yape o Plin directos, revisa en la cuenta receptora el ingreso y su correspondencia con el pedido. Un mensaje, un código corto, una captura o la coincidencia del importe por sí solos son insuficientes. Si hay dudas, pagos parciales o diferencias de envío, deja el pedido pendiente.
3. En **Pedidos y pagos**, indica medio, importe exacto en soles y operación completa del movimiento recibido. La referencia admite entre 6 y 64 caracteres alfanuméricos y guiones, con al menos un dígito y seis caracteres sin guiones. Al marcar el pago se actualiza el chat web y queda registrada la persona que revisó el abono. La cancelación quita el cierre del contador y conserva la operación. Cualquier devolución se gestiona aparte.

El seguimiento identifica una respuesta comercial de Astra en el chat web durante las últimas 24 horas, desde el pedido anterior, o un enlace de catálogo enviado por Astra en Messenger. La referencia de Messenger dura 24 horas, se usa una vez y no da acceso a la conversación. Identifica el enlace de origen, sin verificar la identidad del comprador. Si se pierde al cambiar de navegador o se reenvía, la atribución puede ser incompleta. El estado de pago se comunica dentro del chat web del pedido.

**Astra sola** exige abono automático confirmado y atención de Astra sin participación detectada del equipo. **Astra con abono revisado** distingue la verificación manual. La asignación o intervención de una asesora se registra aparte. Una compra sin oferta ni referencia se considera directa. Un historial de Messenger incompleto impide atribuir un cierre autónomo.

## Integración opcional con la cuenta receptora

El receptor privado de eventos permanece desactivado sin configuración. Es un contrato propio de la tienda. Requiere un servicio de confianza con acceso autorizado a movimientos ya liquidados que pueda identificar sin ambigüedad el pedido y la operación de la cuenta receptora. La instalación por sí sola no conecta las aplicaciones de Yape o Plin.

- Configurar solo en servidores de confianza `ASTRA_CREDIT_ACCOUNT` con un alias de la cuenta y `ASTRA_CREDIT_WEBHOOK_SECRET` con 32 bytes aleatorios en hexadecimal. Mantenerlos fuera de clientes, chats, registros públicos y modelos.
- Enviar `POST /api/integrations/astra-credit` por HTTPS, sin Origin, con Content-Type application/json y Content-Length de 1 a 4096 bytes. En `x-credit-time` enviar segundos Unix actuales, con tolerancia de cinco minutos. En `x-credit-signature` enviar en hexadecimal minúsculo el HMAC-SHA256 con la clave decodificada sobre el tiempo en ASCII, un punto y los bytes UTF-8 exactos del cuerpo.
- Ejemplo ficticio. El importe está en céntimos. Los medios admitidos son YAPE, PLIN y TRANSFERENCIA. El evento debe contener el identificador único y estable del movimiento, el número del pedido, el momento real del ingreso y la cuenta configurada.

```json
{"receipt":"P-0123456789","method":"PLIN","reference":"DEMO123456","amountCents":12500,"currency":"PEN","status":"SETTLED","direction":"CREDIT","account":"tienda-pruebas","settledAt":"2026-12-20T10:15:00-05:00"}
```

Una respuesta 200 distingue `applied` de `duplicate`. Ante 409 revisar la conciliación, sin reasignar automáticamente el abono. Un 404 indica integración desactivada, 400 o 401 indica formato o autenticación inválidos, y 503 admite reintento con la misma operación y firma actualizada. Las pruebas de integración en `src/lib/astra-sale.integration.test.ts` requieren PostgreSQL local aislado y datos ficticios.
