import { completeReceipt,fieldsSchema,receiptWarnings } from "./receipt-fields";

type Proof = { detectedMethod?: string | null; receiptDetails?: unknown };
export function recognizedMethod(proof?: Proof) {
  return proof?.detectedMethod && completeReceipt(proof.receiptDetails) ? proof.detectedMethod : null;
}

export const methodLabels={yape:"Yape",plin:"Plin",transfer:"Transferencia",deposit:"Depósito",conflict:"Por aclarar",unknown:"Sin identificar"} as const;
export type MethodKey=keyof typeof methodLabels;
export function methodKey(value?:string|null):MethodKey{
  const v=value?.trim().toLowerCase();
  if(v==="yape"||v==="yape empresa")return "yape";
  if(v==="plin")return "plin";
  if(v==="transferencia"||v==="transferencia bancaria")return "transfer";
  if(v==="deposito"||v==="depósito")return "deposit";
  return "unknown";
}
export function paymentEvidence(sale:{reportedMethod:string|null;proofs:readonly Proof[]}){
  const warning = sale.proofs.map(p=>fieldsSchema.safeParse(p.receiptDetails).data?.warning).find(Boolean);
  if (warning) return {key:"conflict" as const,label:"Observado",detail:receiptWarnings[warning],source:receiptWarnings[warning]};
  const detected=new Set(sale.proofs.map(p=>methodKey(recognizedMethod(p))).filter(k=>k!=="unknown"));
  const declared=methodKey(sale.reportedMethod);
  const keys=new Set(detected);
  if(detected.size && declared!=="unknown")keys.add(declared);
  const key:MethodKey=keys.size===0?"unknown":keys.size>1?"conflict":[...keys][0];
  const source=[detected.size?"Comprobante · "+[...detected].map(k=>methodLabels[k]).join(" / "):"",
    sale.reportedMethod?"Cliente · "+sale.reportedMethod:""].filter(Boolean).join(" · ");
  const label=methodLabels[key];
  const detail=key==="unknown" ? (sale.proofs.length ? "Comprobante sin reconocer" : "Sin comprobante") +
    (source ? " · " + source : "") : key==="conflict" ? source :
    declared===key ? "Cliente y comprobante" : "Según comprobante";
  return {key,label,detail,source};
}
