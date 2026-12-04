# Panel de asesores: publicación de rendimiento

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

La compilación, las comprobaciones HTTP autenticadas de la aplicación compilada y la lectura de la versión efectiva se registran en el informe de publicación.

## Publicación y reversión

Antes de aplicar, comprobar cada hash de origen. Integrar cambios ajenos detectados, compilar en una carpeta aislada y verificar permisos y asignación en un puerto de prueba enlazado únicamente a localhost. No aplicar el parche ciegamente sobre otra versión.

El despliegue conserva los recursos estáticos de la versión anterior, respalda `.next`, configuración y archivos modificados, y cambia la aplicación como conjunto. La comprobación de manifiesto y BUILD_ID impide sobrescribir una publicación concurrente. Si la comprobación de salud falla, restaura el conjunto anterior.

No se cambiaron bases de datos, claves, reglas comerciales, asesoras ni configuración del bot de ChatbotX mediante este parche.
