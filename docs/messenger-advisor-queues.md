# Cola de Messenger para asesoras

Los chats creados desde la activacion de la cola se asignan una sola vez por
rotacion: Candy, Kimberlin y Geydy, seguidas de los demas usuarios con rol ASESOR
en orden de creacion. Los nuevos asesores se incorporan automaticamente. Los
chats anteriores a `SocialAdvisorQueueState.startedAt` quedan fuera del reparto.
La asignacion se conserva entre sincronizaciones y se comprueba al leer,
responder, subir archivos y descargar adjuntos. El administrador conserva acceso
a todas las conversaciones.

La lista de asesoras se sirve desde PostgreSQL local. Un proceso consulta la
actividad de ChatbotX cada cinco segundos, con solapamiento de dos minutos y
asignacion transaccional. La interfaz conserva una cache limitada de mensajes,
carga el estado de conexion por separado y presenta errores legibles cuando un
proxy devuelve HTML en lugar de JSON. En movil, mantiene estable el espacio
inferior mientras cambia el foco para que el toque en Enviar llegue al boton.

## Instalacion

Esta entrega parte del commit de produccion `1b42b3b8`, que ya contiene los
accesos y las paginas de asesoras. No debe copiarse sobre una version anterior
que no tenga el rol ASESOR.

1. Aplicar `npx prisma migrate deploy` y generar Prisma con
   `npx prisma generate`. La migracion inicializa el corte temporal una sola vez;
   no reiniciar ni borrar esa fila durante despliegues posteriores.
2. Compilar y publicar la aplicacion con el procedimiento habitual. La opcion
   `experimental.cpus: 1` limita la concurrencia de compilacion en el VPS.
3. Desde el directorio de la aplicacion, iniciar el proceso de cola si no existe:

   ```sh
   pm2 start scripts/social-advisor-queue-worker.ts --name importadora-messenger-queue --interpreter node --node-args="--max-old-space-size=256 --env-file=.env --import tsx"
   pm2 save
   ```

   Si ya existe, conservarlo o reiniciarlo cuando cambie su codigo. No crear
   procesos duplicados. Usa las variables DATABASE_URL, SOCIAL_INBOX_API_URL y
   SOCIAL_INBOX_API_TOKEN de la configuracion existente, sin incluir secretos en Git.

## Indice de ChatbotX

El indice de `integrations/social/chatbotx-inbox-activity-index.sql` pertenece a
la base de datos de ChatbotX, no a la base Prisma de la tienda. Ejecutarlo con
psql, fuera de una transaccion, durante la instalacion inicial. Evita ordenar
todas las conversaciones y sus relaciones antes de limitar la pagina.

Verificar `pg_index.indisvalid` y el plan de la consulta tras crearlo. Si una
creacion concurrente anterior fallo y dejo un indice invalido con ese nombre,
revisarlo y retirarlo antes de repetir: `IF NOT EXISTS` no repara indices invalidos.

## Validacion de esta entrega

- Compilacion Next.js y revision TypeScript completas en el VPS.
- `node --env-file=.env --import tsx scripts/test-social-advisor-queue.ts`:
  reparto concurrente 4/3/3, duplicados, incorporacion de otro asesor, exclusion
  del historial, propiedad de chats y respuestas HTML/JSON. Usar una base de
  pruebas: el script crea y elimina un esquema temporal y necesita esos permisos.
- Tres cuentas verificadas en la web publicada: lista asignada y lectura real.
- Interfaz tactil emulada a 320x720, 390x500, 844x390 y 390x844: sin
  desbordamiento ni errores JavaScript; envio interceptado, payload valido y
  cuadro de escritura vaciado. No se enviaron mensajes de prueba a clientes ni
  se verifico entrega real por Facebook.

La publicacion movil validada corresponde al build `4b2bcOPyjx9zWHvF76FBc`.
