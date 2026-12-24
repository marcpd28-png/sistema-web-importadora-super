# Comentarios de Facebook: vista local

Preparado el 4 de diciembre de 2026 para revisar el diseño antes de activar la integración con Meta.

## Abrir

- Vista de desarrollo: http://127.0.0.1:3018/vista-local/comentarios-facebook
- Ruta integrada en el centro de mensajes: `/admin/mensajes/facebook-comentarios` (conserva la autenticación administrativa).
- Iniciar: `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3018`.
- La vista independiente solo responde en desarrollo y con un host de loopback. En producción devuelve 404.

Solo la vista de desarrollo utiliza `FacebookCommentsInbox` y datos ficticios. «Comentarios FB» en el centro de mensajes usa `FacebookLiveInbox` y la [conexión de producción](facebook-comments/README.md). La auditoría y los pendientes del 4 de diciembre que siguen son históricos.

## Funciones disponibles en la prueba

- Buscar por persona, comentario o publicación; búsqueda insensible a tildes.
- Filtrar por publicación y por estado (todos, pendientes, atendidos).
- Revisar publicación original y contexto del comentario.
- Escribir borradores independientes por hilo; conservarlos al cambiar de hilo o recargar.
- Insertar respuestas rápidas editables, probar una respuesta y marcar o reabrir la atención.
- Conservar las pruebas en `localStorage`, bajo `super:facebook-comments:local-demo:v1`. Si el almacenamiento no está disponible, usar memoria de la pestaña y advertirlo al responder.
- Revisar el diagnóstico fechado de permisos y restablecer solo los datos de esta demo.
- En móvil, navegar entre lista e hilo y abrir la publicación en un diálogo.

Los estados de atención y las respuestas de prueba son locales al navegador. No representan estados de ChatbotX ni publicaciones reales.

## Resultado real de permisos

Consulta de solo lectura a la API Graph el 4 de diciembre de 2026, 15:41 h de Perú. Página: **Importaciones super**. Versión de la conexión: **v25.0**. Token válido.

| Permiso o capacidad | Resultado observado |
| --- | --- |
| `pages_read_engagement` | Concedido |
| `pages_read_user_content` | Ausente |
| `pages_manage_engagement` | Ausente |
| `pages_manage_metadata` | Concedido |
| `pages_show_list` | Concedido |
| `pages_messaging` | Concedido |
| Leer una publicación | Correcto |
| Consultar comentarios de esa publicación | Rechazado, código Graph 10 |
| Suscripción `feed` de la página a esta app | Presente |
| Suscripción `feed` en la app | Ausente |

Evidencia sin credenciales: `output/facebook-comments-local/permissions.json`. El script `audit-permissions.py` consulta el token únicamente en memoria del servidor y devuelve campos permitidos. No modifica permisos, suscripciones, bases de datos ni conversaciones.

La especificación pública vigente de ChatbotX se descargó a `output/facebook-comments-local/public-spec.json`. Los endpoints `fb-comments` describen **automatizaciones**, no una bandeja de hilos para atención manual. No se usaron como si fueran comentarios individuales.

## Pendientes identificados el 4 de diciembre en la demo

1. Habilitar en Meta los permisos de lectura de contenido de usuarios y administración de interacciones; completar la revisión de la app si corresponde y renovar la autorización de la página.
2. Activar `feed` también en la app, conservando las suscripciones actuales de Messenger.
3. Conectar un adaptador de lectura y respuesta manual con paginación, identificación de página/publicación/comentario, almacenamiento compartido del seguimiento e idempotencia duradera.
4. Procesar eventos duplicados, respuestas propias, cambios y eliminaciones; comprobar las automatizaciones existentes para evitar respuestas simultáneas.
5. Verificar con una publicación y un comentario de prueba consentidos antes de habilitar envíos públicos.

No hay un interruptor oculto que active envíos en esta demo. La conexión real requiere esa implementación adicional; no se desplegó ni se publicó ninguna respuesta durante esta tarea.

## Validación local

TypeScript y ESLint sobre los archivos afectados. Recorrido de navegador en 1440, 390 y 320 píxeles: persistencia, filtros, búsqueda, respuesta de prueba, reabrir atención, diagnóstico y navegación móvil. Durante las interacciones verificadas no se detectaron solicitudes POST ni llamadas a servicios externos.

Capturas en `output/playwright/facebook-comments-*.png`. Comprobación reproducible de navegador en `output/facebook-comments-local/check-preview.cjs`; restablece la demo, crea un borrador de ejemplo y registra cada comprobación. El registro de la ejecución está en `output/facebook-comments-local/browser-validation.txt`.
