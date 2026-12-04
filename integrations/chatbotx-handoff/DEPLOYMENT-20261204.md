# Despliegue del 4 de diciembre de 2026

Código: `78f184b0a8f0764330ce4665b22349b7d482d52d`.

- Worker: `chatbotx-worker:pause-review-20261204`, imagen `sha256:7af264b5a57cd73bde8d61c262081a795fec0e340567938864bcdb62f3e2c694`.
- Puente: `chatbotx-bridge:pause-review-20261204`, imagen `sha256:23c65a114199b8ccbb1a226d9095af8f66e3d7aaabae2e0099ecfbb80b68ece7`.
- Configuración persistida en `/opt/chatbotx/compose.override.yaml`.
- Conexión privada en `/opt/chatbotx/.handoff-control.env`, modo 0600, fuera de Git.
- Respaldo privado de PostgreSQL, SQLite, Compose y versiones anteriores en `/opt/chatbotx/backups/handoff-20261204`.

La migración de revisión y asignación se aplicó en una transacción. La cuenta PostgreSQL del puente puede leer los datos necesarios y actualizar las columnas de asignación; no puede borrar conversaciones ni cambiar `botEnabled`. Se comprobó la conexión con esa cuenta dentro del contenedor desplegado.

Se conservaron `native-helpers.mjs` y `recent-sync.mjs`, presentes en el worker anterior pero ausentes de su imagen base. La imagen de reversión `chatbotx-worker:before-handoff-runtime-20261204` conserva el estado anterior completo; es un respaldo privado del VPS y no debe publicarse en un registro de imágenes.

La cola de integración estaba vacía antes del reemplazo. El puente se detuvo durante la actualización coordinada. Una prueba transaccional sobre una conversación sintética verificó la asignación al equipo, la conservación de esa asignación y el aumento de revisión al pausar y reactivar; se ejecutó ROLLBACK y se confirmó que el registro no quedó guardado. También se importó la guardia instalada dentro del worker activo, usando su conexión real: rechazó una conversación inexistente sin invocar al proveedor.

El endpoint de salud del puente desplegado respondió `ok: true, enabled: true`. Debido a retrasos de planificación observados también antes del despliegue, el tiempo límite del monitor se amplió de 5 a 20 segundos (petición HTTP de 15 segundos). Esto no resuelve la presión de recursos del servidor: durante la revisión el disco estaba al 99 % y la carga era elevada. No se eliminaron datos ni se detuvieron aplicaciones ajenas para liberar recursos.

Las pruebas no enviaron mensajes a clientes. Las identidades de las asesoras siguen vinculadas para asignación; este despliegue no activa inicio de sesión único ni cambia sus contraseñas.
