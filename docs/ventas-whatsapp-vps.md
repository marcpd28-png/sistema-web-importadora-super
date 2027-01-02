# Envío de ventas al grupo desde el VPS

En **Canal de ventas → WhatsApp automático**, el administrador que vincula la cuenta pulsa **Mostrar QR y activar la prueba**. En el teléfono que pertenece al grupo debe abrir **Dispositivos vinculados → Vincular un dispositivo**. Nunca se debe compartir el QR. La cuenta queda vinculada como dispositivo en el VPS, incluso al cerrar Chrome. Es una conexión no oficial mediante Baileys y WhatsApp puede limitarla o solicitar otra vinculación.

Se requiere un único grupo con el nombre exacto 💲*Ventas* tienda virtual 🦁 en la cuenta vinculada. A partir de esa primera coincidencia se exigen el mismo identificador, nombre y cuenta. Se realiza una prueba al grupo con dos archivos de ejemplo que no crean ventas, abonos ni documentos del ERP. La prueba utiliza el mismo mecanismo de entrega que los pedidos. Solo se activa el envío tras los dos acuses de WhatsApp. Un acuse no garantiza lectura.

## Operación

- Cada 15 segundos se consultan las ventas del canal de Super confirmadas por personal o banco después de la activación. Los abonos por verificar, pedidos anteriores y ventas exclusivamente en el ERP quedan fuera. La consulta también recoge pagos durante desconexiones. Al reanudar se procesan los pendientes.
- Se comprueba la misma venta antes y después de descargar la cotización y el comprobante. Si falta un archivo o un dato requerido se reintenta la preparación hasta nueve veces y se pasa a revisión. La ficha incluye datos de contacto, despacho y operación de pago. Revisar quién pertenece al grupo.
- Si hay duda tras iniciar un envío se retiene para revisión, sin reenvío automático. Verificar el historial antes de enviar manualmente. No usar la extensión manual para un pedido que sigue en cola. El panel permite pausar y reanudar. Una operación ya iniciada puede haber llegado al grupo.
- Un resultado incierto en la prueba bloquea las ventas automáticas. Si cambia el identificador o la cuenta, detener los envíos y verificar el destino. No borrar la base para resolverlo.

## Servicios

`super-ventas-wa.service` se ejecuta con usuario aislado, sin el .env de la tienda. La conexión y el registro de envíos persisten en SQLite dentro de su StateDirectory. La única interfaz local es /run/super-ventas-wa/bridge.sock, privada. La sesión solo se debe revocar desde los dispositivos vinculados del teléfono. No publicar el directorio de estado, archivos de sesión o registros con datos de compradores.

`super-ventas-feed.service` ejecuta el lector en el release activo, con cola en /var/lib/super-ventas-feed. No modifica el estado de los pagos. No se necesitan migraciones de PostgreSQL. Verificar con `systemctl is-active super-ventas-wa super-ventas-feed` y desde el panel. El despliegue reinstala el lector y conserva el conector cuando sigue en la misma versión. Para retirar la automatización, pausar, comprobar el grupo y detener ambos servicios con `systemctl disable --now super-ventas-feed super-ventas-wa`. Retirar el paso de despliegue correspondiente antes de otra publicación. Conservar los registros de envíos.
