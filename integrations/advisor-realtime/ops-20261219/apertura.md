# Apertura de conversaciones de Messenger

El 19 de diciembre de 2026 se publicó [la versión 95a1bece8](https://github.com/marcpd28-png/sistema-web-importadora-super/commit/95a1bece8c01f624167d93347673ae7ea322fafc) en el panel de asesoras. [Verificación y despliegue](https://github.com/marcpd28-png/sistema-web-importadora-super/actions/runs/50527843090).

La [corrección d37e1c2b1](https://github.com/marcpd28-png/sistema-web-importadora-super/commit/d37e1c2b14268156efe91dc3db9ac0b78c70e354) evita volver a solicitar el historial cuando el proceso de sincronización solo ha reescrito las mismas filas. [Segunda verificación y despliegue](https://github.com/marcpd28-png/sistema-web-importadora-super/actions/runs/50529149995).

## Resultado con las cuatro cuentas conectadas

Con Chrome y las lecturas de producción, **el promedio desde el clic bajó de 197 a 61 ms** al corregir la sincronización. De las 32 aperturas, 24 tardaron 100 ms o menos. Las otras ocho tardaron entre 105 y 190 ms. Se incluyeron todas las aperturas de las dos pruebas completas de cada versión, incluso la que necesitó volver a recibir datos.

| Tiempo programado entre señalar y seleccionar | Aperturas finales | Promedio final | En 100 ms o menos |
| --- | ---: | ---: | ---: |
| 150 ms | 16 | 98 ms | 8 de 16 |
| 235 ms | 16 | 24 ms | 16 de 16 |
| Ambas condiciones | 32 | 61 ms | 24 de 32 |

Se utilizaron cuatro contextos independientes de Chrome en un equipo y cuatro sesiones temporales de las asesoras en producción. Un intermediario de prueba conectó el componente real a las lecturas del dominio público desde el servidor. Conservó los tiempos de respuesta y representó la cantidad de mensajes con texto ficticio. El contenido real de los chats quedó en el servidor. La lista y los avisos de la interfaz se simularon mientras se mantenían abiertas las cuatro conexiones reales de avisos. El cronómetro llegó al primer cuadro con el texto del chat seleccionado. Esta medición incluye el intermediario de prueba. El tiempo en los cuatro equipos de las asesoras puede variar por la red y por los archivos multimedia.

## Qué cambió

El panel anticipa hasta dos conversaciones probables, entre ellas la siguiente en la lista y las que esperan respuesta. Solo las prepara con la pestaña visible, conexión de avisos disponible y sin ahorro de datos. Al señalar la fila o enfocarla con el teclado, el servidor verifica la cuenta, la asignación y la versión. Si el historial sigue vigente, se evita volver a descargarlo. Cuando cambia, el panel puede reconstruir la página con los mensajes nuevos o modificados y el orden actual.

Cada pestaña mantiene hasta 15 primeras páginas en memoria temporal, con un máximo de dos minutos de inactividad. Se vacía al ocultar la pestaña, desconectarse de los avisos o cerrar sesión. La vía más rápida admite versiones de menos de 20 segundos sin cambios en la asignación o la fila. Los avisos de mensajes y transferencias invalidan las conversaciones afectadas. Una señal del cursor de más de 350 ms obliga a volver a comprobar la autorización al seleccionar.

## Comparación controlada en Chrome

La latencia de referencia se midió en este equipo con cinco solicitudes consecutivas al dominio público por una conexión ya abierta. La petición sin sesión fue rechazada como se esperaba. Tardó entre 227 y 253 ms. Esta referencia incluye la red y el rechazo de la petición.

Se ejecutaron cuatro sesiones simultáneas del panel con cuentas y mensajes simulados, 230 ms de latencia de red añadida y una espera programada de 150 ms entre señalar la fila y seleccionar. El cronómetro comenzó en el clic y terminó al llegar al primer cuadro con el texto correcto. Las dos versiones usaron las mismas demoras de lectura. Cada ronda recoge los tiempos de las cuatro sesiones.

| Tipo de apertura | Muestras por versión | Promedio anterior | Promedio nuevo | Reducción |
| --- | ---: | ---: | ---: | ---: |
| Chat preparado | 16 | 411 ms | 85 ms | 79 % |
| Salto a una fila sin preparar | 8 | 390 ms | 360 ms | 8 % |

Las 16 aperturas preparadas tardaron entre 74 y 92 ms. El salto a las filas 6 y 9 sin preparar tardó entre 235 y 539 ms. La espera depende del recorrido del puntero, la red y el tiempo que tarde ChatbotX en entregar los mensajes. La [prueba anterior](precarga.md) usó otra latencia y otra anticipación del clic.

### Chats preparados

| Ronda | Anterior, ms | Nueva, ms |
| --- | --- | --- |
| 1 | 291 · 393 · 481 · 595 | 92 · 88 · 89 · 91 |
| 2 | 382 · 341 · 331 · 341 | 74 · 74 · 80 · 75 |
| 3 | 427 · 427 · 389 · 447 | 88 · 88 · 88 · 88 |
| 4 | 342 · 410 · 552 · 431 | 88 · 88 · 82 · 87 |

### Chats fuera de los dos previstos

| Ronda | Anterior, ms | Nueva, ms |
| --- | --- | --- |
| 1 | 401 · 342 · 343 · 360 | 372 · 312 · 320 · 333 |
| 2 | 268 · 376 · 464 · 569 | 235 · 343 · 427 · 539 |

### Página de 50 mensajes de texto

Como prueba adicional se sustituyó la respuesta de un solo mensaje por 50 mensajes sintéticos. Con 235 ms de latencia simulada, cuatro sesiones simultáneas y la misma espera de 150 ms, el promedio bajó de 426 a 89 ms. Las 16 aperturas preparadas tardaron entre 82 y 95 ms. La prueba mide texto visible y excluye la descarga completa de fotos o documentos.

| Ronda | Anterior, ms | Nueva, ms |
| --- | --- | --- |
| 1 | 298 · 403 · 490 · 596 | 83 · 90 · 90 · 82 |
| 2 | 409 · 353 · 353 · 360 | 95 · 95 · 95 · 95 |
| 3 | 450 · 450 · 409 · 477 | 84 · 84 · 84 · 84 |
| 4 | 343 · 421 · 565 · 440 | 89 · 89 · 90 · 89 |

## Diagnóstico de la sincronización

En dos ciclos seguidos se observaron 25 de 25 filas sin cambios de contenido pero con un número de versión física diferente. La primera publicación descartaba esas páginas al comprobar su vigencia. Las dos pruebas completas de Chrome con la conexión de prueba a producción promediaron 177 y 217 ms antes del ajuste. Se excluyó una ejecución de diagnóstico en la que el medidor descartó respuestas vacías sin cabecera de tiempo.

La corrección conserva la lectura directa de la asesora asignada en la base de datos y calcula la versión a partir del contenido de la fila, incluida la fecha de asignación. En una prueba aislada con cuatro cuentas, tras esperar siete segundos cambiaron las cuatro versiones físicas y los cuatro historiales se mantuvieron vigentes. El servidor validó cada uno en 11 ms.

## Mediciones de producción

La compilación activa comprobada fue `1DTFQVTpMxJ6bBjjzfKtH`. Los once archivos de las dos entregas coincidieron con los publicados. La web devolvió HTTP 200 y los servicios de la bandeja, los avisos y la base de datos estaban operativos.

### Tiempo desde el clic en Chrome con lecturas de producción

La columna anterior corresponde a la primera publicación de hoy con preparación de dos chats. La columna nueva incluye la corrección de la sincronización. Las rondas impares utilizaron una espera de 150 ms y las pares de 235 ms entre señalar y seleccionar. La validación rápida evitó volver a descargar los mensajes en 31 de las 32 aperturas finales.

| Ronda | Anterior, ms | Nueva, ms |
| --- | --- | --- |
| 1 | 247 · 247 · 230 · 179 | 22 · 90 · 100 · 100 |
| 2 | 210 · 194 · 40 · 132 | 40 · 4 · 45 · 39 |
| 3 | 258 · 261 · 222 · 46 | 149 · 5 · 143 · 149 |
| 4 | 10 · 193 · 173 · 193 | 4 · 56 · 57 · 51 |
| 5 | 377 · 60 · 376 · 340 | 91 · 24 · 105 · 190 |
| 6 | 10 · 300 · 160 · 295 | 22 · 22 · 10 · 5 |
| 7 | 222 · 204 · 204 · 47 | 144 · 119 · 131 · 4 |
| 8 | 5 · 310 · 270 · 292 | 4 · 9 · 4 · 9 |

### Llamadas al dominio público desde el servidor

En una prueba separada, el servidor consultó la interfaz pública con cuatro sesiones simultáneas. Alternó el orden de ambas variantes en cada ronda. La versión anterior había empezado a leer 65 ms antes del clic y se midió la petición desde el clic. La versión nueva ya tenía la primera página preparada y se midió el tiempo completo de la validación. Como las operaciones empiezan en momentos distintos, las cifras describen el trabajo de red y no el tiempo visible. La preparación inicial de la nueva versión tardó 272 ms de media en segundo plano.

Las 16 validaciones respondieron sin repetir el historial y promediaron 85 ms. Se esperaron 550 ms en las rondas 1 y 3 y 6,7 segundos en las rondas 2 y 4. Las cuatro solicitudes de actualización completa confirmaron que no había cambios en los mensajes.

| Ronda | Lectura anterior, ms | Validación nueva, ms |
| --- | --- | --- |
| 1 | 104 · 134 · 144 · 151 | 36 · 39 · 29 · 30 |
| 2 | 909 · 966 · 800 · 965 | 170 · 172 · 163 · 154 |
| 3 | 665 · 665 · 665 · 664 | 57 · 48 · 45 · 57 |
| 4 | 262 · 264 · 264 · 269 | 102 · 69 · 101 · 82 |

## Seguridad y funcionamiento

Las pruebas de producción utilizaron cuatro sesiones temporales de las cuentas de asesoras. Se comprobaron los cuatro canales de avisos, la separación de las bandejas y el rechazo de ocho intentos con sesión o asignación equivocada. Fueron lecturas sin envíos de mensajes, transferencias de clientes ni cambios de cuenta.

En local pasaron las 55 pruebas automatizadas de mensajería, las comprobaciones de TypeScript y ESLint y el ensayo de asignaciones con PostgreSQL 16. El ensayo confirmó que una reescritura idéntica conserva la versión, una transferencia bloquea a la asesora anterior, el retorno a la misma cuenta exige otra lectura y un mensaje nuevo invalida la versión. En Chrome se comprobaron el teclado, la pantalla táctil, el ahorro de datos, los borradores, la salida de sesión, los cambios rápidos y el descarte de respuestas tardías.

### Archivos de la mejora

- **Panel y carga anticipada** — `SocialInbox.tsx` y `advisor-history-client.ts`.
- **Permisos, versiones y sincronización** — `api/asesor/social/[channel]/route.ts`, `advisor-history-versions.ts` y `social-advisor-queue.ts`.
- **Transferencias y avisos** — `messenger-transfer/route.ts`, `advisor-transfer-events.ts`, `inbox-realtime-client.ts` y `social-inbox-event-stream.ts`.
- **Pruebas** — `inbox-performance.test.ts` y `test-social-advisor-queue.ts`.
