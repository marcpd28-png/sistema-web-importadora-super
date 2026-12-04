# Recuperación de nombres de Messenger

La consulta directa de perfiles de Meta devolvía 100/33 para contactos existentes,
mientras que Page Conversations devolvía su nombre en participants. El servicio
recupera exclusivamente nombres vacíos con coincidencia exacta del PSID, inbox y
workspace de la integración autorizada. No envía mensajes ni cambia bot/asignación.

- Código: sync.py (Python estándar; se ejecuta en el host con Docker).
- Pruebas: python3 -m unittest discover -s integrations/social/messenger-profiles -v
- Servicio: importadora-messenger-profiles.service
- Instalación: /opt/importadora-messenger-profiles/
- Estado de reintentos: /var/lib/importadora-messenger-profiles/retries.json
- Verificación: systemctl status importadora-messenger-profiles; journalctl -u importadora-messenger-profiles
- Desactivar: systemctl disable --now importadora-messenger-profiles

Cada ciclo consulta hasta 100 pendientes, con cuatro solicitudes concurrentes y
60 segundos entre ciclos. Sin nombre disponible: reintento a las seis horas;
error de proveedor: una hora. Lee las credenciales vigentes de IntegrationMessenger;
no persiste tokens ni nombres en los logs o el estado. No inventa apellidos:
conserva el nombre completo devuelto por Meta en firstName, igual que el fallback
público del proveedor; fullName es una columna generada.

La escritura comprueba de nuevo que ambos campos sigan vacíos y que el contacto
pertenezca al mismo workspace, inbox y PSID. Un nombre agregado por un asesor
durante la consulta no se sobrescribe. La bandeja lee esos datos en su siguiente
actualización. Los perfiles que Meta no exponga permanecen pendientes.

Referencias:
https://developers.facebook.com/docs/graph-api/reference/page/conversations/
https://developers.facebook.com/docs/graph-api/reference/conversation/

## Validación del 4 de diciembre de 2026

- Reproducción: tres PSID fallaron en User Profile con 100/33; los tres tenían
  un participante coincidente con nombre en Page Conversations.
- Recuperación inicial: 665 de 671 contactos sin nombre.
- Seis restantes: tres sin nombre coincidente utilizable; un error Meta
  100/2018001 y dos errores 100/2018365. No se fabricaron nombres.
- API de conversaciones: los 50 registros de la primera página devolvieron nombre.
- Servicio activo y habilitado tras reinicio; su primer ciclo recuperó además un
  nuevo contacto que llegó durante la verificación.
- Cinco pruebas unitarias aprobadas en local y servidor.
- postgres_regression.py validó actualización, apóstrofes/acentos, protección
  del nombre editado por asesor y rechazo de workspace/PSID incorrectos contra
  tablas temporales de PostgreSQL; la transacción se revirtió.
- No se modificaron mensajes, automatizaciones comerciales, bot ni asignaciones.

El sincronizador es complementario al refresh nativo de ChatbotX. Mantenerlo
junto a la integración hasta que el proveedor implemente esta vía de recuperación.
