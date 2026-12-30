import { z } from "zod";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const words = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").trim();
const bankSchema = z.enum(["BCP", "BBVA", "Interbank", "Scotiabank", "Banco de la Nación"]);
type Bank = z.infer<typeof bankSchema>;
export const receiptWarnings = {
  unavailable: "Lectura visual no disponible. Revisar el archivo.",
  illegible: "Datos incompletos o ilegibles",
  rejected: "Operación no completada o comprobante no válido",
  mismatch: "Las lecturas no coinciden",
  beneficiary: "El destinatario no coincide con la tienda",
  recipientUnknown: "No se pudo verificar el destinatario",
  bank: "Revisar banco de origen o destino",
  security: "Revisar el código de seguridad",
  date: "Revisar fecha y hora del pago",
  old: "Pago anterior al pedido",
  future: "La fecha del pago es posterior al envío",
  reused: "Operación usada en otro pedido",
  copied: "Archivo repetido en otro pedido o chat",
  similar: "Posible captura recortada o reenviada",
  reported: "El medio indicado difiere del comprobante",
} as const;
export type ReceiptWarning = keyof typeof receiptWarnings;
export const fieldsSchema = z.object({
  amountCents: z.number().int().positive().nullable(),
  operation: z.string().regex(/^[A-Z0-9-]{6,32}$/).nullable(),
  // Historical proofs contain only an unqualified bank mention.
  bank: bankSchema.nullable(),
  conflict: z.literal(true).optional(),
  sourceBank: bankSchema.optional(),
  destinationBank: bankSchema.optional(),
  date: z.string().max(25).nullable(), time: z.string().max(16).nullable(),
  store: z.boolean(), duplicate: z.boolean().optional(),
  warning: z.enum(Object.keys(receiptWarnings) as [ReceiptWarning, ...ReceiptWarning[]]).optional(),
  crossChecked: z.literal(true).optional()
});

export function blockedReceipt(raw: string) {
  const s = words(raw);
  return /\b(ejemplo|muestra sin valor|prueba de sistema|simulacion|simulado|simulada|demostracion|sin valor|borrador|plantilla|solicitud|cotizacion|proforma|pago por realizar|confirmar (?:el |la )?(?:pago|operacion|transferencia)|(?:no|si|cuando) (?:yapeaste|plineaste|transferiste|depositaste)|no es un comprobante)\b/.test(s) ||
    /\b(fallid[ao]|rechazad[ao]|anulad[ao]|pendiente|error|cancelad[ao]|programad[ao]|reversad[ao]|revertid[ao]|en proceso|en curso|en validacion|en espera|por confirmar|en revision|por procesar|por enviar|por aprobar|saldo insuficiente|sin exito)\b/.test(s) ||
    /\bno (?:se (?:pudo|ha realizado|ha completado|realizo|completo|proceso|envio|efectuo)|(?:(?:fue|ha sido) )?(?:realizad[ao]|exitos[ao]|procesad[ao]|completad[ao]|efectuad[ao]|enviad[ao]))\b/.test(s);
}

// A header is only a hint. Public callers always get the complete validation.
function receiptHeader(raw: string) {
  const text = words(raw);
  if (!/\b(operacion|transaccion|constancia|referencia|movimiento|n(?:ro|um|umero)? (?:de )?op(?:er)?|secuencia)\b/.test(text) || blockedReceipt(raw)) return null;
  const yapeLayout = /\byape\b/.test(text) && /\bcodigo de seguridad (?:\d ?){3}\b/.test(text) &&
    /\bdestino\b/.test(text) && /\boperacion\b/.test(text) && /\b(?:s\s*\/|pen\b)\s*\.?\s*\d/i.test(raw) &&
    !/\b(plin|transferencia|deposito|solicitud)\b/.test(text);
  const yape = yapeLayout || /\b(yapeaste|yapeo exitoso|enviaste por yape|yape realizado)\b/.test(text);
  const plinLayout = /\bplin\b/.test(text) && /\bimporte\b/.test(text) && /\benviado\b/.test(text) &&
    /\bcuenta\b/.test(text) && /\boperacion\b/.test(text) && !/\b(yape|yapeaste|transferencia|deposito|solicitud)\b/.test(text);
  const plin = plinLayout || /\b(plineaste|plin exitoso|enviaste por plin|plin realizado|plin enviado|plin exitosamente|envio exitoso por plin|enviaste un plin|plin enviado con exito|operacion plin exitosa)\b/.test(text);
  const deposit = /\b(deposito (?:en (?:cuenta|efectivo|agente|ventanilla) )?(?:exitoso|realizado|completado)|constancia de deposito|depositaste)\b/.test(text);
  const transfer = /\b(constancia de transferencia|transferiste|realizaste una transferencia|transferencia (?:(?:bancaria|interbancaria|a terceros|entre cuentas|a otros bancos|a cuentas de terceros|inmediata|a otra cuenta) )?(?:operacion )?(?:exitosa|realizada|enviada|completada|procesada con exito))\b/.test(text);
  if ([yape, plin, deposit, transfer].filter(Boolean).length !== 1) return null;
  if (yape) return /\b(plin|transferencia|deposito)\b/.test(text) ? null : "Yape";
  if (plin) return /\b(yape|transferencia|deposito)\b/.test(text) ? null : "Plin";
  if (/\b(yape|plin)\b/.test(text)) return null;
  return deposit ? "Depósito" : "Transferencia";
}

const names: Record<string, Bank> = {
  bcp: "BCP", "banco de credito del peru": "BCP", "banco de credito": "BCP",
  interbank: "Interbank", "inter bank": "Interbank", bbva: "BBVA",
  scotiabank: "Scotiabank", "scotia bank": "Scotiabank", "banco de la nacion": "Banco de la Nación"
};
const bankPattern = new RegExp("\\b(" + Object.keys(names).join("|") + ")\\b", "g");
const only = <T>(values: Set<T>) => values.size === 1 ? [...values][0] : null;

function banks(scans: string[]) {
  const mentions = new Set<Bank>(), sources = new Set<Bank>(), destinations = new Set<Bank>();
  for (const scan of scans) {
    const text = words(scan);
    for (const m of text.matchAll(bankPattern)) {
      const bank = names[m[1]];
      mentions.add(bank);
      const label = text.slice(Math.max(0, m.index - 55), m.index);
      if (/\b(?:desde|origen|emisor|ordenante|banco de cargo|cuenta de cargo) (?:(?:mi|el|la) )?(?:cuenta )?(?:banco )?$/.test(label)) sources.add(bank);
      if (/\b(?:destino|receptor|beneficiario|banco de abono|cuenta de abono|hacia|enviado a|transferiste a) (?:(?:el|la) )?(?:cuenta )?(?:banco )?$/.test(label)) destinations.add(bank);
    }
  }
  const sourceBank = only(sources), destinationBank = only(destinations);
  return { bank: only(mentions), ...(sourceBank && { sourceBank }), ...(destinationBank && { destinationBank }) };
}

export function receiptBankLabel(details: Pick<z.infer<typeof fieldsSchema>, "bank" | "sourceBank" | "destinationBank">) {
  const { sourceBank, destinationBank, bank } = details;
  return [sourceBank && "Desde " + sourceBank, destinationBank && "Destino " + destinationBank]
    .filter(Boolean).join(" · ") || bank || "";
}

export function mentionsStore(raw: string) {
  return /\boriginal[\s.]*j[\s.]*j[\s.]*s[\s.]*a[\s.]*c\b/i.test(raw);
}

// Parse values inside each scan. Joining OCR runs could pair a label at the end
// of one run with an unrelated number at the beginning of the next.
function readFields(scans: string[]) {
  const amounts = new Set<number>(), ops = new Set<string>();
  const dates = new Set<string>(), times = new Set<string>();
  let store = false;
  for (const raw of scans) {
    const s = fold(raw).replace(/[ \t]+/g, " ").replace(/\r/g, "").replace(/[⁄∕]/g, "/");
    for (const m of s.matchAll(/(?:\bs\s*\/\.?|\bpen\b|\b(?:monto|importe) (?:en )?soles\b)\s*:?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{2})?|\d{1,9}(?:[.,]\d{2})?)(?!\d|[.,]\d)/g)) {
      const prefix = s.slice(Math.max(0, m.index - 80), m.index).trimEnd().split("\n").at(-1) || "";
      if (/\b(?:comision|saldo|impuesto|itf|costo de envio)\b/.test(prefix)) continue;
      if (/^\d{1,3}[.,]\d{3}$/.test(m[1]) || /^ +(?:\d{3}\b|[.,] *\d)/.test(s.slice(m.index + m[0].length))) continue;
      const amount = Number(m[1].replace(/[.,](?=\d{3}(?:[.,]|$))/g, "").replace(",", "."));
      if (amount > 0) amounts.add(Math.round(amount * 100));
    }
    for (const m of s.matchAll(/\b(?:operacion|transaccion|secuencia|n(?:ro|um|umero)?[°.º ]+(?:de )?op(?:er)?)\b[\s:.#-]*(?:n(?:ro)?[°.º ]+)?([a-z0-9][a-z0-9-]{5,31})(?![\w-]| +\d+\b(?![:/]))/g)) {
      if (/\d{4}/.test(m[1])) ops.add(m[1].toUpperCase());
    }
    const date = s.match(/\b(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{1,2} (?:de )?(?:ene|feb|mar|abr|may|jun|jul|ago|set|sep|oct|nov|dic)[a-z]{0,7}\.? (?:de )?\d{4})\b/)?.[0];
    // Prefer the transaction time after the date over a phone's status bar.
    const time = (date ? s.slice(s.indexOf(date) + date.length) : s).match(/\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?: *[ap]\.? *m\.?)?/)?.[0];
    if (date) dates.add(date);
    if (time) times.add(time);
    store ||= mentionsStore(s);
  }
  return fieldsSchema.parse({ amountCents: only(amounts), operation: only(ops), ...banks(scans),
    ...((amounts.size > 1 || ops.size > 1) && { conflict: true }),
    date: only(dates), time: only(times), store });
}

// Apply the same minimum evidence to historical scans and new attachments.
export function completeReceipt(value: unknown) {
  const details = fieldsSchema.safeParse(value).data;
  const operation = details?.operation?.replaceAll("-", "");
  if (!details?.amountCents || !Number.isSafeInteger(details.amountCents) || details.warning || details.conflict || details.duplicate ||
      !operation || operation.length < 6 || !/\d{4}/.test(operation) || /^0+$/.test(operation)) return null;
  return details;
}

export function extractReceipt(raw: string) {
  const method = receiptHeader(raw);
  const details = method && completeReceipt(readFields([raw]));
  return method && details ? { method, details } : null;
}

export function receiptMethod(raw: string) {
  return extractReceipt(raw)?.method ?? null;
}

export function compareScans(first: string, second: string, ...more: string[]) {
  const scans = [first, second, ...more].filter(Boolean);
  if (scans.some(blockedReceipt)) return null;
  const method = receiptHeader(scans.join("\n"));
  if (!method) return null;
  // Never build a receipt out of unrelated fragments. A third pass can
  // corroborate a complete read, but cannot outvote a contradictory digit.
  const details = completeReceipt(readFields(scans));
  if (!details) return null;
  const matches = scans.map(extractReceipt).filter(r => r?.method === method &&
    r.details.operation === details.operation && r.details.amountCents === details.amountCents);
  return matches.length >= 2 ? { method, details } : null;
}
