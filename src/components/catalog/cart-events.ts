export const STORE_CART_OPEN_EVENT = "store-cart:open";

// Only a navigation hint. Keep products, contact and session out of the URL.
export const STORE_ORDER_HASH = "#pedido-tienda";
export const storeChatHref = (hasItems: boolean) => hasItems ? "/asistente" + STORE_ORDER_HASH : "/asistente";
