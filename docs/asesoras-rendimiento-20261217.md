# Panel de asesoras y propuestas para Super Bot

17 de diciembre de 2026 · Publicado a las 16:19 de Lima · Versión verificada `75892c441`

## Orden recomendado

1. **Aislamiento de conversaciones corregido.** En la bandeja general, una lectura atrasada podía mostrar mensajes del cliente anterior dentro del chat nuevo. Se reprodujo con datos ficticios. La prueba demuestra un fallo de visualización. No demuestra que se haya enviado información a otro cliente.
2. **Consultas superpuestas corregidas.** Telegram repetía consultas cuando el historial superaba los cinco segundos. En Messenger, un aviso durante la apertura podía invalidar la primera página y perder la opción de ver mensajes anteriores.
3. **Medir la espera en el dispositivo.** Conviene separar la demora del proveedor, el tiempo de red y el dibujo del historial. Comparar el tiempo desde el clic hasta el primer mensaje visible en teléfonos y computadoras, con y sin fotos, y entre chats nuevos y ya visitados. Registrar la mediana y el percentil 95 por canal, sin texto ni identificadores de clientes.
4. **Probar las mejoras del bot con supervisión.** Empezar por una consulta frecuente y fácil de verificar, como pedir destino para cotizar un envío. Revisar propuestas repetidas antes de ampliar las reglas. Para precios y disponibilidad, usar los campos del catálogo y mantener el control humano sobre excepciones.

## Qué se midió

Durante el diagnóstico inicial, la compilación activa era `zPdkY9GH5LV6DyegnUHFX`. Coincidieron con la revisión `64b8f06bb` los archivos de las dos bandejas de mensajes, la lectura de historiales sociales y el editor de automatizaciones. El informe incluye solo tiempos y cantidades de las lecturas del servidor.

| Operación en el servidor | Muestras | Tiempo observado |
| --- | ---: | ---: |
| Lista de Messenger por asesora | 6 | 3–4 ms |
| Permiso de Messenger | 6 | 1–4 ms |
| Datos del chat e historial de Messenger, en paralelo | 6 | 65–543 ms |
| Primera página de la bandeja general, con recuento | 3 | 36–154 ms |
| Permiso e historial de Telegram | 3 | 5–11 ms |
| Consultas de la primera página de catálogo, con categorías | 3 | 34–91 ms |

Fueron tres cuentas y chats cortos de dos a diez mensajes. Los tiempos excluyen la red del teléfono, la carga de imágenes y la presentación en pantalla. La muestra no permite calcular la velocidad típica en hora punta ni una mejora porcentual en producción. El disco del servidor estaba al 89 % de uso, con unos 22 GB disponibles. Revisar el crecimiento de respaldos y registros antes del próximo despliegue. No se identificó el disco como causa del retraso.

## Qué cambia en el código

- En `MessagesWorkspace.tsx`, el historial, las páginas antiguas y las respuestas tardías quedan vinculadas al chat que las solicitó. La actualización periódica espera la primera lectura. Abrir un chat que ya figura asignado a la asesora evita una solicitud de asignación. Se conserva la toma de chats compartidos y la autorización del servidor.
- En `SocialInbox.tsx`, un aviso espera la lectura en curso y luego consulta los cambios. Se conserva la navegación hacia atrás. En una transferencia realizada desde la bandeja se retiran los borradores y mensajes locales de los chats transferidos. Se reutilizan las filas sin cambios y se calcula la pregunta de referencia en un recorrido del historial.
- La ruta `/api/asesor/social/[channel]` comprueba la asignación de Messenger también después de consultar al proveedor. El encabezado `Server-Timing` separa los tiempos de acceso y de historial. Los permisos siguen comprobándose en el servidor.
- En las conversaciones se carga el formulario de propuesta bajo demanda. Las acciones administrativas permanecen separadas del formulario de la asesora.

## Cómo mejorar el bot

En [Messenger](https://tiendavirtualsuper.com/asesor/mensajes/messenger) o [TikTok](https://tiendavirtualsuper.com/asesor/mensajes/tiktok), la asesora puede pulsar **Sugerir mejora** en una respuesta con texto. Debe elegir el tema, redactar una pregunta general y proponer la respuesta. El chat original se muestra como referencia local. Solo se envían el ejemplo, la categoría y los datos de canal y conversación necesarios para validar el acceso. La tabla conserva la referencia de la asesora y una huella para evitar duplicados, sin guardar el identificador del chat en claro ni copiar el historial.

Desde [Automatizaciones](https://tiendavirtualsuper.com/admin/mensajes/automatizaciones), administración abre **Propuestas de asesoras**. Debe revisar la frase, el canal y el alcance. Puede elegir **Descartar** o **Revisar y probar**. Si el resultado es correcto, puede guardar el borrador. La activación requiere otra acción explícita en **Respuestas automáticas**. La regla se puede pausar después. Las correcciones de fotos mantienen su flujo anterior.

El filtro rechaza correos, enlaces y números largos habituales. La asesora y el administrador deben retirar nombres, direcciones y cualquier otro detalle personal del ejemplo. Las reglas son explícitas y reversibles. La herramienta no entrena un modelo ni responde al cliente al presentar una propuesta. La simulación prueba la regla individual. Antes de activar conviene revisar posibles solapamientos con reglas existentes.

## Comprobaciones locales

| Escenario con datos ficticios | Antes | Después |
| --- | --- | --- |
| Telegram con primera lectura de 5,6 s | Dos lecturas simultáneas | Una sola lectura |
| Solicitar una página antigua y cambiar de chat | Se veía texto del chat anterior | Solo aparece el chat seleccionado |
| Messenger con aviso durante la apertura | Dos lecturas simultáneas, se perdía el botón de historial | Lecturas consecutivas, mensaje nuevo y botón disponibles |
| Transferencia mientras responde el proveedor | Se comprobaba la asignación al inicio | Segunda comprobación y respuesta 404 sin historial |

En una prueba local del procesamiento de una página sin cambios sobre 2.000 mensajes sintéticos, la combinación de mensajes pasó de unos 16 ms a 0,13 ms por ejecución central de la muestra. Es una medición aislada de JavaScript con 12 repeticiones, sin renderizado, navegador ni red.

Pasaron las 108 pruebas automatizadas de la versión integrada, incluidas las de bandejas, eventos, adjuntos, asignación, deduplicación y reglas. También pasaron TypeScript, la validación del esquema y la compilación de Next.js. ESLint quedó sin errores y con dos avisos anteriores sobre imágenes en `MessageBubble.tsx`.

Se probó con PostgreSQL desechable el rechazo de otra cola, orígenes ajenos y acciones administrativas de asesoras. Dos propuestas idénticas generaron un caso. Dos revisiones simultáneas crearon un solo borrador inactivo. En Chrome se verificaron la propuesta desde Messenger en pantalla de 390 px, la conservación del borrador del cliente y la simulación y guardado desde administración. No se probó con tráfico real de TikTok.

Se comprobó el aislamiento entre asesoras en Telegram y en la tienda web, donde el historial y los productos se mantienen en modo de consulta. Con TikTok simulado se verificó que la regla solo funcionaba después de activarla desde administración, en el canal elegido, y que dejaba de aplicarse tras pausarla.

## Publicación verificada

Se integraron los cambios sobre `5ba5577d9` y se completaron la [verificación y publicación en GitHub Actions](https://github.com/marcpd28-png/sistema-web-importadora-super/actions/runs/50158783719). Coincidieron los 19 archivos de la entrega con la versión activa en el servidor, compilación `BEIBHwrayPAl4r1_pEFyi`.

- Antes de migrar se generó y validó la lectura del respaldo de PostgreSQL de 51.188.578 bytes. La migración `20261217210000_bot_suggestions` creó la tabla de propuestas con sus tres índices. Se comprobó la suma de verificación, la lectura de la cola y la finalización de las 65 migraciones. Una reversión de la aplicación debe conservar las propuestas.
- En el dominio público, el inicio de sesión y los tres archivos de interfaz respondieron con código 200. Sin sesión, las tres páginas protegidas redirigieron al inicio de sesión y las tres rutas de datos rechazaron el acceso con 403. El flujo con usuarios autenticados se probó en local. No se enviaron mensajes a clientes ni se activaron reglas durante la publicación.
- Una entrega independiente posterior, `dcd7045af`, incluye estos cambios. Su código conserva las propuestas de Messenger y TikTok y reemplaza Telegram en el menú por WhatsApp de atención humana. Esta entrega de propuestas no activa automatizaciones en WhatsApp.

## Rendimiento después de la publicación

En seis lecturas de Messenger desde el servidor, para tres asesoras y chats de 2 a 31 mensajes, el listado tardó 2–5 ms y la validación inicial de acceso, 1–4 ms. La espera de los datos del chat y el historial consultados en paralelo fue de 65–388 ms. Las dos muestras corresponden a conversaciones y momentos distintos. No se puede atribuir la diferencia de máximos a la optimización. El siguiente paso recomendado es medir desde el clic hasta el primer mensaje visible en los dispositivos de las asesoras, en especial con fotos y en hora punta.
