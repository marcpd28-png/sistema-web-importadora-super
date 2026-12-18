# Fotos, conversaciones largas y horas de mayor demanda

17 de diciembre de 2026 · Panel de asesoras y centro de mensajes de administración

## Qué cambia para el equipo

- **Fotos.** Se reserva espacio para cada foto y se solicitan las miniaturas al acercarse a la zona visible. WhatsApp aprovecha el mismo servicio de miniaturas privadas que Messenger. Para ampliar, tocar la imagen. Si el servicio se satura o no puede preparar una vista previa, aparece **Ver imagen original**. La apertura del original es manual y su disponibilidad depende del proveedor.
- **Conversaciones largas.** La bandeja dibuja hasta 120 mensajes a la vez. Las páginas anteriores siguen disponibles al desplazarse o pulsar **Ver mensajes anteriores**. El botón **Ir al último** permite regresar al final cuando hay más de 120 mensajes cargados. Las búsquedas del navegador se limitan al contenido que está dibujado. La ventana limita el trabajo de pantalla y conserva en memoria el historial ya solicitado mientras se lee el chat.
- **Horas punta.** En WhatsApp y chat web, si la página reciente sigue igual, el servidor evita enviar los mensajes de nuevo y repetir el recuento. Revisa también ediciones y estados de entrega. Cada minuto se vuelve a pedir la página completa para actualizar el total. Las comprobaciones periódicas se distribuyen en el tiempo y esperan más después de errores. En Messenger y TikTok se agrupan avisos consecutivos para iniciar como máximo una actualización por segundo a partir de esos avisos.

## Qué se comprobó en local

| Prueba con datos ficticios | Resultado |
| --- | --- |
| Fotos en Chrome a 390 px de ancho | 3 miniaturas solicitadas para 60 fotos en WhatsApp y 4 para 50 en Messenger. Sin descargas automáticas del original privado. Al ampliar en WhatsApp se solicitó un original. |
| Foto de prueba de 1.800 × 1.200 píxeles | De 2.194.963 bytes a 99.512 bytes al generar la miniatura. Esta reducción del 95 % corresponde a una sola imagen sintética. |
| Fotografía saliente de WhatsApp servida por la ruta de datos | Miniatura WebP de 640 px. Respuesta 304 al validar la copia autorizada y 404 para otra asesora con el mismo identificador de caché. |
| Historial de WhatsApp en Chrome | 2.040 mensajes distintos, 33 páginas anteriores, máximo de 120 mensajes montados, recorrido en ambos sentidos hasta los extremos. Variación máxima de posición observada de 2,5 píxeles al cargar páginas en escritorio. |
| Historial de Messenger en móvil | 200 fotos en cuatro páginas simuladas. Se alcanzaron la primera y la última, con 120 mensajes montados como máximo. |
| 45 avisos en una ráfaga de aproximadamente 1,8 s en Messenger | 3 actualizaciones de historial. La prueba de un aviso durante la apertura lenta mantuvo una sola consulta simultánea y conservó el acceso a las páginas anteriores. |
| 24 consultas de historial de WhatsApp en tres tandas de ocho solicitudes en paralelo | En el mismo entorno, 730.008 bytes de cuerpo sin validación y 0 bytes con la versión vigente. Se mantienen las solicitudes y las cabeceras. Tras cambiar un estado llegó una página actualizada, y otra asesora recibió 404. |
| Historial web y toma de conversación | Se comprobaron la bandeja compartida, la asignación, el bloqueo de respuesta antes de tomar el chat, el aislamiento de otra asesora, la transferencia y la devolución al bot. |
| Pruebas automatizadas | 138 aprobadas de la suite combinada más una prueba de integración de chat web. TypeScript pasó. ESLint detectó un aviso en la vista ampliada por el uso de una imagen HTML directa. |

Las pruebas de carga utilizaron datos sintéticos, Next.js local y PostgreSQL en memoria. Las tandas simularon solicitudes concurrentes a una conversación sin cambios. No miden la capacidad máxima del servidor ni el tiempo de espera de los teléfonos en la red de las asesoras. No hubo pruebas masivas en producción ni se enviaron mensajes a clientes.

## Cambios en el servidor

La consulta de la lista podía solicitar todas las filas de mensajes de la página de conversaciones y quedarse con un solo mensaje por chat en memoria. Se verificó el SQL generado y se sustituyó esa lectura por una consulta que limita cada conversación a una fila desde PostgreSQL. Se usa el índice existente de conversación, fecha e identificador. En WhatsApp, la vigencia de las respuestas sigue basándose en la última entrada del cliente. La lectura del historial valida sesión y asignación antes de comparar la versión. Las autorizaciones de fotos se vuelven a verificar al finalizar la preparación de la miniatura.

La [entrega en GitHub Actions](https://github.com/marcpd28-png/sistema-web-importadora-super/actions/runs/50164484442) integra los cambios sobre `d8d18a351`. La versión `32b8b8588` no requiere migraciones nuevas. Las reglas del bot y la configuración de envío quedan fuera de este cambio.

## Verificación en producción

La instalación terminó el 17 de diciembre de 2026 a las 16:48 de Lima. La compilación activa fue `ZhuPoe5j_YqnoCerz_fAf`. Los 19 archivos de código y pruebas coincidieron con la versión publicada. El flujo de GitHub se ejecuta fuera del servidor. El inicio de sesión y los cuatro archivos públicos verificados respondieron correctamente. Seis páginas protegidas redirigieron al inicio de sesión y las siete rutas de datos consultadas rechazaron el acceso sin sesión, incluidas las vistas previas privadas.

En tres historiales web, la vista previa coincidió con el último mensaje y la segunda lectura sin cambios devolvió 204 con cero bytes de cuerpo en los tres casos. La suma de las primeras páginas fue de 18.559 bytes. Se comprobó el servicio desde el servidor, sin iniciar sesión en nombre de una asesora. La comprobación de WhatsApp se hizo con datos ficticios porque en la consulta agregada de producción aún no había chats en ese canal.

En tres lecturas de Messenger, el listado por asesora tardó entre 4 y 5 ms. La consulta del historial con las dos comprobaciones de acceso tardó 177, 199 y 831 ms en el servidor. Eran chats cortos. La variabilidad de ese tramo merece seguimiento, incluso cuando hay pocos mensajes. Estas mediciones excluyen la red del teléfono, la descarga de fotos y el tiempo hasta ver la conversación en pantalla.

## Seguimiento recomendado

Medir en la hora de mayor demanda el tiempo desde que se toca una conversación hasta que aparece el primer mensaje y hasta que se ve la primera foto. Separar por canal y dispositivo, comparar mediana y percentil 95 y registrar errores de miniaturas sin guardar mensajes, nombres, fotos ni identificadores de clientes. Revisar el crecimiento del almacenamiento, que estaba cerca del 90 % durante las compilaciones.
