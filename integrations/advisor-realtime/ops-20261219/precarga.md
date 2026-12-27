# Carga anticipada de Messenger para asesoras

El 19 de diciembre de 2026 se publicó la [versión cf14af1e2](https://github.com/marcpd28-png/sistema-web-importadora-super/commit/cf14af1e29b54bbe1f8464909b2ca5090f7f93d1) con el [despliegue de GitHub](https://github.com/marcpd28-png/sistema-web-importadora-super/actions/runs/50525467594). Se comprobó la compilación `9hYldpClxaTGAhQDtzW-g` en el servidor.

## Tiempo de espera desde la selección

Cada comparación incluye cuatro rondas de cuatro aperturas simultáneas por modalidad. Se informa el promedio por chat. La última columna indica la reducción observada en cada prueba.

| Prueba | Sin anticipación | Con anticipación | Reducción |
| --- | ---: | ---: | ---: |
| Chrome con cuatro sesiones y chats ficticios | 269 ms | 107 ms | 60 % |
| Servidor aislado con cuatro cuentas y datos reales | 214 ms | 107 ms | 50 % |
| Dominio público desde el servidor | 219 ms | 168 ms | 23 % |

En el dominio público, 11 de 16 aperturas fueron más rápidas. El promedio mejoró en tres de cuatro rondas. En la tercera, la demora media aumentó de 198 a 265 ms. La mejora global se observó con cuatro sesiones simultáneas y puede variar de una apertura a otra.

En Chrome se midió desde el clic hasta el primer cuadro del navegador con el mensaje correcto. Las cuatro sesiones usaron el componente del panel con historiales simulados y la misma demora en ambas versiones. La prueba colocó el cursor sobre cada conversación 235 ms antes del clic. Tras 85 ms, el panel pudo adelantar la lectura unos 150 ms.

La prueba aislada ejecutó los controladores anterior y nuevo con las cuatro cuentas, comprobaciones de acceso y lecturas reales de ChatbotX. En producción, el servidor consultó el dominio público alternando el orden de las dos modalidades. Las mediciones del dominio incluyen la respuesta HTTP y su lectura, sin el tiempo de pantalla ni la red de la oficina. En ambas pruebas de servidor se dieron 150 ms de ventaja a la preparación. En producción, 16 de las 16 aperturas anticipadas aprovecharon la preparación. Los resultados dependen de cuánto tiempo se anticipe el gesto, la conexión y la carga del sistema.

## Límites y comprobaciones

- La preparación se aplica a la primera página de conversaciones de Messenger del panel de asesoras. Se guarda una sola página por sesión durante un máximo de 1,5 segundos y se utiliza una vez. Se limita la frecuencia a una preparación cada 900 ms por panel.
- El navegador recibe una respuesta vacía al anticipar. El servidor verifica la sesión, la conversación y su asignación al abrir. Un mensaje nuevo o una modificación de la fila en la cola invalida el resultado anticipado.
- Las pruebas cubrieron los cambios de chat rápidos, el rechazo tras una transferencia, los borradores, el teclado, el toque y el ahorro de datos. Se ejecutaron 51 pruebas automatizadas locales. No se enviaron mensajes a clientes.
- En producción se comprobaron los cuatro flujos de avisos, los listados separados, el rechazo del acceso anónimo y los ocho intentos de preparar o leer chats de otra asesora.

## Muestras sin datos personales

Cada fila contiene los cuatro tiempos individuales de la ronda.

### Chrome con cuatro sesiones y chats ficticios

| Ronda | Sin anticipación, ms | Con anticipación, ms |
| --- | --- | --- |
| 1 | 145 · 251 · 338 · 448 | 10 · 74 · 161 · 270 |
| 2 | 250 · 192 · 193 · 210 | 88 · 34 · 34 · 52 |
| 3 | 287 · 287 · 247 · 307 | 126 · 132 · 83 · 156 |
| 4 | 190 · 267 · 404 · 295 | 29 · 101 · 241 · 126 |

### Servidor aislado con cuatro cuentas y datos reales

| Ronda | Sin anticipación, ms | Con anticipación, ms |
| --- | --- | --- |
| 1 | 237 · 193 · 238 · 245 | 271 · 197 · 157 · 250 |
| 2 | 198 · 189 · 192 · 199 | 41 · 70 · 59 · 12 |
| 3 | 145 · 172 · 157 · 180 | 193 · 94 · 166 · 167 |
| 4 | 281 · 276 · 282 · 233 | 19 · 7 · 8 · 7 |

### Dominio público desde el servidor

| Ronda | Sin anticipación, ms | Con anticipación, ms |
| --- | --- | --- |
| 1 | 257 · 296 · 344 · 279 | 167 · 184 · 186 · 197 |
| 2 | 180 · 192 · 196 · 160 | 130 · 124 · 166 · 273 |
| 3 | 199 · 212 · 204 · 176 | 250 · 270 · 269 · 269 |
| 4 | 208 · 203 · 203 · 190 | 54 · 36 · 56 · 54 |
