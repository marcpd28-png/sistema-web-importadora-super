---
name: super-nextjs
description: "Desarrollar y mantener el sistema web de Importaciones Super con Next.js App Router, React y TypeScript. Usar para rutas, layouts, Server Actions, API, componentes, rendimiento, errores de compilación y refactorización."
---

# Desarrollo Next.js de Importaciones Super

## Diagnosticar antes de editar
- Leer AGENTS.md, package.json y el archivo objetivo; respetar cambios de trabajo ajenos. Obtener la versión real de Next.js (al crear esta guía: 16.2.4), React 19 y TypeScript.
- Leer las guías pertinentes en node_modules/next/dist/docs/ antes de escribir código. Si faltan, no asumir APIs antiguas: informar el bloqueo y recuperar la documentación de la versión adecuada antes de implementar.
- Seguir App Router bajo src/app. Distinguir componentes servidor y cliente; verificar cookies(), headers(), parámetros dinámicos, caché y revalidación según la documentación instalada.

## Implementar
- Ubicar primero los puntos existentes: src/app/page.tsx y categoria/producto/p para tienda; src/app/admin para administración; src/app/api para endpoints; src/components/catalog, admin, brand y ui para componentes; src/lib para dominio.
- Mantener datos, autorización y secretos del lado servidor. Reutilizar utilidades, contratos y tipos existentes; no crear capas paralelas sin necesidad.
- Conservar URLs, comportamiento y contratos vigentes. Paginar catálogos grandes desde servidor; evitar consultas N+1, llamadas duplicadas, cargas de datos completas al cliente y dependencias nuevas no justificadas.
- Considerar errores, carga, vacío, accesibilidad, responsive, imágenes, hidratación y caché. Examinar también el diseño y el dominio con las skills correspondientes.

## Verificar
- Revisar scripts actuales en package.json y ejecutar pruebas específicas, ESLint sobre archivos afectados y comprobación de tipos/compilación si las dependencias y el entorno lo permiten.
- No ejecutar scripts de migración/arranque contra una base desconocida. Informar cambios, rutas impactadas, evidencia, riesgos y pruebas bloqueadas; no afirmar éxito sin verificación.
