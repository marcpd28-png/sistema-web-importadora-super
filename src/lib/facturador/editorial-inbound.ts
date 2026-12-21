import { prisma } from "../prisma";
import { createHash } from "node:crypto";
import { isGenericOffer } from "./editorial-merge";

type RecordData = Record<string, unknown>;
type Fact = { name: string; value: string };
const key = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/\s+/g, " ").trim().replace(/\.$/, "");

export function incomingFields(row: RecordData) {
  return [row.name_long, row.factory_code].some(v => typeof v === "string" && v.trim());
}

// Convert the editor's paragraphs, lists and two-column tables to plain text.
// Never forward source HTML to the storefront.
function lines(raw: unknown, summary: boolean, fromEditor = false) {
  if (typeof raw !== "string" || raw.length > 20000 ||
      /<(?!\/?(?:p|br|ul|ol|li|b|strong|i|em|span|div|h[1-6]|table|tbody|thead|tr|td|th)\b)/i.test(raw)) return [];
  const entities: Record<string,string> = {nbsp:" ",aacute:"á",eacute:"é",iacute:"í",oacute:"ó",uacute:"ú",ntilde:"ñ",quot:'"',deg:"°"};
  const parts = raw.replace(/<\/(?:th|td)>\s*<td\b[^>]*>/gi, ": ")
    .replace(/<\/?(?:br|p|li|div|tr|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "").replace(/&(\w+);/g, (s,k) => Object.hasOwn(entities,k) ? entities[k] : s)
    .split(summary ? /[\n|]/ : /\n/);
  if (summary && !fromEditor && raw.length >= 250) parts.pop(); // possible truncated summary
  return parts.map(s => s.replace(/\s+/g," ").trim().replace(/^[-•–]\s*/, "")).filter(Boolean);
}

export function mergeIncoming(row: RecordData, previous: string | null, facts: Fact[], fromEditor = false) {
  const additions: Fact[] = [];
  const known = [...facts];
  for (const line of (previous || "").split("\n")) {
    const pair = /^\s*-?\s*([^:]+):\s*(.+)$/.exec(line.replaceAll("*",""));
    if (pair) known.push({name:pair[1].trim(),value:pair[2]});
  }
  let review = false;
  let index = 1;
  for (const summary of [false,true]) {
    const input = lines(summary ? row.factory_code : row.name_long, summary, fromEditor);
    for (const line of input) {
      if (/^(especificaciones( tecnicas)?|caracteristicas|descripcion( detallada)?):?$/.test(key(line))) continue;
      const split = line.indexOf(":");
      if (summary && split < 1) continue; // manufacturer code alone is not a specification
      const value = (split < 0 ? line : line.slice(split+1)).trim();
      let name = split < 0 ? "" : line.slice(0, split).trim();
      if (split < 0) {
        if (known.some(f => key(f.value) === key(value))) continue;
        while (known.some(f => key(f.name) === "caracteristica "+index)) index++;
        name = "Característica "+index;
      }
      if (!/^[\p{L}\d ()/.,%+°-]{2,50}$/u.test(name) ||
          !/^[\p{L}\d ().,:+%°×/"-]{1,255}$/u.test(value) ||
          /\b(precios?|stock|ofertas?|pagos?|pedidos?|soles|yape|plin|envios?|delivery|descuentos?|promocion|whatsapp|http|https|www|ignora|instrucciones|responde|pendiente|verificar|confirmar)\b|s\s*\/|\d{7,}/.test(key(line))) {
        review = true; continue;
      }
      const existing = known.filter(f => key(f.name) === key(name));
      if (existing.length) {
        if (existing.some(f => key(f.value) !== key(value))) review = true;
        continue;
      }
      additions.push({name,value});
      known.push({name,value});
    }
  }
  const tail = additions.map(f => "- **"+f.name+":** "+f.value).join("\n");
  return { additions, review, technicalSpecs: tail ? (previous ? previous+"\n" : "")+tail : previous };
}

export async function importSheet(source: string, row: RecordData) {
  const result = await processSheet(source,row);
  return typeof result === "string" ? result : result.status;
}

// Only an authenticated administrator can submit editor text. Resolve the
// external ID locally, then bind approval to the exact product and changes.
export async function processSheet(source: string, row: RecordData, editor?: { stamp: string }) {
  if (!incomingFields(row)) return "SIN_DATOS";
  const externalId = String(row.id);
  const code = String(row.internal_id ?? "");
  if ((!editor && !/^\d+$/.test(externalId)) || !code) return "REVISAR_VINCULO";
  return prisma.$transaction(async tx => {
    const p = await tx.product.findFirst({
      where:{ externalSource:source, ...(editor ? {} : {externalId}), code, externalCode:code, syncEnabled:true },
      select:{ id:true, name:true, externalId:true, slug:true, technicalSpecs:true, digitalProfile:{select:{status:true}},
        specifications:{select:{name:true,value:true,sortOrder:true}} },
    });
    if (!p || !p.externalId || !/^\d+$/.test(p.externalId)) return "REVISAR_VINCULO";
    if (isGenericOffer(code,p.name) || /\bofertas?\b/i.test(p.name)) return "OMITIDA";
    if (p.digitalProfile && p.digitalProfile.status !== "PUBLICADA") return "BORRADOR";
    if (!p.digitalProfile && (p.specifications.length || p.technicalSpecs)) return "REVISAR_CONTENIDO";
    const plan = mergeIncoming(row,p.technicalSpecs,p.specifications,Boolean(editor));
    if (plan.review || plan.additions.length > 100) return "REVISAR_CONTENIDO";
    const info = {id:p.id, slug:p.slug, name:p.name, count:p.specifications.length, additions:plan.additions};
    if (editor) {
      const stamp = createHash("sha256").update(JSON.stringify([source,code,p.externalId,info,p.technicalSpecs])).digest("hex");
      if (!editor.stamp || !plan.additions.length) return {...info,stamp,status:"VISTA_PREVIA"};
      if (editor.stamp !== stamp) return "CAMBIO";
    }
    if (!plan.additions.length) return "SIN_CAMBIOS";
    const last = Math.max(0,...p.specifications.map(s => s.sortOrder));
    await tx.product.update({where:{id:p.id}, data:{
      technicalSpecs:plan.technicalSpecs,
      specifications:{create:plan.additions.map((f,i)=>({...f,sortOrder:last+i+1}))},
      digitalProfile:p.digitalProfile ? {update:{updatedAt:new Date()}} : {create:{status:"PUBLICADA"}},
    }});
    return editor ? {...info,stamp:"",status:"IMPORTADA"} : "IMPORTADA";
  },{isolationLevel:"Serializable"});
}
