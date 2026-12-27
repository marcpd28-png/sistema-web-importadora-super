---
name: super-testing
description: "Diseñar y ejecutar pruebas seguras del sistema web Importaciones Super, incluyendo regresiones, unitarias, integración y flujos UI. Usar para diagnosticar fallos, verificar cambios y revisar calidad antes de despliegue."
---

# Pruebas y control de calidad

## Seleccionar pruebas
- Leer package.json, archivos *.test.ts y documentación del módulo. El proyecto usa node --import tsx --test para suites existentes; no inventar un framework ni afirmar que pasó una prueba no ejecutada.
- Empezar por una prueba que reproduzca el fallo; cubrir reglas críticas (umbral mayorista, stock, búsqueda, catálogo/PDF, cotizaciones, autenticación, mensajería y ERP).
- Revisar scripts test:assistant, test:catalog-sync, test:rocky-ai y pruebas adyacentes src/lib/*.test.ts. Ejecutar pruebas específicas por archivo cuando sea posible.
- Separar unitarias con mocks de integraciones con base y canales reales. Evitar enviar mensajes, pagos, mutaciones ERP o peticiones a servicios de IA durante pruebas salvo autorización explícita.

## Aislar
- Usar base local/desechable y confirmar que DATABASE_URL no apunta a producción antes de migrar o limpiar. Revisar docs/rocky-ai.md para requisitos de integración de IA; esas pruebas eliminan datos de prueba.
- No usar PII real. Simular servicios externos con respuestas válidas, errores, timeouts, duplicados y carreras. Conservar la compatibilidad de rutas y contratos.
- Probar interfaces localmente: escritorio/móvil, login de prueba, permisos, navegación, carga/vacío/error, acciones y persistencia. Documentar datos y pasos de reproducción.

## Evidencia
- Ejecutar lint dirigido y comprobación de tipos o build según disponibilidad, sin sobrescribir cambios ajenos. Registrar comando, resultado y número de pruebas; distinguir fallo previo, regresión y bloqueo del entorno.
- No declarar listo para desplegar con verificaciones críticas pendientes. Recomendar el siguiente paso concreto.
