---
name: super-sales
description: "Implementar y auditar ventas, cotizaciones, carrito, cupones, pedidos, precios unitarios/mayoristas/caja y atención comercial de Importaciones Super. Usar para cambios de cálculo, checkout, facturador o seguimiento de ventas."
---

# Ventas y cotizaciones

## Reglas comerciales y fuentes
- Leer src/lib/pricing.ts, quote-pricing.ts, wholesale-policy.ts, orders-service.ts, order-review.ts, erp-sales.ts y src/lib/facturador/quotation-confirmation.ts; revisar Product, Quote, QuoteItem, Order y OrderItem. Contrastar las reglas contra las pruebas y el comportamiento actual.
- La política pública vigente al crear esta guía indica mayorista desde tres unidades del mismo modelo y código, no combinables. El cálculo usa wholesaleMinQty de cada producto. Si discrepan, señalarlo y no alterar la política por suposición.
- Distinguir precio unitario, mayorista y caja; comprobar cantidades, disponibilidad, descuentos, redondeo a céntimos y total en soles. No inventar precios ni prometer descuentos/stock.

## Flujo
- Rastrear src/components/catalog/cart-store.ts, cart-drawer.tsx, src/app/api/checkout, erp-quote, promo y las pantallas admin/quotes, orders y cupones.
- Recalcular precios y elegibilidad de promociones en servidor con datos vigentes; no confiar en totales del cliente. Conservar snapshots de ítems en documentos según el contrato vigente.
- Confirmar código/variante, cantidad, stock, precio y estado antes de aceptar una orden. Hacer confirmación ERP y transiciones de estado idempotentes y auditables. Nunca simular pago aprobado ni enviar mensajes reales durante una prueba.
- En consultas del asistente, usar solo precios y stock obtenidos de las herramientas de catálogo; derivar pagos, negociación, devoluciones, reclamos y excepciones a un asesor conforme a sus políticas.

## Verificar
- Probar cantidades 1, 2, 3 y superiores, umbrales específicos, mezclas de códigos, stock insuficiente, cupón no válido, reintento y cambios de precio. Revisar coherencia entre carrito, cotización, pdf, conversación y pedido.
