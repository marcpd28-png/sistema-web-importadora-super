# Super · Cotizaciones para WhatsApp Web

La extensión agrega **Adjuntar en WhatsApp Web** al detalle de una cotización con un PDF del ERP y un celular válido. Funciona para administración y asesoras en tiendavirtualsuper.com. Usa la cuenta de WhatsApp Web del perfil actual de Chrome.

## Instalación local

1. Guarda la carpeta `extension` en una ubicación estable. Si recibiste un ZIP, extráelo primero.
2. En el perfil de Chrome donde usas la tienda y WhatsApp Web, abre `chrome://extensions/`, activa **Modo Desarrollador** y elige **Cargar descomprimida**.
3. Selecciona la carpeta que contiene `manifest.json` y conserva esos archivos en el mismo lugar.
4. Recarga las pestañas de administración o asesoría ya abiertas. Para actualizar los archivos, pulsa **Recargar** en la tarjeta de la extensión y recarga la tienda.

## Uso

1. Inicia sesión en WhatsApp Web. Abre la cotización y revisa el celular del cliente.
2. Pulsa **Adjuntar en WhatsApp Web** una vez. Deja la nueva pestaña activa y espera sin escribir ni cambiar de chat.
3. Comprueba el destinatario, la cuenta y el PDF en la vista previa. Pulsa **Enviar** tú mismo o cancela desde WhatsApp.

Si WhatsApp pide iniciar sesión, termina el inicio y vuelve a la cotización. La extensión acepta el chat vacío o el saludo exacto que genera **WhatsApp personal** para esa misma cotización. Si el teléfono no se puede comprobar, hay otro borrador, se interrumpe la conexión o WhatsApp cambia su interfaz, revisa el chat antes de repetir. El botón **WhatsApp personal** conserva la descarga manual.

## Alcance

- Solo actúa tras un clic real en una cotización. El PDF se lee desde la ruta privada del ERP con la sesión de la tienda. Se valida su nombre, formato y tamaño máximo de 12 MiB.
- El navegador abre la ruta de WhatsApp Web con el celular internacional en la URL. El número puede quedar en el historial del navegador. El PDF se entrega a la interfaz de WhatsApp para la vista previa. WhatsApp podría procesar el archivo antes de confirmar el envío.
- La extensión no guarda archivos en disco, no lee cookies, no accede al portapapeles del sistema y no llama a ninguna función de envío. Revisa el encabezado del chat, sus identificadores visibles para la página y, cuando hace falta, la ficha del contacto. No extrae el contenido del historial.
- Solo una operación a la vez. La extensión depende de la interfaz web de WhatsApp. No es una integración oficial de Meta.
- Para desinstalarla usa **Quitar** en `chrome://extensions/`. El botón desaparece al recargar la tienda. No hay cambios en el VPS ni en la base de datos.

## Pruebas con datos sintéticos

Ejecuta `node integrations/quote-whatsapp/test.mjs` con Playwright y Chromium de pruebas disponibles. Si Playwright se instaló por separado, define `PLAYWRIGHT_MODULE` con la ruta de su paquete. La prueba usa un perfil temporal, deshabilita la resolución de nombres externos y sustituye las páginas y respuestas del ERP por datos ficticios. Admite un paquete de la vista local con `QUOTE_UI` como ruta común de sus archivos .js y .css. No se conecta a una cuenta de WhatsApp.
