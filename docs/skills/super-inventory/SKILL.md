---
name: super-inventory
description: "Mantener inventario, disponibilidad, stock, catálogo sincronizado y conciliación de productos de Importaciones Super con el ERP Facturador Smart. Usar para entradas/salidas, alertas de stock, SKU, unidades, caja y diagnóstico de sincronización."
---

# Inventario y sincronización ERP

## Fuente de verdad
- Revisar Product en prisma/schema.prisma: code, externalSource, externalId, externalCode, syncEnabled, lastSyncedAt, stockUnits, unitsPerBox, isVisible y hashes de sincronización. Confirmar fuentes y propiedad de campos antes de editar; no asumir que existe un modelo físico de varios almacenes si el esquema no lo confirma.
- Revisar prisma/sync-facturador-products.ts, prisma/erp-sync-scheduler.ts, src/lib/facturador, src/lib/store-catalog.ts y rutas de productos/ERP. Identificar modos FULL, STOCK_ONLY y STOCK_PRICE en su implementación vigente.
- No inventar stock ni interpretar una actualización fallida como disponibilidad confirmada. Informar dato desactualizado/no disponible y distinguir visible de disponible.

## Operaciones
- Buscar producto por código exacto y referencias externas; desambiguar productos y variantes antes de realizar cambios.
- Mantener unidades enteras, no negativas y conversiones caja/unidades validadas; evitar sobreventa, duplicados y doble descuento en concurrencia.
- Recalcular disponibilidad en servidor y comprobarla al confirmar pedidos/cotizaciones; preservar campos editoriales e imágenes que no son propiedad del ERP.
- Diseñar sincronización idempotente, paginada, con límites, reintentos acotados y logs sin secretos. Comparar antes/después y separar lecturas de escrituras.
- Para cambios masivos, conciliaciones o sincronizaciones reales: mostrar alcance y discrepancias; no ejecutar en producción sin aprobación específica.

## Pruebas
- Cubrir cero stock, stock suficiente/insuficiente, caja incompleta, cambios durante cotización, repetición/reintento del sync, y preservación de referencias y datos editoriales. Verificar catálogo público y admin.
