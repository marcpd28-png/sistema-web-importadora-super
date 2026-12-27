---
name: super-catalog
description: "Crear y mantener catálogo público, fichas comerciales, códigos, fotos, categorías, variantes, PDFs y páginas de producto de Importaciones Super. Usar para altas y ediciones de productos, búsqueda, clasificación y materiales de venta."
---

# Catálogo y fichas

## Identificar producto y datos
- Consultar código/SKU, nombre, variante, marca, categoría, descripción, stock y precios en Product, DigitalProductProfile, ProductMedia, ProductSpecification y modelos relacionados. Usar datos de la fuente autorizada, no inferir especificaciones ni sustituir productos similares.
- Revisar src/lib/store-catalog.ts, storefront-taxonomy.ts, public-product-blocklist.ts, product-name.ts, product-discovery.ts, product-photo-policy.ts, product-image-storage.ts y catalog-product-family.ts; preservar reglas de visibilidad y búsqueda.
- Distinguir contenido editorial del ERP; comprobar código exacto antes de modificar más de una ficha.

## Crear o editar
- Para materiales gráficos oficiales usar la plantilla maestra y activos autorizados que entregue el usuario. Preservar identidad Importaciones Super, identificador, imagen fiel, jerarquía de nombre/subtítulo, precio mayorista y unitario; no inventar la plantilla si no está disponible.
- Generar un subtítulo vendible basado en beneficios verificables. Evitar garantías, capacidades, marcas o descuentos no sustentados.
- Para fichas web revisar src/app/producto, src/app/p, src/components/catalog/product-card.tsx, product-detail-view.tsx, public-ficha-workspace.tsx y admin/fichas. Respetar slugs, URLs, categorías, variantes y relación de medios.
- Para catálogos PDF usar src/lib/catalog-pdf.ts, catalog-pdf-cache.ts y el endpoint de exportación existente; optimizar peso y conservar códigos, precios, legibilidad e imágenes fieles.
- No publicar ni modificar grandes lotes sin revisión del alcance y confirmación cuando haya riesgo de pérdida de datos.

## Verificar
- Revisar código, nombre, precio por modalidad, foto del artículo correcto, visibilidad, categoría, búsqueda exacta, variantes, enlaces, responsive, PDF e invalidación de caché. Registrar campos faltantes en vez de rellenarlos ficticiamente.
