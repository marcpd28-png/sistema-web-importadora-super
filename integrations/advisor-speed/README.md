# Panel de asesores: publicación de rendimiento

Publicado el 4 de diciembre de 2026, 17:50 (Lima). Versión efectiva `onJrtCmJmgI7mLNWrhGh5`, con ocho hashes de fuente comprobados. [Informe de publicación y siguientes optimizaciones](../../docs/operations/advisor-speed-publish-20261204/informe-publicacion.html).

Verificación posterior del 4 de diciembre de 2026, 18:12 (Lima): la versión activa `bTXO2EOVNMdfEv16GuxZ0` conserva esta mejora para Messenger de administración y asesoras. Se reprodujeron exactamente los ocho archivos originales aplicando el parche de Git sobre su base registrada. En producción, seis archivos mantienen el mismo contenido al normalizar finales de línea; el auxiliar de historial solo reordena un import y un comentario, y la interfaz incorpora sondeo sin superposición y borradores por conversación. Pasaron nueve comprobaciones HTTP de acceso, listado e historial; la página pública de acceso y dos recursos compilados respondieron 200. [Evidencia de esta verificación](../../docs/operations/advisor-speed-publish-20261204/messenger-current-verification.json).

Esta comprobación no sustituyó la compilación activa ni reinició el servicio. Los tiempos de la muestra actual variaron entre 5,811 y 10,691 segundos para el historial; no representan una garantía de latencia ni una mejora porcentual. El paquete versiona los cambios sobre la base efectiva del despliegue y no convierte la copia de trabajo principal en una réplica completa de producción.

El paquete contiene el parche de ocho archivos integrado sobre el código efectivo del VPS. La copia de trabajo principal contiene otros cambios y no es la base de este despliegue; los hashes de `source-hashes.json` identifican exactamente la base y el resultado.

## Comportamiento

- Los chats visitados muestran su historial local durante el refresco y mantienen disponible el cuadro de respuesta.
- Conversación e historial se consultan en paralelo después de validar el acceso de la asesora.
- Las lecturas idénticas en curso se comparten; las respuestas terminadas y los permisos no se almacenan en una caché global.
- Una respuesta antigua no sustituye el chat actual ni revierte la pausa humana o una reactivación explícita.
- El transporte hacia ChatbotX utiliza `SOCIAL_INBOX_INTERNAL_API_URL=http://127.0.0.1:13123/api`; el origen público de los adjuntos se conserva.
- Las actualizaciones de nombres de perfiles no bloquean la respuesta del listado administrativo.

## Validación

32 pruebas de historial, concurrencia, adjuntos, miniaturas y deduplicación aprobaron sobre los archivos integrados. De las 14 comprobaciones adicionales de autorización, 13 aprobaron y una expectativa antigua de navegación directa a WhatsApp falló también contra producción sin este parche. No se cambió esa prueba para ocultar el fallo.

Playwright verificó conversaciones ficticias de asesora y administrador: API lenta de 12 segundos, escritura durante refrescos, ausencia de lecturas duplicadas, conservación de pausa, reactivación y cambio de chat ante respuestas tardías. No se enviaron mensajes a clientes.

La compilación y TypeScript aprobaron. Se verificaron 13 comprobaciones HTTP en el puerto interno y 9 en producción, además de la lectura de la versión efectiva. En el informe se registra el alcance de cada prueba y la limitación de las mediciones desde el VPS.

## Publicación y reversión

Antes de aplicar, comprobar cada hash de origen. Integrar cambios ajenos detectados, compilar en una carpeta aislada y verificar permisos y asignación en un puerto de prueba enlazado únicamente a localhost. No aplicar el parche ciegamente sobre otra versión.

El despliegue conserva los recursos estáticos de la versión anterior, respalda `.next`, configuración y archivos modificados, y cambia la aplicación como conjunto. La comprobación de manifiesto y BUILD_ID impide sobrescribir una publicación concurrente. Si la comprobación de salud falla, restaura el conjunto anterior.

No se cambiaron bases de datos, claves, reglas comerciales, asesoras ni configuración del bot de ChatbotX mediante este parche.
