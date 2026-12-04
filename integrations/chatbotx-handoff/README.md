# ChatbotX: pausa y asignación humana

Paquete probado para el ChatbotX autohospedado de Importaciones Super. El puente conserva la asignación humana, persiste las derivaciones y etiqueta cada envío con la revisión de la conversación. El worker valida esa revisión bajo bloqueo de fila antes de entregar al proveedor.

Una pausa confirmada bloquea mensajes pendientes; no retira mensajes que el proveedor ya aceptó. El bloqueo puede hacer que la pausa espere un envío en curso. Los mensajes manuales no usan el token reservado de automatización.

## Archivos y compatibilidad

- `bridge.py`, `atomic_control.py`, `requirements.txt`: puente Messenger y asignación transaccional.
- `automation-control.sql`: triggers de revisión y función de asignación con permisos del invocador.
- `automation-send-guard.mjs`: guardia de entrega.
- `send-message-ZbKcjMfK.mjs`: módulo compilado del worker existente con la guardia integrada. Es un parche específico de esta versión; no sustituir otra versión sin revisar sus imports y contrato.
- `handoff.env.example`: variables de despliegue sin credenciales.

Bases verificadas (SHA-256): puente `44cbf08b1b97b78dd66817913e4fb1ffdc661780e6c0d265f75ae110d9406629`; módulo worker `a6c63f33549fe8082365ae67349023de0bdec662ae128f2f5de40f8da03f514e`.

## Pruebas

Ejecutar `python test_handoff.py` (33 casos) y `python test_legacy_regression.py` (8). Para las 20 pruebas de PostgreSQL: `npm ci`, configurar `CHATBOTX_TEST_DATABASE_URL` hacia una base de prueba y ejecutar `npm run test:postgres`. Crea y elimina un esquema aislado; requiere permisos para crear esquemas. Sustituye la entrega al proveedor por un simulador, incluyendo la función real del módulo compilado.

También se verificó el adaptador Python en 3 casos contra PostgreSQL real: 64 casos únicos. Las repeticiones dentro de contenedores Linux no se cuentan como casos adicionales. No se contactó a clientes en estas pruebas.

## Publicación coordinada

1. Verificar hashes y versiones activas, respaldar Compose, imágenes, estado SQLite y base PostgreSQL en una ruta privada del VPS.
2. Detener el puente y comprobar que no quedan envíos antiguos pendientes; no cancelar mensajes manuales.
3. Aplicar `automation-control.sql` en una transacción. Crear una credencial privada con lectura de Conversation, WorkspaceMember, InboxTeam e InboxTeamMember; escritura únicamente en columnas de asignación y updatedAt; ejecución de la función. No guardar la credencial en Git.
4. Actualizar worker y puente como conjunto, conservando redes, volúmenes y configuración existentes. Configurar el equipo, espacio y DSN privado.
5. Probar salud, privilegios, pausa y asignación con registros aislados, sin entrega a clientes. Verificar versión efectiva.

Para revertir: detener el puente, restaurar las imágenes y configuración anteriores y aplicar `rollback-automation-control.sql`. No restaurar una copia completa de la base sobre mensajes nuevos. Los miembros del equipo no se eliminan al revertir el código.

## Asesoras

Geydy, Kimberlin y Candy están registradas como miembros agentes del equipo Ventas y soporte. Esta vinculación permite asignación; no implementa inicio de sesión único ni copia sus contraseñas de la tienda.
