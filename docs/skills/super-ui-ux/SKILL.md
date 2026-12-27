---
name: super-ui-ux
description: "Diseñar y mejorar la interfaz original de Importaciones Super, incluidas tienda, catálogo, carrito, dashboard y bandejas de mensajes. Usar para cambios visuales, navegación, experiencia móvil, accesibilidad y revisión de pantallas."
---

# Experiencia visual Importaciones Super

## Identificar el sistema visual existente
- Revisar capturas y activos autorizados por el usuario, src/components/brand/brand-logo.tsx, estilos src/app/globals.css, storefront-discovery.css, storefront-responsive.css y estilos admin/admin-responsive.css y admin-navigation.css; comprobar qué reglas aplica el layout real.
- Reutilizar tipografías, paleta, logo, espaciado, componentes y CSS existentes salvo que el usuario solicite un rediseño. No inventar colores oficiales ni copiar interfaces propietarias.
- Identificar qué usuario usa la pantalla: comprador mayorista, asesor, promotor o administrador; definir objetivo y acción principal.

## Diseñar e implementar
- Priorizar jerarquía, búsqueda por nombre/código, filtros, precio claramente rotulado, stock fiable y CTA sencillo. Reducir texto redundante. Mantener controlador de carrito y reglas de precios sin duplicarlas.
- Usar estados de carga, vacío, error y éxito, controles semánticos, foco visible, etiquetas, contraste suficiente y navegación de teclado.
- Adaptar tarjetas, tablas, modales y bandejas al móvil sin ocultar acciones esenciales ni provocar desbordamiento. Mantener interacción por toque; no depender exclusivamente de hover.
- Mantener identidad coherente en src/components/catalog y src/components/admin; evitar estilos globales accidentales.

## Validar
- Abrir la pantalla real en móvil y escritorio (p. ej. 360, 390 y 1440 px). Comprobar scroll, overlays, texto largo, tamaños de toque, imágenes, estados y acciones reales.
- Comparar antes/después, corregir clipping o regresiones, dejar evidencia visual cuando sea posible e indicar limitaciones.
