# Corrección de precios por referencia al producto mostrado

Paquete del cambio desplegado el 4 de diciembre de 2026 en Super Bot.
El archivo fix.patch contiene la implementación completa del cambio y sus pruebas:
modifica src/lib/shop-assistant.ts y src/lib/super-bot.ts, y añade
product-reference.ts, product-reference.test.ts y product-price-regression.test.ts
en src/lib/.

La consulta «Precio de la petbot», después de mostrar Loona, perdía la relación
con las imágenes mostradas y podía terminar en una respuesta genérica de asesor.
Además, la presentación visual podía reemplazar el texto de precio ya calculado.

La corrección resuelve la referencia contra los códigos efectivamente mostrados,
admite variantes de escritura mediante interpretación acotada al catálogo y
consulta el precio vigente por código. No permite al modelo inventar precios ni
códigos. Conserva el precio en texto, prioriza preguntas de precio sobre frases
de interés de compra y pide aclaración cuando hay varios candidatos posibles.
Las fotos entrantes solo se cotizan cuando el reconocedor devuelve un producto
identificado y vendible; el catálogo vuelve a comprobarse.

## Estado del repositorio y aplicación

Este paquete registra un parche de la versión productiva. No conecta por sí solo
Super Bot al árbol de aplicación de main: esa rama aún no contiene
src/lib/super-bot.ts ni todas las dependencias de la versión desplegada.
Añadir únicamente los archivos modificados directamente a src/ dejaría esa
rama incompleta. La integración de toda la versión productiva es un trabajo
separado; este parche permite preservar y revisar esta corrección sin incluir
cambios de otras tareas.

Para reproducir sobre una copia de la versión productiva:

1. Comprobar los archivos originales contra baseline_sha256 de manifest.json.
   Los archivos con valor null deben estar ausentes.
2. Desde la raíz de esa copia, ejecutar: git apply --check RUTA/fix.patch
3. Aplicar: git apply RUTA/fix.patch
4. Ejecutar: SUPER_BOT_LIVE_AI_ENABLED=false node --import tsx --test src/lib/product-reference.test.ts src/lib/product-price-regression.test.ts
5. Compilar y verificar la API antes de publicar. No aplicar sobre una versión
   divergente ni reemplazar un despliegue más reciente sin integrar sus cambios.

El manifiesto registra hashes de bytes exactos; Git puede normalizar finales de
línea. La reconstrucción del parche se verificó comparando los cinco archivos
con finales de línea normalizados.

## Verificación

- 14 pruebas específicas aprobadas; compilación de Next.js y TypeScript aprobadas.
- La suite amplia presentó los mismos 15 fallos en la base y en el candidato;
  no hubo fallos nuevos en esa comparación.
- API productiva: «Precio de la petbot» y «Loona pet bot» devolvieron HTTP 200,
  producto N1452 y su precio de catálogo (S/ 2499.00 durante la verificación).
- Se comprobaron referencias ambiguas, errores de escritura, precio actualizado,
  falta de stock, imágenes inciertas y cantidades de 1, 2 y 3 unidades.
- Las pruebas de API no se asociaron a ninguna conversación de cliente y no
  enviaron mensajes. Los precios no se fijan en el código.
- Al volver a verificar para publicar en Git, los cinco archivos del VPS
  coincidían exactamente con los archivos desplegados de esta corrección.
