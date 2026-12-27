---
name: super-database
description: "Mantener PostgreSQL y Prisma del sistema Importaciones Super. Usar para esquemas, modelos, migraciones, consultas, relaciones, índices, integridad, rendimiento de base de datos y sincronización ERP."
---

# PostgreSQL y Prisma

## Localizar y proteger datos
- Leer prisma/schema.prisma, prisma/migrations, src/lib/prisma.ts, los consumidores de cada modelo y package.json. Verificar versión real de Prisma y motor.
- No abrir, imprimir, copiar ni incluir contraseñas, tokens o cadenas de conexión reales en resultados. Usar solo nombres de variables de .env.example. Confirmar que la base destino es local/desechable antes de ejecutar comandos que escriban.
- Evitar reset, truncado, db push, seeds o migraciones destructivas en datos existentes sin autorización explícita, respaldo verificado y plan de reversión. No ejecutar tareas sobre producción por defecto.

## Diseñar cambios
- Conservar integridad y relaciones de Product, Category, ProductMedia, Quote/QuoteItem, Order/OrderItem, User y mensajería/IA según el esquema vigente.
- Preservar unicidad de code/slug y referencias externas; aplicar Decimal para dinero y enteros válidos para cantidades. No introducir pérdida de precisión ni exposición de datos internos.
- Usar transacciones para operaciones acopladas; evitar carreras, N+1, scans completos y consultas sin límite. Evaluar índices a partir de consultas verificadas, no por intuición.
- Crear migraciones incrementales y compatibles, revisar SQL, backfill por lotes y restricciones tras comprobación de datos. Revisar prisma/erp-sync-scheduler.ts, prisma/sync-facturador-products.ts y src/lib/facturador al tocar propiedad ERP de campos.

## Comprobar
- Ejecutar validación/generación de Prisma y pruebas focalizadas en entorno autorizado. Inspeccionar plan de consulta si hay una base segura. Verificar versiones anterior/nueva y rollback no destructivo; comunicar toda migración pendiente.
