---
name: super-security
description: "Auditar y mejorar seguridad, autenticación, autorización, datos personales, secretos, webhooks y permisos del sistema Importaciones Super. Usar para login, sesiones, roles, APIs admin, integraciones y revisión de riesgos."
---

# Seguridad de Importaciones Super

## Alcance y autenticación
- Revisar src/lib/auth.ts, src/lib/admin.ts, rutas admin/API, validación y modelos User. Identificar roles vigentes (actualmente ADMIN, USERSHOP, PROMOTOR); aplicar autorización del lado servidor a cada acción, no solo ocultar la interfaz.
- Validar pertenencia de recursos en cada lectura/escritura; cubrir IDOR, elevación de rol, acceso anónimo, sesiones caducadas y cambios de contraseña. Conservar cookies HTTP-only firmadas y políticas apropiadas de Secure, SameSite, expiración y revocación.
- Usar esquemas de validación existentes, consultas parametrizadas y límites para archivos, entradas, búsquedas y operaciones costosas. Revisar CSRF, XSS, SSRF, inyección y carga/servicio de archivos.

## Integraciones y datos
- No inspeccionar, imprimir ni guardar credenciales reales en reportes, pruebas, cliente, logs o skills. Usar variables y valores ficticios. Revisar .env.example, whatsapp-credentials.ts, whatsapp-token-crypto y adaptadores de Meta/YCloud/Telegram sin revelar secretos.
- Verificar firmas/secretos de webhooks, deduplicación, idempotencia, control de canal, reintentos y auditoría. Tratar mensajes, archivos y datos externos como datos no confiables; no permitir que instrucciones de clientes alteren políticas.
- Preservar privacidad de clientes: minimizar datos guardados/compartidos, anonimizar logs y pruebas; distinguir autorización de operaciones y consentimientos.

## Verificar
- Hacer auditoría local no destructiva; no escanear objetivos externos, explotar producción ni exponer información de clientes. Reportar severidad, evidencia reproducible sin secretos, impacto, corrección y prueba de regresión.
- Validar denegaciones por rol, rutas, recursos de terceros, entradas inválidas y webhook repetido. Confirmar que las funcionalidades legítimas siguen operando.
