type Product = {
  code: string;
  name: string;
  stock: number;
  price: number;
  min: number;
  bulk: number | null;
};
export const soles = (cents: number) => "S/ " + (cents / 100).toFixed(2);
export function advisorQuote(
  products: Product[],
  counts: Record<string, number>,
) {
  let total = 0;
  const lines = [];
  for (const p of new Map(products.map((p) => [p.code, p])).values()) {
    const qty = counts[p.code] ?? 1;
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > p.stock || p.price <= 1)
      return;
    const tier =
      p.min >= 3 && qty >= p.min && p.bulk && p.bulk > 0 && p.bulk <= p.price;
    const price = Math.round((tier ? p.bulk! : p.price) * 100);
    total += qty * price;
    lines.push(
      p.name.slice(0, 48) +
        " (" +
        p.code +
        ")\n" +
        qty +
        " × " +
        soles(price) +
        (tier ? " mayorista" : "") +
        " = " +
        soles(qty * price),
    );
  }
  if (!lines.length) return;
  return (
    "Cotización\n" +
    lines.join("\n") +
    "\nSubtotal " +
    soles(total) +
    ". Envío previa cotización.\n¿Confirmas los productos y cantidades?"
  );
}
export function buyingIntent(raw: string) {
  const s = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (
    /\b(no|cancelar|cancela|devolucion|reclamo|ya no|anular|no gracias)\b/.test(
      s,
    )
  )
    return;
  if (
    /\b(pague|transferi|yapee|plinee|ya deposite|comprobante enviado)\b/.test(s)
  )
    return "Revisar abono";
  if (
    /\b(confirmo (mi |el )?pedido|me lo llevo|me la llevo|lo compro|quiero comprar|quiero pedir|separame|pasame (el )?qr|donde pago|como pago|a que cuenta|como te pago|mandame (el )?yape)\b/.test(
      s,
    )
  )
    return "Intención de compra";
  if (
    /\b(cuanto (sale|seria|es) (el )?(total|envio)|envian a|cuanto demora en llegar|puedo recoger|quiero \d+ unidades)\b/.test(
      s,
    )
  )
    return "Consulta de entrega o cantidad";
}
