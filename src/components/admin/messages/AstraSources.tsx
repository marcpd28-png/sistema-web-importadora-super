import { buildInstructions } from "@/lib/astra-instructions";
import type { AstraChannel, Policy, StudioData } from "@/lib/astra-policy";
import s from "./AstraStudio.module.css";

export const peruTime = (iso: string) => new Date(iso).toLocaleString("es-PE", {
  timeZone: "America/Lima", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export function AstraSources({ channel, config: p, source: a }: {
  channel: AstraChannel; config: Policy; source: StudioData["source"];
}) {
  return <section className={s.card}>
    <h2>Fuentes y decisiones</h2>
    <p>Datos de la tienda al abrir el panel. Las reglas que ves aquí incluyen tus cambios sin guardar.</p>
    <div className={s.stats}>
      <div><b>{a.products.toLocaleString("es-PE")}</b>Productos</div>
      <div><b>{a.sellable.toLocaleString("es-PE")}</b>Con stock y precio</div>
      <div><b>{a.categories}</b>Categorías</div>
    </div>
    {a.sync && <p>Última sincronización registrada en un producto · {peruTime(a.sync)} (Lima)</p>}
    <h3>Orden de decisión</h3>
    <ol>
      <li>Verifica el interruptor general, el canal y el último mensaje de cliente. Descarta mensajes eliminados, ya respondidos, anteriores a otro mensaje o de 24 horas o más.</li>
      <li>Usa hasta {p.history} mensajes útiles de esta conversación, de hasta 600 caracteres cada uno. Prioriza al cliente y omite fotos enviadas, mensajes fallidos y eliminados. Con el historial activo conserva la búsqueda y las preferencias confirmadas mientras siga hablando del mismo producto. Sustituye enlaces, correos y secuencias de 8 o más cifras. Puede recibir el producto o la categoría abiertos en la web.</li>
      <li>En los tres canales analiza las fotos habilitadas. En WhatsApp y Messenger, si hay una nota de voz habilitada, intenta identificar el producto antes de responder. Las operaciones sensibles requieren revisión. Después busca la primera frase propia que coincida y, en Messenger, las correcciones habilitadas.</li>
      <li>Detecta solicitudes de catálogo, saludos, agradecimientos, cierres, comprobantes, horarios, dirección, despacho y pedidos de atención humana. Un texto fijo aplicable se copia sin pedirle a Astra que lo reescriba.</li>
      <li>Para productos busca por código, marca, nombre, modelo, uso, categoría y contexto. Distingue variantes, cantidades y presupuesto. Con la interpretación de nombres activa, «robot mascota» consulta robots de compañía y «Eilik» busca ese modelo. Si la búsqueda directa falla, Astra interpreta el uso o apodo y contrasta fichas del catálogo. Puede pedir una aclaración, indicar que falta stock o presentar alternativas. No debe dar por hecho que el cliente aceptó otra opción.</li>
      <li>Astra redacta con los datos recuperados. El servidor valida estructura, códigos y montos en soles. Al fallar la redacción puede ofrecer un respaldo identificado. Una consulta reservada al asesor requiere respuesta personal.</li>
      <li>La sugerencia privada caduca a las 24 horas del mensaje. Pulsa «Enviar» para compartir la respuesta completa y las fotos que ves. También puedes editarla o revisar los mensajes uno por uno. Astra vuelve a comprobar la conversación y los productos antes de enviar.</li>
      <li>Mientras atiendes un chat, pulsa «Regenerar» para revisar la última consulta con el historial configurado. Astra da prioridad a los intercambios más recientes. Tu texto se conserva hasta que elijas «Reemplazar texto».</li>
    </ol>
    <details open><summary>Cómo interpreta nombres y usos</summary>
      <p>En texto y audio la búsqueda directa conserva los códigos y modelos. Si falta una coincidencia clara, Astra puede usar hasta cuatro mensajes anteriores, las categorías y términos equivalentes. El servidor busca también en artículos sin categoría, nombre, marca, códigos, descripción y ficha técnica.</p>
      <p>En cada búsqueda adicional se comparan hasta 36 candidatos. Astra puede sugerir opciones concretas, distinguir alternativas o pedir una aclaración. El servidor vuelve a leer precio, visibilidad y stock antes de cotizar. Las opciones no se envían solas.</p>
    </details>
    <details open><summary>Productos, precios y fotos</summary>
      <p>La tienda consulta su base PostgreSQL sincronizada con el ERP. Usa productos, categorías, marca, ficha técnica, descripción, atributos, precios por unidad, mayor y caja, mínimo mayorista, unidades por caja y existencias. El conteo disponible exige visibilidad, stock y precio unitario positivos.</p>
      <p>{p.allProductPhotos && p.matchPhoto ? "Por categoría, marca o modelo se sugieren las fotos verificadas de cada variante disponible. El resumen usa los precios actuales. Astra omite las vistas que ya se enviaron a este cliente en el canal, salvo cuando pide volver a verlas. Con hasta 10 fotos pendientes puedes elegir cuáles enviar. Si quedan más de 10, Astra propone un mensaje editable con un enlace de la tienda filtrado por categoría, marca o modelo. El límite de " + p.products + " productos corresponde a otras sugerencias." : "Para consultas de texto se usan hasta " + p.products + " fichas."} Puedes abrir hasta {Math.min(p.photos, p.products)} fotos de referencia si existen copias locales verificadas. Las fotos proceden del catálogo y sus archivos de producto. Con el envío automático y las fotos habilitados, Superbot puede mostrar alternativas con precio cuando se agota el producto solicitado.</p>
      {channel === "WEB" ? <p>El chat web admite fotos de productos. Análisis de fotos {p.images ? "activado" : "desactivado"}. Las notas de voz web quedan para revisión.</p> : <>
        <p>Fotos {p.images ? "activadas" : "desactivadas"} · Audio {p.voice ? "activado" : "desactivado"} · Foto del producto {p.matchPhoto ? "activada" : "desactivada"}.</p>
        <p>El proveedor entrega el archivo al servidor. La imagen se vuelve a codificar y Astra lee señales visuales y códigos. En una captura vertical también se busca en recortes centrales para reducir las barras de la aplicación. Se comparan hasta 12 candidatos del catálogo y referencias de anuncios. Si hay varios productos sin uno señalado, se pide precisar cuál interesa. Se exige un código visible único o una referencia visual, sin ambigüedad y con puntuación mínima de 0,90. Esta puntuación no garantiza exactitud.</p>
        <p>En «Fotos y videos» puedes guardar fotos y fotogramas con el código exacto del producto. Solo si detecta una captura de video, Astra compara escenas de Facebook y referencias de anuncios guardadas, incluidas las de Super Importaciones y Mercado Tecnológico. El nombre visible de TikTok y el parecido con una escena dan pistas. El catálogo confirma modelo, precio y stock.</p>
        <p>OpenAI transcribe las notas con gpt-transcribe. La tienda busca el código o modelo en la transcripción. La consulta del cliente orienta la respuesta. Para una pregunta técnica se busca un dato explícito de la ficha. El precio por cantidad y las existencias se vuelven a comprobar al abrir la sugerencia. El borrador no guarda una copia del audio ni la transcripción completa. La consulta de un producto reconocido se arma directamente con su ficha, precio unitario, stock y una foto local si existe.</p>
        <p>Un archivo por mensaje, hasta 12 MB. Una transcripción de más de 600 caracteres requiere aclaración. Los documentos y videos quedan fuera. Una pregunta breve de precio o stock durante los tres minutos siguientes puede usar el adjunto inmediatamente anterior si el historial está activo.</p>
      </>}
    </details>
    <details><summary>Catálogos y flujo anterior</summary>
      <p>Al solicitar el <a target="_blank" rel="noreferrer" href="https://tiendavirtualsuper.com/catalogo">catálogo</a>, Astra incluye el enlace y explica cómo generar y enviar un pedido al asesor del chat web. También puedes reservar esta consulta al asesor.</p>
      <p>El flujo anterior usaba búsquedas de la tienda, el portal por categorías o un PDF creado al pedirlo o confirmarlo. Seleccionaba productos visibles con stock y precio, agrupaba por familia y obtenía imágenes de archivos locales, medios del producto y origen del ERP. El PDF podía abarcar todas las coincidencias y dividirse en partes de 5 MB para Messenger.</p>
      <p>El ajuste anterior de {a.legacyCards} tarjetas es distinto del límite histórico de 3 fotos individuales por respuesta de Messenger. Ese envío está desactivado. Los PDF y botones del antiguo simulador no se adjuntan al texto de la bandeja.</p>
    </details>
    <details><summary>Tienda y canales de entrada</summary>
      <p>Messenger ingresa por ChatbotX, WhatsApp por YCloud y el chat web por la tienda. Telegram queda fuera. Las sugerencias no consultan conversaciones de otros clientes, búsquedas en Internet ni archivos externos.</p>
      <p>Horario configurado en la tienda · {a.hours}</p>
      <p>Dirección base · Av. Abancay 752, Cercado de Lima. Despacho base · Perú, con delivery en Lima y confirmación previa de cobertura y costo. Los textos personalizados de este canal sustituyen estas respuestas cuando corresponde.</p>
    </details>
    <details><summary>Correcciones de Messenger</summary>
      <p>{a.accepted} aprobadas y {a.pending} pendientes. Se aplican solo las aprobadas que coincidan y estén habilitadas. Las pendientes y las ediciones de los asesores no entrenan al modelo automáticamente.</p>
      <p>Hay reglas específicas para distinguir mascota inteligente y dispensador, seguir la consulta sobre el ventilador y reconocer la selección de la máquina de hielo. Las coincidencias que exigen verificar un archivo no se activan solo por el texto.</p>
      <a href="/admin/mensajes/correcciones">Revisar correcciones</a>
    </details>
    <details><summary>Instrucciones para redactar con texto</summary>
      <p>{a.model} · Razonamiento {a.effort === "medium" ? "medio" : a.effort} · {a.tokens} tokens de salida, incluido el razonamiento · {a.timeout / 1000} s por solicitud · Almacenamiento de respuesta desactivado en la API.</p>
      <p>Se envían el mensaje, el historial acotado y la respuesta de referencia con las fichas disponibles. Se pide una respuesta JSON en español de Perú con un máximo de 280 caracteres y hasta cinco códigos válidos. La revisión humana sigue siendo necesaria.</p>
      <div className={s.note}>{buildInstructions(true, channel, { tone: p.tone, emoji: p.emoji })}</div>
    </details>
  </section>;
}
