# Centro de mensajes sin accesos directos a WhatsApp

Se retiran los accesos a WhatsApp de la navegación del centro de mensajes, el menú administrativo, la barra móvil administrativa y el selector de canales de las asesoras. Telegram sigue siendo el canal predeterminado del selector de asesoras.

`deployed-navigation.patch` contiene exclusivamente esos cuatro cambios sobre la versión efectiva del VPS. `source-hashes.json` identifica sus archivos antes y después. La copia local contiene modificaciones previas que no forman parte de esta entrega; `local-inbox-filter.patch` registra por separado la eliminación del botón WhatsApp de sus filtros. El componente de bandeja desplegado ya no tenía ese botón.

Durante la preparación terminó otra publicación que incorporó exactamente los cuatro archivos previstos, con los mismos hashes de resultado. Se detuvo la compilación pendiente y se comprobó directamente la versión publicada `bTXO2EOVNMdfEv16GuxZ0`. No se sustituyó esa publicación por una compilación anterior.

La comprobación autenticada del 4 de diciembre de 2026 verificó respuestas HTTP 200, ausencia de enlaces a WhatsApp y presencia de los otros canales en cuatro páginas: bandeja y Messenger de administración, y bandeja y Messenger de asesoras. También verificó Telegram como opción seleccionada por defecto, la página de acceso y el proceso de aplicación en línea. `verified-production.json` conserva el resultado y el identificador de compilación.

El cambio local pasó ESLint y la comprobación de renderizado. Para aplicar cualquiera de los parches en otra versión, revisar su base primero; el parche de navegación ya está aplicado en el VPS verificado.
