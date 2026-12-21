import { createHash } from "node:crypto";
import { writeFile, rename, readFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../prisma";
import { buildSellableProductWhere } from "../store-shared";
import { FacturadorClient, getFacturadorConfig } from "./client";
import { buildEditorialFields, extractErpRecord } from "./editorial-payload";
import { isGenericOffer } from "./editorial-merge";
import { importSheet } from "./editorial-inbound";

const actor = "fichas@superbot.invalid";
const digest = (s: string) => createHash("sha256").update(s).digest("hex").slice(0,32);

export async function syncPublishedSheets(home: string) {
  const client = new FacturadorClient({ ...getFacturadorConfig(), timeoutMs: 8000, maxRetries: 0 });
  const rows = await prisma.product.findMany({
    where: { AND: [buildSellableProductWhere(), { syncEnabled: true, externalSource: client.source }] },
    orderBy: { code: "asc" },
    select: { id:true, code:true, name:true, externalCode:true, externalId:true,
      digitalProfile: {select:{status:true, descriptionShort:true, descriptionFull:true, updatedAt:true}},
      specifications: {orderBy:{sortOrder:"asc"}, select:{name:true,value:true}},
      erpEditorialWrites:{select:{id:true,status:true,actorEmail:true}},
    },
  });
  const queue: ( {id:string;code:string;externalId:string|null;count:number;status:string} &
    ({key:string;block:string;updated:string;content: import("./editorial-payload").EditorialContent} | {key?:never}) )[] = [];
  for (const r of rows) {
    if (isGenericOffer(r.code,r.name)) continue;
    const profile = r.digitalProfile;
    const base = { id:r.id, code:r.code, externalId:r.externalId, count:r.specifications.length };
    if (!profile || profile.status !== "PUBLICADA" || !r.specifications.length) {
      queue.push({...base,status:"SIN_FICHA"}); continue;
    }
    if (!r.externalId || !/^\d+$/.test(r.externalId) || r.externalCode !== r.code) {
      queue.push({...base,status:"REVISAR_VINCULO"}); continue;
    }
    const content = {...profile, specifications:r.specifications};
    let block;
    try { block = buildEditorialFields(content).name_long; }
    catch { queue.push({...base,status:"REVISAR_FORMATO"}); continue; }
    const key = digest(JSON.stringify([r.id,r.externalId,r.code,block]));
    const previous = r.erpEditorialWrites.find(w=>w.id===key && w.actorEmail===actor);
    const status = previous?.status === "ACCEPTED" ? "VERIFICADA" :
      previous || r.erpEditorialWrites.some(w=>["PREPARING","UNCERTAIN","SENDING"].includes(w.status)) ?
        "REVISAR_ENVIO" : "PENDIENTE";
    queue.push({...base,block,key,updated:profile.updatedAt.toISOString(),content,status});
  }
  const file = join(home,"fichas-publicadas.json");
  async function persist(reason:string) {
    const totals:Record<string,number> = {};
    for (const row of queue) totals[row.status]=(totals[row.status]||0)+1;
    await writeFile(file+".tmp",JSON.stringify({at:new Date(),reason,totals,queue}),{mode:0o600});
    await rename(file+".tmp",file);
    console.log("[ERP fichas]",reason,totals);
  }
  // Keep the private export for the editor. Poll in a stable rotation, read-only.
  const cursorFile = join(home,"fichas-cursor.txt");
  const last = await readFile(cursorFile,"utf8").catch(()=>"");
  const eligible = queue.filter(q => q.externalId && /^\d+$/.test(q.externalId));
  const start = eligible.findIndex(q=>q.code===last)+1;
  for (const row of [...eligible.slice(start),...eligible.slice(0,start)].slice(0,5)) {
    try {
      const original=extractErpRecord(await client.request("/items/record/"+row.externalId,{retry:false}));
      await writeFile(cursorFile,row.code,{mode:0o600});
      if (original.internal_id!==row.code || String(original.id)!==row.externalId) {
        row.status="REVISAR_VINCULO";continue;
      }
      if (!Object.hasOwn(original,"name_long") && !Object.hasOwn(original,"factory_code"))
        return persist("ERP_SIN_CAMPOS_DE_LECTURA");
      row.status=await importSheet(client.source,original);
    } catch { return persist("CONSULTA_PENDIENTE"); }
  }
  return persist("CICLO_TERMINADO");
}
