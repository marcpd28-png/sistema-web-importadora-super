# Reconocimiento de productos en imágenes de Messenger

Corrección aplicada al VPS el 4 de diciembre de 2026. Los enlaces firmados de
las imágenes privadas de Messenger, incluido el puerto 9000 del almacenamiento,
no llegaban al analizador. Además, una huella visual parecida podía confirmar
un producto sin comprobar su identidad, y las respuestas largas perdían datos.

El cambio descarga y valida la imagen, recupera candidatos del catálogo,
compara fotos y referencias publicitarias revisadas y vuelve a consultar la
ficha antes de responder. Conserva los precios por unidad, mayor y caja,
mínimos, stock, descripción y especificaciones disponibles. Las respuestas
largas se dividen en partes con claves estables de entrega y conservan las
comprobaciones de pausa, revisión de control y asignación humana del puente
ya desplegado. No inventa datos ausentes ni usa el precio del anuncio.

## Qué contiene este paquete

- `store.patch`: implementación y pruebas de los once archivos de la tienda.
- `messenger.patch`: descarga de imágenes y entrega de fichas sobre el puente
  con control humano atómico que estaba activo antes de esta corrección.
- `tests/`: 16 pruebas reproducibles de descarga, entrega y pausa del puente.
- `approved-references.json` y `references/`: cinco fotogramas revisados del
  anuncio público de robots de Facebook, para N2452, N2448, N2449 y N2451.
- `manifest.json`: hashes de los archivos originales y aplicados.
- `verification.json`: pruebas y comprobación del VPS al publicar en Git.

No se incluyen credenciales, conversaciones ni capturas privadas de clientes.
La biblioteca inicial no incluye todos los videos de Facebook o TikTok.

## Relación con la rama principal

La rama `main` todavía no contiene todos los módulos de Super Bot que ejecuta
producción, incluidos `src/lib/super-bot.ts` y el reconocedor de imágenes.
Este paquete conserva el cambio completo sobre esa versión productiva; no
conecta por sí solo Super Bot a la aplicación de `main`. Sigue el formato de
las otras correcciones de producción. No debe desplegarse todo `main` sobre
el VPS como sustituto de la versión activa.

Los parches se generaron contra el respaldo inmediatamente anterior al
despliegue. Se verificó que ambos reconstruyen los archivos aplicados, con
finales de línea normalizados a LF. Se conservan los cambios anteriores de
precios por referencia y del control humano.

## Reproducir sobre una copia compatible de producción

1. Comparar los archivos originales con `baseline_sha256` de `manifest.json`.
   Un valor `null` indica que el archivo debe estar ausente. Para el puente,
   comparar `baseline_lf_sha256` normalizando CRLF a LF.
2. Desde la raíz de esa copia de la tienda, comprobar y aplicar el parche:

   ```sh
   git apply --check RUTA_DEL_PAQUETE/store.patch
   git apply RUTA_DEL_PAQUETE/store.patch
   SUPER_BOT_LIVE_AI_ENABLED=false node --import tsx --test \
     src/lib/super-bot-simulator-image-match.test.ts \
     src/lib/product-image-recognition-regression.test.ts \
     src/lib/product-visual-image-index.test.ts \
     src/lib/product-ad-references.test.ts
   ```

3. En una copia aislada del directorio que contiene `bridge.py`, comprobar y
   aplicar `messenger.patch`. Copiar allí los dos archivos de `tests/` y
   ejecutar `python3 -m unittest test_images test_bridge`. Las pruebas usan
   servicios simulados y una base temporal; no arrancan el puente productivo.
   La imagen base debe conservar `atomic_control.py`, sus dependencias y la
   configuración de control ya existente.
4. Para reproducir las referencias, copiar este paquete a
   `integrations/social/product-image-recognition/` dentro de la copia de
   producción y ejecutar desde su raíz:

   ```sh
   node --env-file=.env --import tsx scripts/import-product-ad-references.ts \
     integrations/social/product-image-recognition/approved-references.json
   ```

   El importador comprueba los códigos en la base de la tienda y actualiza
   atómicamente la biblioteca de referencias. Su directorio predeterminado es
   `/home/IMPORTADORA-media/product-ad-references`. No modifica precios ni stock.
5. Compilar y comprobar una instancia aislada con la configuración real antes
   de publicar. Integrar cualquier cambio posterior, conservar respaldos y
   verificar la versión servida y el código del contenedor después del reinicio.

Estos cambios ya están aplicados en el VPS: no volver a aplicar los parches
sin comprobar primero el manifiesto y la versión activa.

## Validación y límites

- 105 pruebas de la tienda combinada aprobadas, incluidas las regresiones de
  imágenes, precios por referencia y familias de productos.
- 16 pruebas de imágenes y entrega del puente, y 33 pruebas existentes de
  pausa y derivación humana aprobadas sobre el puente combinado.
- Compilación Next.js y TypeScript aprobadas. Instancia aislada: login y dos
  productos HTTP 200, optimización de imágenes HTTP 200, catálogo con 2.072
  enlaces y API interna sin credenciales HTTP 401.
- Descarga real: 10 de 10 JPEG de la muestra; dos registros de tamaño cero
  fueron rechazados. No se enviaron mensajes de prueba a clientes.
- Siete casos dirigidos con modelo y catálogo reales: cinco códigos correctos
  (N2452, N2448, N2449, N2451 y JUGT380) y dos rechazos apropiados cuando no
  había un producto identificable de forma segura.
- No se realizó una entrega completa de extremo a extremo a una cuenta de
  Messenger. Descarga, reconocimiento y entrega se comprobaron por separado.
- Estas pruebas de desarrollo no estiman una precisión universal. Varios
  fotogramas de prueba y referencia proceden del mismo anuncio. Una captura
  borrosa o con varios modelos puede requerir otra foto o una aclaración.

La comparación histórica previa produjo los mismos 15 fallos antes y después
del cambio; no se afirma que toda la suite del repositorio esté aprobada.

## Fuente de los datos

NegociosERP sincroniza el catálogo con la base PostgreSQL de la tienda. El bot
identifica el código y consulta `Product`, sus medios y especificaciones. Los
precios y el stock reflejan la última sincronización de la tienda; no se
consulta el ERP en cada mensaje ni se extraen precios de los videos.

Para ampliar la biblioteca, asociar cada anuncio con códigos verificados y
añadir imágenes claras y etiquetas de búsqueda al JSON. Probar después con
capturas distintas y registrar también errores y casos sin resolver.
