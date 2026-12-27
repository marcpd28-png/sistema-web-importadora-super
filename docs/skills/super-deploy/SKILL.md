---
name: super-deploy
description: "Preparar y verificar despliegues, mantenimiento, rollbacks y operación en VPS/Docker del sistema Importaciones Super. Usar para releases, builds, migraciones de producción, workers, monitoreo, incidentes y recuperación."
---

# Operación y despliegues

## Preparación segura
- Leer package.json, Dockerfile, docker-compose.yml, prisma/start-production.mjs, prisma/start-web.mjs y runbooks vigentes de docs/operations. Verificar topología real antes de asumir contenedores, puertos, dominio, servicio o proceso.
- Revisar cambios locales y versiones; jamás revertir modificaciones ajenas, subir .env, copiar credenciales o publicar archivos de diagnóstico sensibles.
- Preparar checklist de pruebas, build, variables requeridas por nombre, respaldo verificable, impacto, ventana de mantenimiento y rollback. No desplegar, reiniciar procesos remotos, migrar producción ni cambiar controles de canales sin autorización específica.

## Release
- En el proyecto npm run build genera Prisma y compila Next; npm start ejecuta migrate deploy y supervisor que inicia web, messages:ai y scheduler ERP según configuración. Verificar scripts reales antes de usarlos y evitar ejecutar workers duplicados.
- Separar preflight local, staging y producción. Revisar compatibilidad de migraciones; conservar mensajes/ventas creados tras el release. No restaurar una base completa sobre registros nuevos sin estrategia explícita.
- Validar permisos y secretos de servicios, disponibilidad de dependencias, espacio y salud antes de tocar la versión en vivo. No lanzar cambios si el entorno es incierto o no hay respaldo.

## Smoke y recuperación
- Verificar tienda y admin, búsqueda por código, carrito, endpoints relevantes, scheduler ERP, worker de mensajería, logs sin secretos, errores HTTP, salud y versión desplegada. Usar consultas de solo lectura y pruebas autorizadas.
- Si hay fallo, diagnosticar con evidencia; detener escalada de daño y aplicar rollback aprobado, preservando datos. Comparar salud antes/después y comunicar qué se desplegó, qué se verificó y qué queda pendiente.
