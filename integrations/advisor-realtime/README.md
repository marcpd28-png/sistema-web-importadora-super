# Eventos y borradores del panel de asesoras

Paquete integrado sobre la producción `QiJMhlByVuNRhGDm7RoR9`. La carpeta principal contiene cambios ajenos todavía pendientes; aplicar solo el parche sobre los hashes documentados en `source-hashes.json`.

El panel de Geydy, Kimberlin y Candy recibe notificaciones del servicio de tiempo real existente de ChatbotX. La web mantiene las credenciales en el servidor, comprueba la membresía nativa y entrega a cada asesora únicamente identificadores autorizados por su cola. Los avisos no transportan mensajes, nombres ni archivos. Una suscripción se comparte entre las pestañas del mismo miembro y se libera al cerrar la última.

Las ráfagas se agrupan y las lecturas vuelven a comprobar permisos. Si se interrumpe el transporte, regresan las consultas periódicas y hay recuperación automática. Con el transporte sano, las consultas de lista e historial pasan a ser una comprobación de recuperación cada 60 segundos. La sincronización periódica de asignaciones se conserva como respaldo.

Los borradores de texto se guardan por sesión, canal y conversación en esta pestaña, durante un máximo de ocho horas y cuarenta conversaciones. Sobreviven a una recarga y se eliminan al cerrar sesión o confirmar el envío. Los adjuntos se conservan en memoria al cambiar de cliente; no sobreviven a una recarga y no se suben antes de enviar.

## Validación

- 47 pruebas de código, incluidos reconexión real contra un servidor WebSocket local, permisos de membresía, cierre de sockets, borradores y concurrencia.
- 10 comprobaciones aisladas del stream: acceso, asignación vigente, revocación, origen, cierre y separación entre canales.
- 15 comprobaciones de navegador con clientes ficticios: texto, archivos, recarga, sesiones distintas, error de envío, ráfagas, caída y recuperación del transporte.
- Compilación y TypeScript completos en Linux local, sin compilar en el VPS que atiende clientes.
- Las comprobaciones del artefacto compilado y del transporte público se registran en el informe de publicación. Las pruebas técnicas de transporte usan una invalidación vacía dirigida al miembro: no envían texto a clientes, no modifican conversaciones ni activan el bot.

## Operación

Publicado el 4 de diciembre de 2026, 18:44 (Perú), con build `JLVCScBqMJEuFKb8rkQMJ`. Pasaron 14 comprobaciones del artefacto privado, 14 de producción local y 14 a través del dominio público, con las tres cuentas. Se verificaron 577 hashes de fuentes finales y el proceso periódico de asignación quedó en línea. El canary privado está detenido. Véase el [informe y evidencia](../../docs/operations/advisor-realtime-20261204/index.html).

La configuración privada usa `SOCIAL_INBOX_REALTIME_URL`, `SOCIAL_INBOX_REALTIME_SECRET`, `SOCIAL_INBOX_REALTIME_MEMBERS` y el `SOCIAL_INBOX_WORKSPACE_ID` existente. El mapeo se obtuvo comparando los correos exactos de las tres asesoras con sus membresías reales. No copiar estos valores a Git ni al cliente. Una cuenta sin mapeo continúa con la actualización periódica.

Se añadieron únicamente `ws` 8.23.1 y sus tipos 8.18.2. El transporte interno desactiva la compresión de WebSocket y usa ping/pong y terminación explícita para liberar conexiones rotas. No se modificaron límites de CPU ni servicios ajenos al despliegue web.

Antes de publicar, comprobar la generación, el manifiesto completo de producción y los hashes del artefacto. Usar `/home/IMPORTADORA-builds/.web-publish.lock`, conservar la compilación anterior y restaurar fuentes, dependencias añadidas, configuración y aplicación como conjunto si la verificación falla.
